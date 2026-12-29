"""
Live Automated Mailbox Listener (IMAP + SMTP Sync Worker).
Allows Agentic Mail to watch a real company inbox (Gmail, Google Workspace, Outlook,
Zoho, or any custom IMAP/SMTP server) automatically right from localhost or a server!

Safety protections built in:
1. Only processes UNSEEN emails received SINCE today (never blasts old historical emails).
2. Records high-water UID on startup when 'only_new_from_now' is enabled so old unread emails
   sitting in the inbox are untouched.
3. Self-sender guard: skips emails sent FROM the company's own mailbox address.
4. RFC Message-ID deduplication + Stage 0 OOO/spam pre-filter + hard AI outbound cap (max 2).
5. Extracts real PDF/DOCX/TXT attachments and replies in the exact same email thread via SMTP.
"""

from __future__ import annotations

import base64
import email
import imaplib
import re
import smtplib
import socket
import ssl
import threading
import time
from datetime import datetime, timedelta, timezone
from email.header import decode_header
from email.utils import parseaddr
from typing import Any

import pipeline_engine
from config import settings
from database import SessionLocal


class _IPv4SMTP(smtplib.SMTP):
    """Forces IPv4 socket resolution so IPv4-only cloud hosts (like Render) never hit IPv6 Errno 101."""

    def _get_socket(self, host, port, timeout):
        last_err: Exception | None = None
        for af, socktype, proto, _, sa in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM):
            sock = None
            try:
                sock = socket.socket(af, socktype, proto)
                if timeout is not None:
                    sock.settimeout(timeout)
                sock.connect(sa)
                return sock
            except OSError as exc:
                last_err = exc
                if sock:
                    sock.close()
        raise last_err or OSError(f"Could not connect over IPv4 to {host}:{port}")


class _IPv4SMTP_SSL(smtplib.SMTP_SSL):
    """Forces IPv4 socket resolution while preserving TLS SNI hostname verification."""

    def _get_socket(self, host, port, timeout):
        last_err: Exception | None = None
        for af, socktype, proto, _, sa in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM):
            sock = None
            try:
                sock = socket.socket(af, socktype, proto)
                if timeout is not None:
                    sock.settimeout(timeout)
                sock.connect(sa)
                return self.context.wrap_socket(sock, server_hostname=host)
            except OSError as exc:
                last_err = exc
                if sock:
                    sock.close()
        raise last_err or OSError(f"Could not connect over IPv4 SSL to {host}:{port}")


def _decode_mime_header(value: str | None) -> str:
    if not value:
        return ""
    parts = decode_header(value)
    decoded: list[str] = []
    for chunk, charset in parts:
        if isinstance(chunk, bytes):
            decoded.append(chunk.decode(charset or "utf-8", errors="replace"))
        else:
            decoded.append(str(chunk))
    # Collapse RFC2822 folded header newlines (\r\n) and excess whitespace into single spaces
    return re.sub(r"\s+", " ", "".join(decoded)).strip()


def _strip_html(html: str) -> str:
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"</p>", "\n\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def parse_raw_rfc822_message(raw_bytes: bytes, fallback_recipient: str) -> dict[str, Any]:
    """Extracts sender, recipient, subject, headers, plain-text body, and PDF/DOCX/TXT attachments."""
    msg = email.message_from_bytes(raw_bytes)

    from_name_raw, from_addr = parseaddr(msg.get("From", ""))
    sender_name = _decode_mime_header(from_name_raw) or None
    sender_email = (from_addr or "").strip().lower()

    _, to_addr = parseaddr(msg.get("Delivered-To") or msg.get("X-Original-To") or msg.get("To", ""))
    recipient_email = (to_addr or fallback_recipient).strip().lower()

    subject = _decode_mime_header(msg.get("Subject", ""))
    message_id = (msg.get("Message-ID") or "").strip() or None
    in_reply_to = (msg.get("In-Reply-To") or "").strip() or None
    references = (msg.get("References") or "").strip() or None

    # Collect key headers for Zero-AI pre-filter & thread matching
    header_keys = [
        "Auto-Submitted",
        "X-Auto-Reply",
        "X-Autorespond",
        "X-Autoreply",
        "X-Auto-Response-Suppress",
        "Precedence",
        "List-Unsubscribe",
        "List-Id",
        "X-Campaign",
        "X-Campaign-Id",
        "X-Mailchimp-Id",
        "X-Sib-Id",
        "X-Sendinblue-Id",
        "X-Brevo-Id",
        "X-Spam-Flag",
        "X-Spam-Status",
        "Reply-To",
        "Delivered-To",
        "To",
    ]
    headers: dict[str, str] = {}
    for k in header_keys:
        val = msg.get(k)
        if val:
            headers[k] = _decode_mime_header(val)

    plain_parts: list[str] = []
    html_parts: list[str] = []
    attachments: list[dict[str, Any]] = []

    if msg.is_multipart():
        for part in msg.walk():
            content_disposition = str(part.get("Content-Disposition") or "").lower()
            content_type = (part.get_content_type() or "").lower()
            raw_filename = part.get_filename()
            filename = _decode_mime_header(raw_filename) if raw_filename else None

            if filename or "attachment" in content_disposition:
                payload = part.get_payload(decode=True)
                if payload and len(payload) <= settings.MAX_FILE_SIZE:
                    attachments.append(
                        {
                            "filename": filename or "attachment.pdf",
                            "content_base64": base64.b64encode(payload).decode("ascii"),
                            "content_type": content_type,
                        }
                    )
            elif content_type == "text/plain":
                payload = part.get_payload(decode=True)
                if payload:
                    charset = part.get_content_charset() or "utf-8"
                    plain_parts.append(payload.decode(charset, errors="replace"))
            elif content_type == "text/html":
                payload = part.get_payload(decode=True)
                if payload:
                    charset = part.get_content_charset() or "utf-8"
                    html_parts.append(payload.decode(charset, errors="replace"))
    else:
        payload = msg.get_payload(decode=True)
        if payload:
            charset = msg.get_content_charset() or "utf-8"
            decoded = payload.decode(charset, errors="replace")
            if (msg.get_content_type() or "").lower() == "text/html":
                html_parts.append(decoded)
            else:
                plain_parts.append(decoded)

    raw_html = "\n".join(html_parts).strip() if html_parts else None
    body = "\n".join(plain_parts).strip()
    if not body and raw_html:
        body = _strip_html(raw_html)

    return {
        "sender_name": sender_name,
        "sender_email": sender_email,
        "recipient_email": recipient_email,
        "subject": subject,
        "body": body,
        "html_body": raw_html,
        "message_id": message_id,
        "in_reply_to": in_reply_to,
        "references": references,
        "headers": headers,
        "attachments": attachments,
    }


def test_mailbox_credentials(
    imap_host: str,
    imap_port: int,
    smtp_host: str,
    smtp_port: int,
    email_user: str,
    app_password: str,
    smtp_use_tls: bool = True,
) -> dict[str, Any]:
    """Tests both IMAP (receive) and SMTP (send) logins live before saving."""
    imap_ok = False
    smtp_ok = False
    errors: list[str] = []

    try:
        with imaplib.IMAP4_SSL(imap_host, imap_port, timeout=15) as imap:
            imap.login(email_user, app_password)
            imap.select("INBOX", readonly=True)
            imap_ok = True
    except Exception as exc:
        errors.append(f"IMAP login failed ({imap_host}:{imap_port}): {exc}")

    try:
        ctx = ssl.create_default_context()
        if smtp_port == 465:
            with _IPv4SMTP_SSL(smtp_host, 465, timeout=12, context=ctx) as smtp:
                smtp.ehlo()
                smtp.login(email_user, app_password)
                smtp_ok = True
        else:
            with _IPv4SMTP(smtp_host, smtp_port, timeout=12) as smtp:
                smtp.ehlo()
                if smtp_use_tls:
                    smtp.starttls(context=ctx)
                    smtp.ehlo()
                smtp.login(email_user, app_password)
                smtp_ok = True
    except Exception as exc:
        # Automatic fallback to SSL port 465 over IPv4 when port 587 STARTTLS is blocked
        if smtp_port == 587:
            try:
                ctx = ssl.create_default_context()
                with _IPv4SMTP_SSL(smtp_host, 465, timeout=12, context=ctx) as smtp:
                    smtp.ehlo()
                    smtp.login(email_user, app_password)
                    smtp_ok = True
            except Exception as exc2:
                errors.append(f"SMTP login failed ({smtp_host}:587 & 465): {exc2}")
        else:
            errors.append(f"SMTP login failed ({smtp_host}:{smtp_port}): {exc}")

    return {"ok": imap_ok and smtp_ok, "imap_ok": imap_ok, "smtp_ok": smtp_ok, "errors": errors}


class ImapInboxWorker:
    def __init__(self) -> None:
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()

        self.running: bool = False
        self.connected: bool = False
        self.last_poll_at: str | None = None
        self.last_error: str | None = None
        self.processed_count: int = 0
        self.ignored_count: int = 0
        self.recent_events: list[dict[str, Any]] = []
        self.min_uid: int | None = None  # High-water safety mark so old unread mail isn't spammed

    def _record_event(self, event: dict[str, Any]) -> None:
        event["timestamp"] = datetime.now(timezone.utc).isoformat()
        self.recent_events.insert(0, event)
        self.recent_events = self.recent_events[:25]

    def _capture_high_water_uid(self) -> None:
        """Captures current max UID so automated polling only handles newly arriving emails."""
        if not (settings.IMAP_HOST and settings.IMAP_USER and settings.IMAP_PASSWORD):
            return
        try:
            with imaplib.IMAP4_SSL(settings.IMAP_HOST, settings.IMAP_PORT, timeout=15) as imap:
                imap.login(settings.IMAP_USER, settings.IMAP_PASSWORD)
                imap.select(settings.IMAP_FOLDER, readonly=True)
                typ, data = imap.uid("SEARCH", None, "ALL")
                if typ == "OK" and data and data[0]:
                    uids = [int(u) for u in data[0].split() if u.isdigit()]
                    self.min_uid = max(uids) if uids else 0
                else:
                    self.min_uid = 0
                self.connected = True
                self.last_error = None
        except Exception as exc:
            self.connected = False
            self.last_error = str(exc)

    def start(self, only_new_from_now: bool = True) -> None:
        with self._lock:
            if not (settings.IMAP_ENABLED and settings.IMAP_HOST and settings.IMAP_USER and settings.IMAP_PASSWORD):
                return
            if self._thread and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._only_new_from_now = only_new_from_now
            if not only_new_from_now:
                self.min_uid = 0
            self.running = True
            self._thread = threading.Thread(target=self._run_loop, name="agentic-mail-imap", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        with self._lock:
            self._stop_event.set()
            self.running = False
            self.connected = False
            if self._thread and self._thread.is_alive():
                self._thread.join(timeout=3)
            self._thread = None

    def _run_loop(self) -> None:
        # Capture high-water UID inside background thread so FastAPI startup/healthchecks are never blocked
        if getattr(self, "_only_new_from_now", True) and self.min_uid is None:
            self._capture_high_water_uid()
        while not self._stop_event.is_set():
            try:
                self.poll_once(include_today_unseen=False)
            except Exception as exc:
                self.last_error = str(exc)
                self.connected = False
            self._stop_event.wait(settings.IMAP_POLL_SECONDS)

    def poll_once(self, include_today_unseen: bool = False, max_batch: int = 10) -> dict[str, Any]:
        """
        Polls the configured IMAP inbox once.
        - Automated ticks only pick up UNSEEN emails with UID > self.min_uid (and SINCE today).
        - Manual 'Sync Inbox Now' (include_today_unseen=True) also picks up any unread email from today.
        """
        if not (settings.IMAP_HOST and settings.IMAP_USER and settings.IMAP_PASSWORD):
            return {"status": "not_configured", "processed": 0, "ignored": 0, "events": []}

        processed_now = 0
        ignored_now = 0
        batch_events: list[dict[str, Any]] = []
        # Look back 1 day in UTC so timezone offsets (e.g. UTC+5:45) never miss emails sent around midnight
        since_imap = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%d-%b-%Y")

        try:
            with imaplib.IMAP4_SSL(settings.IMAP_HOST, settings.IMAP_PORT, timeout=20) as imap:
                imap.login(settings.IMAP_USER, settings.IMAP_PASSWORD)
                imap.select(settings.IMAP_FOLDER)
                self.connected = True
                self.last_error = None
                self.last_poll_at = datetime.now(timezone.utc).isoformat()

                # Safety filter: only UNSEEN emails from the last ~24-48h window
                typ, data = imap.uid("SEARCH", None, f'(UNSEEN SINCE "{since_imap}")')
                if typ != "OK" or not data or not data[0]:
                    return {"status": "ok", "processed": 0, "ignored": 0, "events": []}

                uids = [int(u) for u in data[0].split() if u.isdigit()]
                if not include_today_unseen and self.min_uid is not None:
                    uids = [u for u in uids if u > self.min_uid]

                # Process oldest-first, capped at max_batch per poll tick
                for uid in uids[:max_batch]:
                    ftyp, msg_data = imap.uid("FETCH", str(uid), "(RFC822)")
                    if ftyp != "OK" or not msg_data or not isinstance(msg_data[0], tuple):
                        continue

                    raw_bytes = msg_data[0][1]
                    parsed = parse_raw_rfc822_message(raw_bytes, fallback_recipient=settings.IMAP_USER)

                    # Self-sender guard: never process our own sent mail
                    if not parsed["sender_email"] or parsed["sender_email"] == settings.IMAP_USER.strip().lower():
                        ignored_now += 1
                        self.ignored_count += 1
                        if self.min_uid is None or uid > self.min_uid:
                            self.min_uid = uid
                        continue

                    db = SessionLocal()
                    try:
                        res = pipeline_engine.process_inbound_email(
                            db=db,
                            sender_email=parsed["sender_email"],
                            sender_name=parsed["sender_name"],
                            recipient_email=parsed["recipient_email"],
                            subject=parsed["subject"],
                            body=parsed["body"],
                            html_body=parsed.get("html_body"),
                            message_id=parsed["message_id"],
                            in_reply_to=parsed["in_reply_to"],
                            references=parsed["references"],
                            headers=parsed["headers"],
                            attachments=parsed["attachments"],
                        )
                    finally:
                        db.close()

                    # Mark email as SEEN in mailbox so it's not re-fetched
                    imap.uid("STORE", str(uid), "+FLAGS", "(\\Seen)")
                    if self.min_uid is None or uid > self.min_uid:
                        self.min_uid = uid

                    ev = {
                        "sender_email": parsed["sender_email"],
                        "subject": parsed["subject"],
                        "attachments": len(parsed["attachments"]),
                        "status": res.get("status"),
                        "current_state": res.get("current_state"),
                        "application_id": res.get("application_id"),
                        "reason": res.get("reason"),
                    }
                    batch_events.append(ev)
                    self._record_event(ev)

                    if res.get("status") == "processed":
                        processed_now += 1
                        self.processed_count += 1
                    else:
                        ignored_now += 1
                        self.ignored_count += 1

        except Exception as exc:
            self.connected = False
            self.last_error = str(exc)
            return {"status": "error", "error": str(exc), "processed": processed_now, "ignored": ignored_now, "events": batch_events}

        return {
            "status": "ok",
            "processed": processed_now,
            "ignored": ignored_now,
            "events": batch_events,
        }

    def get_status(self) -> dict[str, Any]:
        return {
            "enabled": settings.IMAP_ENABLED,
            "running": self.running,
            "connected": self.connected,
            "imap_host": settings.IMAP_HOST,
            "imap_port": settings.IMAP_PORT,
            "smtp_host": settings.SMTP_HOST,
            "smtp_port": settings.SMTP_PORT,
            "email_user": settings.IMAP_USER,
            "poll_seconds": settings.IMAP_POLL_SECONDS,
            "last_poll_at": self.last_poll_at,
            "last_error": self.last_error,
            "processed_count": self.processed_count,
            "ignored_count": self.ignored_count,
            "recent_events": self.recent_events[:10],
        }


imap_worker = ImapInboxWorker()
