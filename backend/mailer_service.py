"""
Outbound Email Delivery, Threading, Shadow Mode, Hard Loop Guard, & 1-Click Approval Notifications.
Covers Blueprint Pages 4, 5, 6, 7:
- Setback #1: Clean plain-text emails via Resend / Postmark / SMTP (or Local Sandbox).
- Setback #2: Hard database limit (max 2 AI outbound messages per thread) to prevent auto-reply wars.
- Setback #6: Unique Reply-To tracking tags (intake+app_<token>@domain) + RFC In-Reply-To headers.
- Setback #7: Polite AI-assisted screening disclosure in automated replies.
- Value Add #2: Signed 1-Click Approval/Reject URLs for Slack Block Kit & Email Digest cards.
- Value Add #5: Shadow Mode (logs 'Here is what I would have sent' without emailing externally).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import smtplib
import socket
import ssl
import time
import urllib.error
import urllib.request
from email.message import EmailMessage
from typing import Any
from uuid import uuid4

from sqlalchemy.orm import Session

import models
from config import settings


class _IPv4SMTP(smtplib.SMTP):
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


AI_DISCLOSURE_FOOTER = (
    "\n\n---\n"
    "Note: This message was sent by our AI-assisted screening assistant to help review inquiries faster. "
    "All final decisions are reviewed and approved by a human team member."
)


def make_reply_to_address(pipeline: models.Pipeline, application: models.Application) -> str:
    base = pipeline.intake_email or settings.EMAIL_FROM_ADDRESS
    local_part, _, domain = base.partition("@")
    local_base = local_part.split("+")[0]
    domain = domain or settings.INBOUND_DOMAIN
    return f"{local_base}+{application.reply_to_token}@{domain}"


def generate_rfc_message_id() -> str:
    return f"<{uuid4().hex}@{settings.INBOUND_DOMAIN}>"


# ==========================================
# VALUE ADD #2: SIGNED 1-CLICK APPROVAL LINKS
# ==========================================

def create_one_click_token(application_id: int, action: str, expires_in_seconds: int = 7 * 24 * 3600) -> str:
    exp = int(time.time()) + expires_in_seconds
    payload = f"{application_id}:{action}:{exp}"
    sig = hmac.new(settings.APP_SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"{application_id}.{action}.{exp}.{sig}"


def verify_one_click_token(token: str) -> tuple[int, str] | None:
    try:
        app_id_s, action, exp_s, sig = token.split(".")
        if action not in {"approve", "reject"}:
            return None
        if int(exp_s) < int(time.time()):
            return None
        payload = f"{app_id_s}:{action}:{exp_s}"
        expected = hmac.new(
            settings.APP_SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()[:32]
        if not hmac.compare_digest(sig, expected):
            return None
        return int(app_id_s), action
    except Exception:
        return None


def build_one_click_links(application_id: int) -> dict[str, str]:
    approve_token = create_one_click_token(application_id, "approve")
    reject_token = create_one_click_token(application_id, "reject")
    return {
        "approve_url": f"{settings.BACKEND_URL}/approvals/one-click?token={approve_token}",
        "reject_url": f"{settings.BACKEND_URL}/approvals/one-click?token={reject_token}",
    }


# ==========================================
# EXTERNAL TRANSPORT DISPATCHERS
# ==========================================

def _dispatch_external_email(
    to_email: str,
    subject: str,
    body: str,
    reply_to: str,
    in_reply_to: str | None,
    rfc_message_id: str,
) -> str:
    provider = settings.active_email_provider()
    clean_subject = re.sub(r"\s+", " ", subject or "").strip()

    if provider == "brevo":
        # Brevo HTTPS API (port 443 — never blocked on Render Free Tier; works with any verified Gmail address!)
        headers: dict[str, str] = {"Message-ID": rfc_message_id}
        if in_reply_to:
            headers["In-Reply-To"] = in_reply_to
            headers["References"] = in_reply_to
        payload: dict[str, Any] = {
            "sender": {"name": settings.EMAIL_FROM_NAME, "email": settings.EMAIL_FROM_ADDRESS},
            "to": [{"email": to_email}],
            "replyTo": {"email": reply_to},
            "subject": clean_subject,
            "textContent": body,
            "headers": headers,
        }
        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "api-key": settings.BREVO_API_KEY,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            if 200 <= resp.status < 300:
                return "brevo_sent"
        raise RuntimeError(f"Brevo returned unexpected status")

    if provider == "resend":
        payload = {
            "from": f"{settings.EMAIL_FROM_NAME} <{settings.EMAIL_FROM_ADDRESS}>",
            "to": [to_email],
            "reply_to": reply_to,
            "subject": clean_subject,
            "text": body,
            "headers": {"Message-ID": rfc_message_id},
        }
        if in_reply_to:
            payload["headers"]["In-Reply-To"] = in_reply_to
            payload["headers"]["References"] = in_reply_to
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {settings.RESEND_API_KEY}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            if 200 <= resp.status < 300:
                return "resend_sent"
        raise RuntimeError("Resend returned unexpected status")

    if provider == "postmark":
        pm_headers = [{"Name": "Message-ID", "Value": rfc_message_id}]
        if in_reply_to:
            pm_headers.append({"Name": "In-Reply-To", "Value": in_reply_to})
            pm_headers.append({"Name": "References", "Value": in_reply_to})
        payload = {
            "From": f"{settings.EMAIL_FROM_NAME} <{settings.EMAIL_FROM_ADDRESS}>",
            "To": to_email,
            "ReplyTo": reply_to,
            "Subject": clean_subject,
            "TextBody": body,
            "Headers": pm_headers,
        }
        req = urllib.request.Request(
            "https://api.postmarkapp.com/email",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-Postmark-Server-Token": settings.POSTMARK_API_KEY,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            if 200 <= resp.status < 300:
                return "postmark_sent"
        raise RuntimeError("Postmark returned unexpected status")

    if provider == "smtp":
        msg = EmailMessage()
        msg["From"] = f"{settings.EMAIL_FROM_NAME} <{settings.EMAIL_FROM_ADDRESS}>"
        msg["To"] = to_email
        msg["Reply-To"] = reply_to
        msg["Subject"] = clean_subject
        msg["Message-ID"] = rfc_message_id
        if in_reply_to:
            msg["In-Reply-To"] = in_reply_to
            msg["References"] = in_reply_to
        msg.set_content(body)
        ctx = ssl.create_default_context()
        if settings.SMTP_PORT == 465:
            with _IPv4SMTP_SSL(settings.SMTP_HOST, 465, timeout=12, context=ctx) as server:
                server.ehlo()
                if settings.SMTP_USER and settings.SMTP_PASSWORD:
                    server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                server.send_message(msg)
        else:
            try:
                with _IPv4SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=12) as server:
                    server.ehlo()
                    if settings.SMTP_USE_TLS:
                        server.starttls(context=ctx)
                        server.ehlo()
                    if settings.SMTP_USER and settings.SMTP_PASSWORD:
                        server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                    server.send_message(msg)
            except Exception:
                if settings.SMTP_PORT != 587:
                    raise
                with _IPv4SMTP_SSL(settings.SMTP_HOST, 465, timeout=12, context=ctx) as server:
                    server.ehlo()
                    if settings.SMTP_USER and settings.SMTP_PASSWORD:
                        server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                    server.send_message(msg)
        return "smtp_sent"

    # Simulated local sandbox mode (default when no external mail credentials are set)
    return "simulated"


# ==========================================
# CORE OUTBOUND SENDER (WITH LOOP GUARD & SHADOW MODE)
# ==========================================

def send_application_email(
    db: Session,
    pipeline: models.Pipeline,
    application: models.Application,
    message_type: str,
    subject: str,
    body: str,
    *,
    is_automated_ai: bool = True,
    force_live_send: bool = False,
) -> models.Message:
    """
    Sends (or shadow-logs) an email in the application's thread.
    - Enforces hard AI outbound limit (Setback #2) when is_automated_ai=True.
    - Respects pipeline.shadow_mode unless force_live_send=True (human explicitly releasing/sending).
    - Appends polite AI disclosure footer for automated AI emails (Setback #7).
    """
    reply_to = make_reply_to_address(pipeline, application)
    rfc_message_id = generate_rfc_message_id()

    last_inbound = (
        db.query(models.Message)
        .filter(
            models.Message.application_id == application.id,
            models.Message.direction == "inbound",
        )
        .order_by(models.Message.created_at.desc())
        .first()
    )
    in_reply_to = last_inbound.rfc_message_id if last_inbound else None

    full_body = body.strip()
    if is_automated_ai and "AI-assisted screening" not in full_body:
        full_body += AI_DISCLOSURE_FOOTER

    # Hard Loop Guard (Setback #2): mathematically impossible to enter an OOO war
    if is_automated_ai and application.ai_outbound_count >= settings.MAX_AI_OUTBOUND_PER_THREAD:
        msg = models.Message(
            application_id=application.id,
            direction="shadow_outbound",
            message_type=message_type,
            sender=pipeline.intake_email or settings.EMAIL_FROM_ADDRESS,
            recipient=application.sender_email,
            reply_to=reply_to,
            subject=subject,
            raw_body=full_body,
            rfc_message_id=rfc_message_id,
            in_reply_to=in_reply_to,
            headers_json={"X-Loop-Guard": "blocked_max_ai_outbound_reached"},
            attachments_json=[],
            delivery_status="blocked_loop_guard",
        )
        db.add(msg)
        db.flush()
        return msg

    # Shadow Mode (Value Add #5): Safe Test Week
    if pipeline.shadow_mode and not force_live_send:
        msg = models.Message(
            application_id=application.id,
            direction="shadow_outbound",
            message_type=message_type,
            sender=pipeline.intake_email or settings.EMAIL_FROM_ADDRESS,
            recipient=application.sender_email,
            reply_to=reply_to,
            subject=subject,
            raw_body=full_body,
            rfc_message_id=rfc_message_id,
            in_reply_to=in_reply_to,
            headers_json={"X-Shadow-Mode": "true", "Reply-To": reply_to},
            attachments_json=[],
            delivery_status="shadow_logged",
        )
        if is_automated_ai:
            application.ai_outbound_count += 1
        db.add(msg)
        db.flush()
        return msg

    clean_subject = re.sub(r"\s+", " ", subject or "").strip()

    # Live send (or simulated local transport)
    delivery_error: str | None = None
    try:
        delivery_status = _dispatch_external_email(
            to_email=application.sender_email,
            subject=clean_subject,
            body=full_body,
            reply_to=reply_to,
            in_reply_to=in_reply_to,
            rfc_message_id=rfc_message_id,
        )
    except urllib.error.HTTPError as exc:
        delivery_status = "failed"
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:260]
        except Exception:
            err_body = str(exc)
        delivery_error = f"HTTP {exc.code}: {err_body}"
    except Exception as exc:
        delivery_status = "failed"
        delivery_error = f"{type(exc).__name__}: {str(exc)[:260]}"

    if is_automated_ai:
        application.ai_outbound_count += 1

    msg_headers = {
        "Reply-To": reply_to,
        "Auto-Submitted": "auto-replied" if is_automated_ai else "no",
        "X-Email-Provider": settings.active_email_provider(),
    }
    if delivery_error:
        msg_headers["X-Delivery-Error"] = delivery_error

    msg = models.Message(
        application_id=application.id,
        direction="outbound",
        message_type=message_type,
        sender=pipeline.intake_email or settings.EMAIL_FROM_ADDRESS,
        recipient=application.sender_email,
        reply_to=reply_to,
        subject=clean_subject,
        raw_body=full_body,
        rfc_message_id=rfc_message_id,
        in_reply_to=in_reply_to,
        headers_json=msg_headers,
        attachments_json=[],
        delivery_status=delivery_status,
    )
    db.add(msg)
    db.flush()
    return msg


# ==========================================
# VALUE ADD #2: SLACK NOTIFICATION CARD
# ==========================================

def notify_approval_ready_slack(
    pipeline: models.Pipeline,
    application: models.Application,
    evidence_highlights: list[str],
) -> bool:
    webhook = pipeline.slack_webhook_url or settings.SLACK_WEBHOOK_URL
    if not webhook:
        return False

    links = build_one_click_links(application.id)
    highlights_md = "\n".join(f"• {h}" for h in evidence_highlights[:3]) or "• Cleared all 3 screening blocks."
    payload = {
        "text": f"New qualified candidate ready for approval: {application.sender_name or application.sender_email} ({application.overall_score}/100)",
        "blocks": [
            {
                "type": "header",
                "text": {
                    "type": "plain_text",
                    "text": f"Approval Needed: {application.sender_name or application.sender_email} ({application.overall_score}/100)",
                },
            },
            {
                "type": "section",
                "text": {
                    "type": "mrkdwn",
                    "text": (
                        f"*Pipeline:* {pipeline.name}\n"
                        f"*Blocks:* B1 Passed ✅  •  B2 Passed ✅  •  B3 Q&A Passed ✅\n\n"
                        f"*10-Second Evidence Highlights:*\n{highlights_md}"
                    ),
                },
            },
            {
                "type": "actions",
                "elements": [
                    {
                        "type": "button",
                        "text": {"type": "plain_text", "text": "Approve & Send"},
                        "style": "primary",
                        "url": links["approve_url"],
                    },
                    {
                        "type": "button",
                        "text": {"type": "plain_text", "text": "Reject"},
                        "style": "danger",
                        "url": links["reject_url"],
                    },
                    {
                        "type": "button",
                        "text": {"type": "plain_text", "text": "Open Dashboard"},
                        "url": f"{settings.FRONTEND_URL}/?applicationId={application.id}",
                    },
                ],
            },
        ],
    }

    try:
        req = urllib.request.Request(
            webhook,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            return 200 <= resp.status < 300
    except Exception:
        return False
