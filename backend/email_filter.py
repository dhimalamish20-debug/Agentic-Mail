"""
Zero-AI-Cost Multi-Layer Deterministic Email Pre-Filtering, Caching & Flood Protection
(Rules 1, 2, 3, 5, 6, 7).

Execution Order (ZERO external LLM calls during this entire module):
  Layer 0: Flood & Resource Protection (concurrency semaphore, per-sender/per-account sliding-window rate limits,
           attachment count/size/malicious-extension/MIME validation).
  Layer 1: Safe HTML sanitization & attachment metadata/hash normalization.
  Layer 2: Pipeline recipient routing & active pipeline verification.
  Layer 3: Duplicate RFC Message-ID & per-pipeline normalized content fingerprint deduplication.
  Layer 4: Deterministic Early Rejection (DB BlockedRules, known spam/notification/bulk domains,
           automated/bulk/newsletter/OOO headers, confirmed spam lures). Unknown human senders are NOT
           blindly rejected.
  Layer 5: Safe Per-Pipeline Classification Cache lookup (scoped by pipeline_id + pipeline_version_hash +
           sender/domain + normalized subject/body + attachment hashes + TTL).
  Layer 6: Transparent Local Deterministic Scoring Engine returning:
             - "rejected_prefilter" (score <= FILTER_REJECT_THRESHOLD, default -15) -> 0 AI calls
             - "accepted_no_ai"     (score >= FILTER_AUTO_ACCEPT_THRESHOLD, default +35) -> 0 AI calls
             - "uncertain"          (between thresholds) -> eligible for centralized AI Gateway
"""

from __future__ import annotations

import base64
import hashlib
import html
import json
import re
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

import models
from config import settings
from resume_parser import extract_document_bytes, validate_uploaded_document


# ==========================================
# CONSTANTS & DETERMINISTIC RULE SETS
# ==========================================

MALICIOUS_EXTENSIONS = {
    ".exe", ".bat", ".cmd", ".com", ".scr", ".pif", ".msi", ".msp",
    ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".ps1", ".psm1",
    ".jar", ".hta", ".dll", ".cpl", ".reg", ".sh", ".bash", ".apk",
    ".iso", ".img", ".lnk", ".docm", ".xlsm", ".pptm", ".cab",
}

MALICIOUS_MIME_TYPES = {
    "application/x-msdownload",
    "application/x-dosexec",
    "application/x-executable",
    "application/x-msi",
    "application/x-sh",
    "application/x-csh",
    "application/x-bat",
    "application/javascript",
    "text/javascript",
    "application/x-javascript",
    "application/java-archive",
    "application/hta",
    "application/vnd.ms-word.document.macroenabled.12",
    "application/vnd.ms-excel.sheet.macroenabled.12",
    "application/vnd.ms-powerpoint.presentation.macroenabled.12",
}

ALLOWED_DOCUMENT_EXTENSIONS = {".pdf", ".docx", ".txt"}

# High-confidence automated notification / bulk marketing / known spam domains
KNOWN_AUTOMATED_OR_BULK_DOMAINS = {
    "alibaba.com",
    "service.alibaba.com",
    "notice.alibaba.com",
    "alibaba-inc.com",
    "aliexpress.com",
    "brevo.com",
    "mail.brevo.com",
    "sendinblue.com",
    "mailchimp.com",
    "mandrillapp.com",
    "sendgrid.net",
    "constantcontact.com",
    "klaviyo.com",
    "hubspotemail.net",
    "mailgun.org",
    "temu.com",
    "shein.com",
    "facebookmail.com",
    "quora.com",
    "pinterest.com",
    "substack.com",
    "medium.com",
}

KNOWN_MALICIOUS_OR_DISPOSABLE_SPAM_DOMAINS = {
    "mailinator.com",
    "guerrillamail.com",
    "10minutemail.com",
    "yopmail.com",
    "tempmail.com",
    "trashmail.com",
    "sharklasers.com",
    "spam4.me",
    "phishing-lure.invalid",
    "malware-drop.invalid",
    "scam-promo.invalid",
}

AUTO_SENDER_LOCAL_PATTERNS = [
    r"^no[-_.]?reply$",
    r"^noreply\d*$",
    r"^do[-_.]?not[-_.]?reply$",
    r"^donotreply$",
    r"^mailer[-_.]?daemon$",
    r"^postmaster$",
    r"^notifications?$",
    r"^newsletter$",
    r"^news$",
    r"^remind(er)?$",
    r"^marketing$",
    r"^promo(tions)?$",
    r"^offers?$",
    r"^deals?$",
    r"^bounce(s)?$",
    r"^digest$",
    r"^alerts?$",
    r"^campaign(s)?$",
    r"^updates?$",
    r"^automailer$",
]

AUTO_SUBJECT_PATTERNS = [
    r"^automatic reply:",
    r"^auto:",
    r"^out of office",
    r"^ooo:",
    r"^undeliverable:",
    r"^delivery status notification",
    r"^mail delivery failed",
    r"^returned mail:",
    r"\balibaba\b.*(trade|order|supplier|alert|inquiry|notification|quote|promo)",
    r"\bbrevo\b.*(campaign|verify|notification|billing|quota|report|update|newsletter)",
    r"\bsendinblue\b.*(campaign|notification|report|update)",
]

CONFIRMED_SPAM_PATTERNS = [
    r"\b(bitcoin|crypto)\s+(doubler|airdrop|giveaway|guaranteed\s+returns?)\b",
    r"\b(congratulations|you\s+have\s+won)\b.*(lottery|prize|gift\s+card|\$\d{3,})",
    r"\b(viagra|cialis|casino\s+bonus|slot\s+jackpot|forex\s+signals?)\b",
    r"\b(buy\s+(cheap\s+)?(followers|backlinks|traffic|views))\b",
    r"\b(nigerian\s+prince|wire\s+transfer\s+urgent|claim\s+your\s+\$?\d+\s*(million|prize))\b",
    r"\b(100%\s+free\s+gift\s+card|act\s+now\s+limited\s+time\s+offer)\b",
    r"\b(rank\s+#1\s+on\s+google\s+guaranteed|seo\s+backlink\s+package)\b",
]

NEWSLETTER_OR_PROMO_PHRASES = [
    r"\bunsubscribe\b",
    r"\bmanage\s+(your\s+)?(email\s+)?preferences\b",
    r"\bopt[\s-]?out\b",
    r"\bview\s+(this\s+email\s+)?in\s+(your\s+)?browser\b",
    r"\byou\s+are\s+receiving\s+this\s+(email|message)\s+because\b",
    r"\bweekly\s+(digest|roundup|newsletter)\b",
    r"\bmonthly\s+(digest|newsletter)\b",
]

PROMO_SALES_PHRASES = [
    r"\b\d{1,2}%\s*off\b",
    r"\bflash\s+sale\b",
    r"\blimited\s+time\s+offer\b",
    r"\b(promo|discount|coupon)\s+code\b",
    r"\b(shop|buy|order)\s+now\b",
    r"\bfree\s+shipping\b",
    r"\bblack\s+friday\b",
    r"\bcyber\s+monday\b",
    r"\bspecial\s+offer\b",
    r"\bclaim\s+your\s+(discount|deal|bonus)\b",
]

UNRELATED_NOTIFICATION_PHRASES = [
    r"\bverify\s+your\s+(email|account)\b",
    r"\bpassword\s+reset\b",
    r"\bsecurity\s+alert\b",
    r"\bnew\s+(sign[\s-]?in|login)\s+detected\b",
    r"\border\s+#?\d{4,}\b",
    r"\btracking\s+number\b",
    r"\bshipment\s+(confirmed|shipped|delivered)\b",
    r"\btrade\s+assurance\b",
    r"\bsupplier\s+quoted\b",
    r"\byour\s+brevo\s+(account|plan|campaign|smtp)\b",
    r"\byour\s+alibaba\s+(account|order|inquiry|message)\b",
    r"\binvoice\s+#?\d{4,}\s+(paid|due|ready)\b",
]

APPLICATION_SUBJECT_TERMS = [
    "application", "applying", "applicant", "candidate", "position", "role",
    "job", "resume", "cv", "curriculum vitae", "hiring", "developer",
    "engineer", "designer", "manager", "internship", "intern", "frontend",
    "backend", "fullstack", "full-stack", "react", "python", "inquiry",
    "proposal", "partnership", "agency", "quote", "rfp", "vendor",
]

APPLICATION_BODY_PHRASES = [
    r"\bapplying\s+for\b",
    r"\bapplication\s+for\b",
    r"\bplease\s+find\s+(attached|my)\b",
    r"\battached\s+(is\s+)?my\s+(resume|cv|portfolio|proposal)\b",
    r"\b\d+\+?\s*(years?|yrs?)\s+(of\s+)?experience\b",
    r"\binterested\s+in\s+the\s+(role|position|opening|opportunity|partnership)\b",
    r"\bcover\s+letter\b",
    r"\bwork\s+experience\b",
    r"\bgithub\.com/\w+",
    r"\blinkedin\.com/in/\w+",
    r"\bproject\s+(scope|timeline|budget)\b",
    r"\bstrategic\s+partnership\b",
]

RESUME_CONTENT_MARKERS = [
    r"\b(work\s+)?experience\b",
    r"\beducation\b",
    r"\bskills\b",
    r"\bprojects?\b",
    r"\bemployment\b",
    r"\bsummary\b",
    r"\bcertifications?\b",
    r"\bbachelor|master|b\.sc|m\.sc|b\.tech|university|college\b",
]

RESUME_FILENAME_HINTS = ("resume", "cv", "curriculum", "vitae", "profile", "bio", "portfolio", "proposal", "deck")


# ==========================================
# DATA STRUCTURES
# ==========================================

@dataclass
class AttachmentInspection:
    filename: str
    ext: str
    content_type: str
    size_bytes: int
    sha256: str
    is_malicious: bool = False
    malicious_reason: str | None = None
    is_valid_document: bool = False
    is_resume_filename: bool = False
    extracted_preview: str = ""
    has_resume_structure: bool = False


@dataclass
class PreFilterDecision:
    decision: str  # rejected_prefilter | duplicate_ignored | rate_limited | accepted_no_ai | uncertain | cached_hit
    local_score: int
    reason: str
    signals: list[dict[str, Any]] = field(default_factory=list)
    pipeline: models.Pipeline | None = None
    pipeline_version_hash: str = ""
    fingerprint: str = ""
    sender_domain: str = ""
    sanitized_body: str = ""
    has_valid_cv: bool = False
    attachment_names: list[str] = field(default_factory=list)
    cached_result: dict[str, Any] | None = None
    existing_application_id: int | None = None
    is_existing_thread: bool = False


# ==========================================
# RULE 1: SAFE HTML SANITIZATION
# ==========================================

def sanitize_html_to_text(raw_html: str | None) -> str:
    """Safely strips dangerous tags, scripts, styles, and comments from HTML emails."""
    if not raw_html:
        return ""
    text = re.sub(r"<!--.*?-->", " ", raw_html, flags=re.DOTALL)
    text = re.sub(r"<(script|style|iframe|object|embed|noscript)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<(br|hr)\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"</(p|div|li|tr|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t\r]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_domain(email_addr: str) -> str:
    cleaned = (email_addr or "").strip().lower()
    if "@" not in cleaned:
        return ""
    return cleaned.rsplit("@", 1)[1].strip()


def extract_local_part(email_addr: str) -> str:
    cleaned = (email_addr or "").strip().lower()
    if "@" not in cleaned:
        return cleaned
    return cleaned.split("@", 1)[0].strip()


def normalize_text_for_fingerprint(text: str) -> str:
    lowered = (text or "").lower()
    # Strip dynamic tracking query params & normalize whitespace
    lowered = re.sub(r"https?://\S+", lambda m: m.group(0).split("?")[0], lowered)
    lowered = re.sub(r"\s+", " ", lowered).strip()
    return lowered[:4000]


def compute_pipeline_version_hash(pipeline: models.Pipeline | None) -> str:
    if not pipeline:
        return "no-pipeline"
    payload = {
        "id": pipeline.id,
        "name": pipeline.name,
        "category": pipeline.category,
        "intake_email": (pipeline.intake_email or "").lower(),
        "trigger_keywords": sorted(str(k).lower() for k in (pipeline.trigger_keywords or [])),
        "require_document": bool(pipeline.require_document),
        "block2_criteria": pipeline.block2_criteria or {},
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def compute_email_fingerprint(
    pipeline_id: int | None,
    pipeline_version_hash: str,
    sender_email: str,
    sender_domain: str,
    subject: str,
    normalized_body: str,
    attachment_hashes: list[str],
    scope_to_sender: bool = True,
) -> str:
    """
    Rule 5: Safe per-pipeline fingerprint including pipeline_id, pipeline_version_hash,
    sender/domain signals, normalized subject, normalized body, and sorted attachment hashes.
    Includes sender_email by default so applicant decisions are never shared between unrelated people.
    """
    parts = [
        f"pid:{pipeline_id or 0}",
        f"pver:{pipeline_version_hash}",
        f"sender:{(sender_email or '').strip().lower()}" if scope_to_sender else f"domain:{sender_domain}",
        f"domain:{sender_domain}",
        f"subj:{normalize_text_for_fingerprint(subject)[:300]}",
        f"body:{normalize_text_for_fingerprint(normalized_body)[:2000]}",
        f"atts:{','.join(sorted(attachment_hashes))}",
    ]
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()


# ==========================================
# RULE 6: SPAM FLOOD & RESOURCE GUARD
# ==========================================

class FloodProtectionGuard:
    """
    In-memory sliding-window rate limiter + bounded concurrency semaphore.
    Protects against:
      - Per-sender email floods
      - Per-account / inbox webhook bursts
      - Concurrent processing overload (backpressure)
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sender_buckets: dict[str, deque[float]] = {}
        self._account_buckets: dict[str, deque[float]] = {}
        self._sem_limit = max(1, int(settings.MAX_CONCURRENT_INGEST_WORKERS))
        self._semaphore = threading.BoundedSemaphore(self._sem_limit)

    def reset(self) -> None:
        with self._lock:
            self._sender_buckets.clear()
            self._account_buckets.clear()
            self._sem_limit = max(1, int(settings.MAX_CONCURRENT_INGEST_WORKERS))
            self._semaphore = threading.BoundedSemaphore(self._sem_limit)

    def _prune(self, bucket: deque[float], cutoff: float) -> None:
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_rate_limits(
        self,
        sender_email: str,
        recipient_email: str,
        now_ts: float | None = None,
    ) -> tuple[bool, str | None]:
        """Returns (allowed, reason_if_blocked)."""
        now = time.monotonic() if now_ts is None else now_ts
        cutoff = now - 60.0
        sender_key = (sender_email or "unknown").strip().lower()
        account_key = (recipient_email or "default").strip().lower()

        per_sender_limit = max(1, int(settings.RATE_LIMIT_PER_SENDER_PER_MIN))
        per_account_limit = max(1, int(settings.RATE_LIMIT_PER_ACCOUNT_PER_MIN))

        with self._lock:
            # Periodic cleanup to keep memory bounded during large spam floods
            if len(self._sender_buckets) > 5000:
                stale_keys = [k for k, q in self._sender_buckets.items() if not q or q[-1] < cutoff]
                for k in stale_keys:
                    del self._sender_buckets[k]

            s_bucket = self._sender_buckets.setdefault(sender_key, deque())
            self._prune(s_bucket, cutoff)
            if len(s_bucket) >= per_sender_limit:
                return (
                    False,
                    f"Per-sender rate limit exceeded ({per_sender_limit}/min) for {sender_key}.",
                )

            a_bucket = self._account_buckets.setdefault(account_key, deque())
            self._prune(a_bucket, cutoff)
            if len(a_bucket) >= per_account_limit:
                return (
                    False,
                    f"Per-account intake rate limit exceeded ({per_account_limit}/min) for {account_key}.",
                )

            s_bucket.append(now)
            a_bucket.append(now)
            return True, None

    def acquire_worker_slot(self, timeout_seconds: float = 0.25) -> bool:
        return self._semaphore.acquire(timeout=timeout_seconds)

    def release_worker_slot(self) -> None:
        try:
            self._semaphore.release()
        except ValueError:
            pass


flood_guard = FloodProtectionGuard()


# ==========================================
# ATTACHMENT INSPECTION (RULE 1, 2, 6)
# ==========================================

def inspect_attachments(
    attachments: list[dict[str, Any]] | None,
) -> tuple[list[AttachmentInspection], bool, str | None]:
    """
    Validates attachment count, size limits, malicious extensions/MIME types,
    and performs fast zero-AI local text peek for resume structure signals.
    Returns (inspections, has_malicious_or_flood, reject_reason).
    """
    att_list = attachments or []
    max_count = max(1, int(settings.MAX_ATTACHMENTS_PER_EMAIL))
    if len(att_list) > max_count:
        return (
            [],
            True,
            f"Attachment flood rejected: {len(att_list)} attachments exceeds limit of {max_count}.",
        )

    inspections: list[AttachmentInspection] = []
    total_bytes = 0
    max_total_bytes = max(settings.MAX_FILE_SIZE * 2, 20 * 1024 * 1024)

    for att in att_list:
        raw_name = str(att.get("filename") or "attachment")
        filename = Path(raw_name).name
        lower_name = filename.lower()
        ext = Path(lower_name).suffix
        content_type = str(att.get("content_type") or "").strip().lower()

        # Check double extensions like resume.pdf.exe or invoice.docx.js
        suffixes = [s.lower() for s in Path(lower_name).suffixes]
        if ext in MALICIOUS_EXTENSIONS or any(s in MALICIOUS_EXTENSIONS for s in suffixes):
            return (
                inspections,
                True,
                f"Malicious executable/script attachment blocked: {filename}",
            )

        if content_type in MALICIOUS_MIME_TYPES:
            return (
                inspections,
                True,
                f"Malicious attachment MIME type blocked: {content_type} ({filename})",
            )

        content_bytes: bytes | None = None
        if att.get("saved_path") and Path(att["saved_path"]).exists():
            content_bytes = Path(att["saved_path"]).read_bytes()
        elif att.get("content_base64"):
            try:
                content_bytes = base64.b64decode(att["content_base64"])
            except Exception:
                content_bytes = b""
        elif att.get("content_text") is not None:
            content_bytes = str(att["content_text"]).encode("utf-8")
            if ext not in ALLOWED_DOCUMENT_EXTENSIONS:
                ext = ".txt"
                filename = f"{Path(filename).stem}.txt"
                lower_name = filename.lower()

        size_bytes = len(content_bytes or b"")
        if size_bytes > settings.MAX_FILE_SIZE:
            return (
                inspections,
                True,
                f"Oversized attachment rejected ({size_bytes} bytes > {settings.MAX_FILE_SIZE} bytes): {filename}",
            )
        total_bytes += size_bytes
        if total_bytes > max_total_bytes:
            return (
                inspections,
                True,
                f"Total attachment size limit exceeded ({total_bytes} bytes).",
            )

        sha = hashlib.sha256(content_bytes or filename.encode("utf-8")).hexdigest()[:24]
        is_resume_name = any(hint in lower_name for hint in RESUME_FILENAME_HINTS)

        is_valid_doc = False
        preview = ""
        has_resume_struct = False

        if content_bytes and ext in ALLOWED_DOCUMENT_EXTENSIONS:
            valid, _err = validate_uploaded_document(filename, content_bytes)
            if valid:
                is_valid_doc = True
                # Local zero-AI text check (allow_ocr=False so ZERO AI calls happen in pre-filter!)
                try:
                    ext_res = extract_document_bytes(content_bytes, filename, db=None, allow_ocr=False)
                    preview = (ext_res.text or "")[:3000]
                    marker_hits = sum(1 for pat in RESUME_CONTENT_MARKERS if re.search(pat, preview, re.IGNORECASE))
                    has_resume_struct = marker_hits >= 2
                except Exception:
                    preview = ""
            else:
                # Disguised binary pretending to be a PDF/DOCX/TXT (e.g., MZ executable header renamed .pdf)
                if content_bytes[:2] == b"MZ" or content_bytes[:4] == b"\x7fELF":
                    return (
                        inspections,
                        True,
                        f"Disguised binary executable detected inside attachment: {filename}",
                    )

        inspections.append(
            AttachmentInspection(
                filename=filename,
                ext=ext,
                content_type=content_type,
                size_bytes=size_bytes,
                sha256=sha,
                is_valid_document=is_valid_doc,
                is_resume_filename=is_resume_name,
                extracted_preview=preview,
                has_resume_structure=has_resume_struct,
            )
        )

    return inspections, False, None


# ==========================================
# PIPELINE MATCHING & BLOCKLIST HELPERS
# ==========================================

def _match_active_pipeline(
    db: Session,
    recipient_email: str,
    subject: str,
    body: str,
    explicit_pipeline_id: int | None,
    has_existing_thread: bool,
) -> tuple[models.Pipeline | None, bool, str]:
    """
    Resolves whether the email is addressed to an active pipeline.
    Returns (pipeline, exact_recipient_match, match_mode).
    match_mode: explicit | exact_intake | connected_mailbox | keyword_match | none
    """
    if explicit_pipeline_id:
        p = (
            db.query(models.Pipeline)
            .filter(models.Pipeline.id == explicit_pipeline_id, models.Pipeline.is_active == True)  # noqa: E712
            .first()
        )
        if p:
            return p, True, "explicit"
        return None, False, "inactive_explicit"

    active_pipelines = (
        db.query(models.Pipeline)
        .filter(models.Pipeline.is_active == True)  # noqa: E712
        .order_by(models.Pipeline.created_at.asc())
        .all()
    )
    if not active_pipelines:
        return None, False, "no_active_pipelines"

    rec_clean = (recipient_email or "").strip().lower()
    rec_local, _, rec_domain = rec_clean.partition("@")
    rec_base = f"{rec_local.split('+')[0]}@{rec_domain}" if rec_domain else rec_clean

    # 1. Exact intake email match
    for p in active_pipelines:
        if (p.intake_email or "").strip().lower() == rec_base:
            return p, True, "exact_intake"

    # 2. Connected company mailbox (IMAP_USER / EMAIL_FROM_ADDRESS) or existing open thread
    company_inboxes = {
        (settings.IMAP_USER or "").strip().lower(),
        (settings.EMAIL_FROM_ADDRESS or "").strip().lower(),
    } - {"", "intake@agenticmail.local"}

    is_company_mailbox = rec_base in company_inboxes or has_existing_thread

    # Score keyword matches across active pipelines
    haystack = f"{subject or ''} {body or ''}".lower()
    best_pipeline = None
    best_hits = 0
    for p in active_pipelines:
        hits = sum(1 for kw in (p.trigger_keywords or []) if kw and kw.lower() in haystack)
        if hits > best_hits:
            best_hits = hits
            best_pipeline = p

    if is_company_mailbox:
        return best_pipeline or active_pipelines[0], True, "connected_mailbox"

    # 3. Email addressed to an unknown/inactive recipient NOT matching any active pipeline
    return None, False, "recipient_not_active_pipeline"


def _check_blocked_rules(
    db: Session,
    sender_email: str,
    sender_domain: str,
) -> tuple[bool, str | None]:
    """Checks DB BlockedRule table + built-in malicious/bulk domain lists."""
    sender_l = (sender_email or "").strip().lower()
    domain_l = (sender_domain or "").strip().lower()

    # Check dynamic DB blocklist
    if sender_l or domain_l:
        rules = db.query(models.BlockedRule).all()
        for rule in rules:
            pat = (rule.pattern or "").strip().lower()
            if not pat:
                continue
            if rule.rule_type == "sender" and sender_l == pat:
                return True, rule.reason or f"Blocked sender rule matched: {pat}"
            if rule.rule_type == "domain" and (domain_l == pat or domain_l.endswith("." + pat)):
                return True, rule.reason or f"Blocked domain rule matched: {pat}"

    # Check built-in malicious / disposable spam domains
    for bad_dom in KNOWN_MALICIOUS_OR_DISPOSABLE_SPAM_DOMAINS:
        if domain_l == bad_dom or domain_l.endswith("." + bad_dom):
            return True, f"Known malicious/disposable spam domain blocked: {domain_l}"

    # Check built-in automated notification / bulk marketing domains (Alibaba, Brevo, Mailchimp, etc.)
    for bulk_dom in KNOWN_AUTOMATED_OR_BULK_DOMAINS:
        if domain_l == bulk_dom or domain_l.endswith("." + bulk_dom):
            return True, f"Known automated/bulk notification domain rejected: {domain_l}"

    return False, None


def _check_deterministic_headers_and_sender(
    sender_email: str,
    subject: str,
    headers: dict[str, Any] | None,
) -> tuple[bool, str | None]:
    hdrs = {str(k).lower(): str(v).lower() for k, v in (headers or {}).items()}
    local_part = extract_local_part(sender_email)
    subject_l = (subject or "").strip().lower()

    auto_sub = hdrs.get("auto-submitted", "")
    if auto_sub and auto_sub != "no":
        return True, f"Automated header detected (Auto-Submitted: {auto_sub})"

    for auto_hdr in ("x-auto-reply", "x-autorespond", "x-autoreply", "x-auto-response-suppress"):
        if hdrs.get(auto_hdr):
            return True, f"Auto-reply header detected ({auto_hdr})"

    precedence = hdrs.get("precedence", "")
    if precedence in {"bulk", "junk", "list", "auto_reply"}:
        return True, f"Bulk/list mail header detected (Precedence: {precedence})"

    if "list-unsubscribe" in hdrs or "list-id" in hdrs:
        return True, "Newsletter/mailing-list header present (List-Unsubscribe / List-Id)"

    for marketing_hdr in ("x-campaign", "x-campaign-id", "x-mailchimp-id", "x-sib-id", "x-sendinblue-id", "x-brevo-id"):
        if hdrs.get(marketing_hdr):
            return True, f"Bulk marketing campaign header detected ({marketing_hdr})"

    if hdrs.get("x-spam-flag", "").strip() == "yes" or hdrs.get("x-spam-status", "").startswith("yes"):
        return True, "Inbound mail server flagged message as spam (X-Spam-Flag)"

    for pat in AUTO_SENDER_LOCAL_PATTERNS:
        if re.search(pat, local_part):
            return True, f"Automated/bulk sender local-part rejected ({sender_email})"

    for pat in AUTO_SUBJECT_PATTERNS:
        if re.search(pat, subject_l):
            return True, f"Automated/OOO/notification subject rejected ({subject[:80]})"

    return False, None


# ==========================================
# RULE 5: SAFE PER-PIPELINE CACHE
# ==========================================

def lookup_classification_cache(
    db: Session,
    fingerprint: str,
    pipeline_id: int | None,
    pipeline_version_hash: str,
) -> models.ClassificationCache | None:
    now = datetime.now(timezone.utc)
    entry = (
        db.query(models.ClassificationCache)
        .filter(
            models.ClassificationCache.fingerprint == fingerprint,
            models.ClassificationCache.pipeline_id == pipeline_id,
            models.ClassificationCache.pipeline_version_hash == pipeline_version_hash,
        )
        .first()
    )
    if not entry:
        return None
    expires = entry.expires_at
    if expires is not None:
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires < now:
            db.delete(entry)
            db.flush()
            return None
    entry.hit_count = int(entry.hit_count or 0) + 1
    db.flush()
    return entry


def store_classification_cache(
    db: Session,
    fingerprint: str,
    pipeline_id: int | None,
    pipeline_version_hash: str,
    decision: str,
    local_score: int,
    result_json: dict[str, Any],
) -> None:
    ttl_hours = max(1, int(settings.CLASSIFICATION_CACHE_TTL_HOURS))
    expires_at = datetime.now(timezone.utc) + timedelta(hours=ttl_hours)
    existing = (
        db.query(models.ClassificationCache)
        .filter(models.ClassificationCache.fingerprint == fingerprint)
        .first()
    )
    if existing:
        existing.pipeline_id = pipeline_id
        existing.pipeline_version_hash = pipeline_version_hash
        existing.decision = decision
        existing.local_score = local_score
        existing.result_json = result_json
        existing.expires_at = expires_at
    else:
        db.add(
            models.ClassificationCache(
                fingerprint=fingerprint,
                pipeline_id=pipeline_id,
                pipeline_version_hash=pipeline_version_hash,
                decision=decision,
                local_score=local_score,
                result_json=result_json,
                hit_count=0,
                expires_at=expires_at,
            )
        )
    db.flush()


# ==========================================
# RULE 7: EVENT RECORDING
# ==========================================

def record_filter_event(
    db: Session,
    *,
    pipeline_id: int | None,
    application_id: int | None,
    rfc_message_id: str | None,
    fingerprint: str,
    sender_email: str,
    sender_domain: str,
    recipient_email: str,
    subject: str,
    decision: str,
    local_score: int,
    ai_called: bool,
    ai_avoided: bool,
    cache_hit: bool,
    reason: str,
    signals: list[dict[str, Any]],
) -> models.EmailFilterEvent:
    ev = models.EmailFilterEvent(
        pipeline_id=pipeline_id,
        application_id=application_id,
        rfc_message_id=rfc_message_id,
        fingerprint=fingerprint,
        sender_email=(sender_email or "")[:255],
        sender_domain=(sender_domain or "")[:255],
        recipient_email=(recipient_email or "")[:255],
        subject=(subject or "")[:500],
        decision=decision,
        local_score=int(local_score),
        ai_called=bool(ai_called),
        ai_avoided=bool(ai_avoided),
        cache_hit=bool(cache_hit),
        reason=reason,
        signals_json=signals[:20],
    )
    db.add(ev)
    db.flush()
    return ev


# ==========================================
# MAIN ZERO-AI PRE-FILTER & LOCAL SCORER
# ==========================================

def evaluate_inbound_email(
    db: Session,
    *,
    sender_email: str,
    recipient_email: str,
    subject: str,
    body: str,
    html_body: str | None = None,
    message_id: str | None = None,
    in_reply_to: str | None = None,
    references: str | None = None,
    headers: dict[str, Any] | None = None,
    attachments: list[dict[str, Any]] | None = None,
    explicit_pipeline_id: int | None = None,
    existing_application: models.Application | None = None,
    enforce_rate_limits: bool = True,
) -> PreFilterDecision:
    """
    Runs all deterministic local layers (Rules 1, 2, 3, 5, 6) BEFORE any AI API is called.
    """
    sender_clean = (sender_email or "").strip().lower()
    recipient_clean = (recipient_email or "").strip().lower()
    sender_domain = extract_domain(sender_clean)
    subject_clean = (subject or "").strip()

    sanitized_html = sanitize_html_to_text(html_body)
    plain_body = (body or "").strip()
    if "<html" in plain_body.lower() or "<div" in plain_body.lower() or "<a " in plain_body.lower():
        plain_body = sanitize_html_to_text(plain_body)
    combined_body = "\n".join(part for part in (plain_body, sanitized_html) if part).strip()

    signals: list[dict[str, Any]] = []

    # Layer 0: Per-sender & per-account rate limits (Rule 6)
    if enforce_rate_limits:
        allowed, rl_reason = flood_guard.check_rate_limits(sender_clean, recipient_clean)
        if not allowed:
            fp = compute_email_fingerprint(None, "rate-limit", sender_clean, sender_domain, subject_clean, combined_body, [])
            return PreFilterDecision(
                decision="rate_limited",
                local_score=-100,
                reason=rl_reason or "Rate limit exceeded",
                signals=[{"signal": "rate_limit_exceeded", "weight": -100, "detail": rl_reason}],
                fingerprint=fp,
                sender_domain=sender_domain,
                sanitized_body=combined_body,
            )

    # Layer 1: Duplicate RFC Message-ID check (Rule 1 & 2)
    if message_id:
        existing_msg = (
            db.query(models.Message)
            .filter(models.Message.rfc_message_id == message_id)
            .first()
        )
        if existing_msg:
            fp = compute_email_fingerprint(None, "dup-msgid", sender_clean, sender_domain, subject_clean, combined_body, [])
            return PreFilterDecision(
                decision="duplicate_ignored",
                local_score=0,
                reason="Duplicate RFC Message-ID already processed",
                signals=[{"signal": "duplicate_message_id", "weight": 0}],
                fingerprint=fp,
                sender_domain=sender_domain,
                sanitized_body=combined_body,
                existing_application_id=existing_msg.application_id,
            )
        existing_ev = (
            db.query(models.EmailFilterEvent)
            .filter(models.EmailFilterEvent.rfc_message_id == message_id)
            .first()
        )
        if existing_ev:
            return PreFilterDecision(
                decision="duplicate_ignored",
                local_score=existing_ev.local_score,
                reason="Duplicate RFC Message-ID already evaluated by pre-filter",
                signals=[{"signal": "duplicate_message_id_event", "weight": 0}],
                fingerprint=existing_ev.fingerprint,
                sender_domain=sender_domain,
                sanitized_body=combined_body,
                existing_application_id=existing_ev.application_id,
            )

    # Layer 2: Attachment security & flood validation (Rule 1, 2, 6)
    att_inspections, has_bad_att, bad_att_reason = inspect_attachments(attachments)
    att_hashes = [a.sha256 for a in att_inspections]
    att_names = [a.filename for a in att_inspections]
    if has_bad_att:
        fp = compute_email_fingerprint(None, "bad-att", sender_clean, sender_domain, subject_clean, combined_body, att_hashes)
        return PreFilterDecision(
            decision="rejected_prefilter",
            local_score=-100,
            reason=bad_att_reason or "Malicious or oversized attachment rejected",
            signals=[{"signal": "malicious_or_oversized_attachment", "weight": -100, "detail": bad_att_reason}],
            fingerprint=fp,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            attachment_names=att_names,
        )

    # Layer 3: Blocked senders, malicious domains, automated/bulk domains, headers & OOO (Rule 2)
    is_blocked, block_reason = _check_blocked_rules(db, sender_clean, sender_domain)
    if is_blocked:
        fp = compute_email_fingerprint(None, "blocked", sender_clean, sender_domain, subject_clean, combined_body, att_hashes)
        return PreFilterDecision(
            decision="rejected_prefilter",
            local_score=-100,
            reason=block_reason or "Blocked sender/domain",
            signals=[{"signal": "blocked_sender_or_domain", "weight": -100, "detail": block_reason}],
            fingerprint=fp,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            attachment_names=att_names,
        )

    is_auto_hdr, auto_hdr_reason = _check_deterministic_headers_and_sender(sender_clean, subject_clean, headers)
    if is_auto_hdr:
        fp = compute_email_fingerprint(None, "auto-hdr", sender_clean, sender_domain, subject_clean, combined_body, att_hashes)
        return PreFilterDecision(
            decision="rejected_prefilter",
            local_score=-90,
            reason=auto_hdr_reason or "Automated/bulk email header rejected",
            signals=[{"signal": "automated_or_bulk_header", "weight": -90, "detail": auto_hdr_reason}],
            fingerprint=fp,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            attachment_names=att_names,
        )

    # Layer 4: Pipeline recipient matching (Rule 2: reject messages not addressed to an active pipeline)
    has_existing_thread = existing_application is not None
    if existing_application is not None:
        pipeline = existing_application.pipeline
        exact_rec_match = True
        match_mode = "existing_thread"
    else:
        pipeline, exact_rec_match, match_mode = _match_active_pipeline(
            db=db,
            recipient_email=recipient_clean,
            subject=subject_clean,
            body=combined_body,
            explicit_pipeline_id=explicit_pipeline_id,
            has_existing_thread=False,
        )

    if not pipeline:
        fp = compute_email_fingerprint(None, "no-pipeline", sender_clean, sender_domain, subject_clean, combined_body, att_hashes)
        return PreFilterDecision(
            decision="rejected_prefilter",
            local_score=-80,
            reason=f"Message not addressed to any active pipeline ({recipient_clean}; {match_mode}).",
            signals=[{"signal": "no_active_pipeline_match", "weight": -80, "detail": match_mode}],
            fingerprint=fp,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            attachment_names=att_names,
        )

    pipeline_version_hash = compute_pipeline_version_hash(pipeline)
    fingerprint = compute_email_fingerprint(
        pipeline_id=pipeline.id,
        pipeline_version_hash=pipeline_version_hash,
        sender_email=sender_clean,
        sender_domain=sender_domain,
        subject=subject_clean,
        normalized_body=combined_body,
        attachment_hashes=att_hashes,
        scope_to_sender=True,
    )

    # Layer 5: Duplicate content fingerprint check (Rule 2 & 5) — exact repeat from same sender for same pipeline
    # Runs even when an open thread exists so re-delivered identical initial emails are NEVER mistaken for Q&A replies!
    dup_ev = (
        db.query(models.EmailFilterEvent)
        .filter(
            models.EmailFilterEvent.fingerprint == fingerprint,
            models.EmailFilterEvent.pipeline_id == pipeline.id,
            models.EmailFilterEvent.decision.in_(
                ["accepted_no_ai", "sent_to_ai", "deferred_budget", "rejected_prefilter"]
            ),
        )
        .order_by(models.EmailFilterEvent.id.desc())
        .first()
    )
    if dup_ev:
        return PreFilterDecision(
            decision="duplicate_ignored",
            local_score=dup_ev.local_score,
            reason=f"Duplicate content fingerprint already processed (original decision: {dup_ev.decision}).",
            signals=[{"signal": "duplicate_content_fingerprint", "weight": 0, "detail": dup_ev.decision}],
            pipeline=pipeline,
            pipeline_version_hash=pipeline_version_hash,
            fingerprint=fingerprint,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            attachment_names=att_names,
            existing_application_id=dup_ev.application_id,
        )

    # Confirmed spam lure check (Rule 2) — only when no valid resume attachment is present
    has_valid_cv = any(a.is_valid_document for a in att_inspections)
    full_text_blob = f"{subject_clean}\n{combined_body}"
    if not has_valid_cv:
        for pat in CONFIRMED_SPAM_PATTERNS:
            m = re.search(pat, full_text_blob, re.IGNORECASE)
            if m:
                return PreFilterDecision(
                    decision="rejected_prefilter",
                    local_score=-95,
                    reason=f"Confirmed spam pattern detected: '{m.group(0)}'",
                    signals=[{"signal": "confirmed_spam_pattern", "weight": -95, "detail": m.group(0)}],
                    pipeline=pipeline,
                    pipeline_version_hash=pipeline_version_hash,
                    fingerprint=fingerprint,
                    sender_domain=sender_domain,
                    sanitized_body=combined_body,
                    attachment_names=att_names,
                )

    # Layer 6: Safe Per-Pipeline Classification Cache lookup (Rule 5)
    # Only reuse cached decisions scoped by pipeline_id + pipeline_version_hash + content fingerprint
    cached = lookup_classification_cache(
        db=db,
        fingerprint=fingerprint,
        pipeline_id=pipeline.id,
        pipeline_version_hash=pipeline_version_hash,
    )
    if cached and not has_existing_thread:
        return PreFilterDecision(
            decision="cached_hit",
            local_score=int(cached.local_score),
            reason=f"Reused pipeline-scoped classification cache (decision: {cached.decision}, hits: {cached.hit_count})",
            signals=[{"signal": "classification_cache_hit", "weight": 0, "detail": cached.decision}],
            pipeline=pipeline,
            pipeline_version_hash=pipeline_version_hash,
            fingerprint=fingerprint,
            sender_domain=sender_domain,
            sanitized_body=combined_body,
            has_valid_cv=has_valid_cv,
            attachment_names=att_names,
            cached_result=cached.result_json or {"decision": cached.decision},
        )

    # Layer 7: Local Deterministic Scoring Engine (Rule 3)
    score = 0

    # Existing open application thread (e.g. candidate replying with CV or Q&A) -> high confidence accept
    if has_existing_thread:
        score += 50
        signals.append({"signal": "existing_open_thread", "weight": 50})
    elif exact_rec_match and match_mode in {"exact_intake", "explicit"}:
        score += 15
        signals.append({"signal": "exact_pipeline_recipient", "weight": 15})
    elif exact_rec_match:
        score += 8
        signals.append({"signal": "connected_mailbox_recipient", "weight": 8})

    # Positive Signal: Valid CV/document attachment & resume structure
    if has_valid_cv:
        score += 22
        signals.append({"signal": "valid_document_attachment", "weight": 22})
        if any(a.is_resume_filename for a in att_inspections if a.is_valid_document):
            score += 8
            signals.append({"signal": "resume_like_filename", "weight": 8})
        if any(a.has_resume_structure for a in att_inspections if a.is_valid_document):
            score += 15
            signals.append({"signal": "resume_extracted_structure", "weight": 15})

    # Positive Signal: Relevant subject (pipeline name, trigger keywords, or application terms)
    subject_lower = subject_clean.lower()
    pipeline_keywords = [str(k).lower() for k in (pipeline.trigger_keywords or []) if k]
    subj_kw_hits = [kw for kw in pipeline_keywords if kw in subject_lower]
    subj_app_hits = [t for t in APPLICATION_SUBJECT_TERMS if re.search(r"(?<!\w)" + re.escape(t) + r"(?!\w)", subject_lower)]
    if subj_kw_hits or subj_app_hits:
        pts = 15 if (subj_kw_hits and subj_app_hits) else 12
        score += pts
        signals.append(
            {
                "signal": "relevant_subject",
                "weight": pts,
                "detail": ", ".join((subj_kw_hits + subj_app_hits)[:4]),
            }
        )

    # Positive Signal: Application / inquiry language in body
    body_app_hits = [pat for pat in APPLICATION_BODY_PHRASES if re.search(pat, combined_body, re.IGNORECASE)]
    if body_app_hits:
        pts = 14 if len(body_app_hits) >= 2 else 10
        score += pts
        signals.append({"signal": "application_language_body", "weight": pts, "detail": f"{len(body_app_hits)} matches"})

    # Positive Signal: Pipeline criteria / must-have keyword matches across body + attachment preview
    all_doc_text = combined_body + "\n" + "\n".join(a.extracted_preview for a in att_inspections)
    must_haves = (pipeline.block2_criteria or {}).get("must_haves") or []
    criteria_hits = 0
    for mh in must_haves:
        terms = [t.strip() for t in re.split(r"\bor\b|,|/|&", str(mh), flags=re.IGNORECASE) if len(t.strip()) >= 2]
        if any(re.search(r"(?<!\w)" + re.escape(t) + r"(?!\w)", all_doc_text, re.IGNORECASE) for t in terms):
            criteria_hits += 1
    if criteria_hits >= 2:
        score += 12
        signals.append({"signal": "pipeline_criteria_match", "weight": 12, "detail": f"{criteria_hits} criteria matched"})
    elif criteria_hits == 1:
        score += 5
        signals.append({"signal": "pipeline_criteria_partial", "weight": 5})

    # Negative Signal: Newsletter / Unsubscribe / Opt-out language
    unsub_hits = [pat for pat in NEWSLETTER_OR_PROMO_PHRASES if re.search(pat, combined_body, re.IGNORECASE)]
    if unsub_hits:
        score -= 28
        signals.append({"signal": "unsubscribe_or_newsletter_footer", "weight": -28, "detail": f"{len(unsub_hits)} matches"})

    # Negative Signal: Promotional / Marketing language
    promo_hits = [pat for pat in PROMO_SALES_PHRASES if re.search(pat, full_text_blob, re.IGNORECASE)]
    if promo_hits:
        penalty = -30 if len(promo_hits) >= 2 else -20
        score += penalty
        signals.append({"signal": "promotional_language", "weight": penalty, "detail": f"{len(promo_hits)} matches"})

    # Negative Signal: Automated notification patterns in subject/body
    notif_hits = [pat for pat in UNRELATED_NOTIFICATION_PHRASES if re.search(pat, full_text_blob, re.IGNORECASE)]
    if notif_hits:
        penalty = -30 if len(notif_hits) >= 2 else -22
        score += penalty
        signals.append({"signal": "unrelated_notification_pattern", "weight": penalty, "detail": f"{len(notif_hits)} matches"})

    # Negative Signal: Excessive marketing links (excluding github/linkedin portfolios)
    urls = re.findall(r"https?://[^\s<>\"')]+", combined_body, re.IGNORECASE)
    non_portfolio_urls = [u for u in urls if not re.search(r"github\.com|linkedin\.com", u, re.IGNORECASE)]
    if len(non_portfolio_urls) >= 5 and not has_valid_cv:
        score -= 15
        signals.append({"signal": "excessive_promotional_links", "weight": -15, "detail": f"{len(non_portfolio_urls)} URLs"})

    # Decision band evaluation using configurable documented thresholds
    reject_threshold = int(settings.FILTER_REJECT_THRESHOLD)
    accept_threshold = int(settings.FILTER_AUTO_ACCEPT_THRESHOLD)

    if score <= reject_threshold:
        decision = "rejected_prefilter"
        reason = f"Local deterministic score {score} <= reject threshold ({reject_threshold}); rejected with 0 AI calls."
    elif score >= accept_threshold:
        decision = "accepted_no_ai"
        reason = f"High-confidence relevant email (score {score} >= {accept_threshold}); proceeding with deterministic validation (0 AI calls)."
    else:
        decision = "uncertain"
        reason = f"Uncertain local score ({score} between {reject_threshold} and {accept_threshold}); eligible for centralized AI Gateway."

    return PreFilterDecision(
        decision=decision,
        local_score=score,
        reason=reason,
        signals=signals,
        pipeline=pipeline,
        pipeline_version_hash=pipeline_version_hash,
        fingerprint=fingerprint,
        sender_domain=sender_domain,
        sanitized_body=combined_body,
        has_valid_cv=has_valid_cv,
        attachment_names=att_names,
        is_existing_thread=has_existing_thread,
    )
