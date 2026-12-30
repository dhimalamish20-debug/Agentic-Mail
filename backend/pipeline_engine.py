"""
State-Driven Agentic Mail Pipeline Engine (Blueprint Pages 3, 4, 5, 6, 7).
The AI only reads, scores, and drafts — THIS backend module controls every stage
transition, safety guard, and email send action.

STATE FLOW:
  RECEIVED ──► WAITING_FOR_CV (if missing, max 1 reminder)
           ──► BLOCK1_PARSED
           ──► BLOCK2_PASSED (or BLOCK2_BORDERLINE / BLOCK2_REJECTED)
           ──► BLOCK3_QA_SENT ──► BLOCK3_QA_PASSED (or BLOCK3_REJECTED)
           ──► AWAITING_HUMAN_APPROVAL
           ──► APPROVED_AND_SENT (or HUMAN_REJECTED)
"""

from __future__ import annotations

import base64
import hashlib
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy.orm import Session

import ai_service
import email_filter
import mailer_service
import models
import qa_bank
from config import settings
from models import ApplicationState
from resume_parser import extract_document, extract_document_bytes, validate_uploaded_document


ALLOWED_DOC_EXTENSIONS = {".pdf", ".docx", ".txt"}


# ==========================================
# STAGE 0: FREE PRE-FILTER & ROUTING
# ==========================================

AUTO_SENDER_PATTERNS = [
    r"^no[-_.]?reply@",
    r"^noreply@",
    r"^do[-_.]?not[-_.]?reply@",
    r"^mailer[-_.]?daemon@",
    r"^postmaster@",
    r"^notifications?@",
    r"^newsletter@",
    r"^remind(er)?@",
    r"^marketing@",
    r"^promo(tions)?@",
    r"^offers?@",
    r"^bounce",
    r"@.*(alibaba|aliexpress|temu|mailchimp|sendgrid\.net)",
]

AUTO_SUBJECT_PATTERNS = [
    r"^automatic reply:",
    r"^auto:",
    r"^out of office",
    r"^ooo:",
    r"^undeliverable:",
    r"^delivery status notification",
    r"^mail delivery failed",
]


def check_stage0_prefilter(
    sender_email: str,
    subject: str,
    headers: dict[str, Any] | None = None,
) -> tuple[bool, str | None]:
    """
    Setback #2 & #8: Fast, zero-cost rule checks BEFORE calling any AI model.
    Returns (should_ignore, reason).
    """
    hdrs = {str(k).lower(): str(v).lower() for k, v in (headers or {}).items()}
    sender_l = (sender_email or "").strip().lower()
    subject_l = (subject or "").strip().lower()

    auto_sub = hdrs.get("auto-submitted", "")
    if auto_sub and auto_sub != "no":
        return True, f"Ignored automated message (Auto-Submitted: {auto_sub})"

    for auto_hdr in ("x-auto-reply", "x-autorespond", "x-autoreply", "x-auto-response-suppress"):
        if hdrs.get(auto_hdr):
            return True, f"Ignored auto-reply header ({auto_hdr})"

    precedence = hdrs.get("precedence", "")
    if precedence in {"bulk", "junk", "list", "auto_reply"}:
        return True, f"Ignored bulk/list email (Precedence: {precedence})"

    if "list-unsubscribe" in hdrs:
        return True, "Ignored newsletter/marketing blast (List-Unsubscribe header present)"

    for pat in AUTO_SENDER_PATTERNS:
        if re.search(pat, sender_l):
            return True, f"Ignored automated sender ({sender_email})"

    for pat in AUTO_SUBJECT_PATTERNS:
        if re.search(pat, subject_l):
            return True, f"Ignored Out-of-Office / bounce subject ({subject})"

    return False, None


def route_to_pipeline(
    db: Session,
    recipient_email: str,
    subject: str,
    body: str,
    explicit_pipeline_id: int | None = None,
) -> models.Pipeline | None:
    if explicit_pipeline_id:
        p = db.query(models.Pipeline).filter(models.Pipeline.id == explicit_pipeline_id).first()
        if p:
            return p

    active_pipelines = (
        db.query(models.Pipeline)
        .filter(models.Pipeline.is_active == True)  # noqa: E712
        .order_by(models.Pipeline.created_at.asc())
        .all()
    )
    if not active_pipelines:
        return None

    # 1. Exact intake email match (ignoring +token tag)
    rec_clean = (recipient_email or "").strip().lower()
    rec_local, _, rec_domain = rec_clean.partition("@")
    rec_base = f"{rec_local.split('+')[0]}@{rec_domain}" if rec_domain else rec_clean

    for p in active_pipelines:
        if (p.intake_email or "").strip().lower() == rec_base:
            return p

    # 2. Keyword scoring across subject + body
    haystack = f"{subject or ''} {body or ''}".lower()
    best_pipeline = None
    best_hits = 0
    for p in active_pipelines:
        hits = sum(1 for kw in (p.trigger_keywords or []) if kw and kw.lower() in haystack)
        if hits > best_hits:
            best_hits = hits
            best_pipeline = p

    return best_pipeline or active_pipelines[0]


def find_existing_application(
    db: Session,
    pipeline_id: int,
    sender_email: str,
    recipient_email: str,
    in_reply_to: str | None,
    references: str | None,
) -> models.Application | None:
    """
    Setback #6: Match replies robustly via:
    1) Unique Reply-To tracking tag (+app_<token>@)
    2) In-Reply-To / References RFC Message-ID
    3) Sender email + pipeline_id (for open threads)
    """
    # 1. Reply-To +token tag
    token_match = re.search(r"\+(app_[a-zA-Z0-9_-]+)@", recipient_email or "")
    if token_match:
        app = (
            db.query(models.Application)
            .filter(models.Application.reply_to_token == token_match.group(1))
            .first()
        )
        if app:
            return app

    # 2. In-Reply-To / References Message-ID match
    ref_ids = []
    if in_reply_to:
        ref_ids.append(in_reply_to.strip())
    if references:
        ref_ids.extend(re.findall(r"<[^>]+>", references))
    if ref_ids:
        msg = (
            db.query(models.Message)
            .filter(models.Message.rfc_message_id.in_(ref_ids))
            .first()
        )
        if msg:
            return db.query(models.Application).filter(models.Application.id == msg.application_id).first()

    # 3. Sender email + pipeline_id for active/open threads
    # Resolve target pipeline by recipient_email when pipeline_id is not explicitly provided
    # so an email to sales@company.com NEVER collides with an open thread on careers@company.com!
    resolved_pid = pipeline_id
    if not resolved_pid and recipient_email:
        rec_clean = recipient_email.strip().lower()
        rec_local, _, rec_domain = rec_clean.partition("@")
        rec_base = f"{rec_local.split('+')[0]}@{rec_domain}" if rec_domain else rec_clean
        matched_pipe = (
            db.query(models.Pipeline)
            .filter(models.Pipeline.is_active == True)  # noqa: E712
            .all()
        )
        for p in matched_pipe:
            if (p.intake_email or "").strip().lower() == rec_base:
                resolved_pid = p.id
                break

    if not resolved_pid:
        return None

    open_states = {
        ApplicationState.RECEIVED,
        ApplicationState.WAITING_FOR_CV,
        ApplicationState.WAITING_FOR_AI_BUDGET,
        ApplicationState.BLOCK1_PARSED,
        ApplicationState.BLOCK2_PASSED,
        ApplicationState.BLOCK3_QA_SENT,
    }
    return (
        db.query(models.Application)
        .filter(
            models.Application.pipeline_id == resolved_pid,
            models.Application.sender_email == sender_email.strip().lower(),
            models.Application.current_state.in_(open_states),
        )
        .order_by(models.Application.created_at.desc())
        .first()
    )


def _save_attachments(
    db: Session,
    attachments: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], str | None, str | None, int | None]:
    """
    Validates & persists uploaded attachments into PostgreSQL (StoredDocument) so resumes
    survive ephemeral cloud restarts (e.g. Render), plus writes a best-effort local cache copy.
    """
    saved_meta: list[dict[str, Any]] = []
    primary_path: str | None = None
    primary_filename: str | None = None
    primary_doc_id: int | None = None

    for att in attachments or []:
        filename = Path(att.get("filename") or "document.pdf").name
        ext = Path(filename).suffix.lower()
        content_bytes: bytes | None = None

        if att.get("saved_path") and Path(att["saved_path"]).exists():
            saved_path = str(att["saved_path"])
            content_bytes = Path(saved_path).read_bytes()
        elif att.get("content_base64"):
            try:
                content_bytes = base64.b64decode(att["content_base64"])
            except Exception:
                continue
        elif att.get("content_text") is not None:
            content_bytes = str(att["content_text"]).encode("utf-8")
            if ext not in ALLOWED_DOC_EXTENSIONS:
                ext = ".txt"
                filename = f"{Path(filename).stem}.txt"

        if not content_bytes:
            continue

        valid, _reason = validate_uploaded_document(filename, content_bytes)
        if not valid:
            continue

        # 1. Persist binary in PostgreSQL so files survive Render container restarts/redeploys
        content_type = att.get("content_type") or (
            "application/pdf"
            if ext == ".pdf"
            else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            if ext == ".docx"
            else "text/plain"
        )
        stored_doc = models.StoredDocument(
            filename=filename,
            content_type=content_type,
            size_bytes=len(content_bytes),
            sha256=hashlib.sha256(content_bytes).hexdigest(),
            data=content_bytes,
        )
        db.add(stored_doc)
        db.flush()

        # 2. Best-effort local disk cache (optional — never fails if cloud filesystem is read-only)
        local_path_str: str | None = None
        unique_name = f"{uuid4().hex}{ext}"
        try:
            file_path = settings.UPLOAD_DIR / unique_name
            file_path.write_bytes(content_bytes)
            local_path_str = str(file_path)
        except OSError:
            local_path_str = None

        saved_meta.append(
            {
                "filename": filename,
                "document_id": stored_doc.id,
                "stored_filename": unique_name,
                "content_type": content_type,
                "size_bytes": len(content_bytes),
            }
        )
        if primary_doc_id is None:
            primary_doc_id = stored_doc.id
            primary_path = local_path_str
            primary_filename = filename

    return saved_meta, primary_path, primary_filename, primary_doc_id


# ==========================================
# BLOCK 3 INVITE SENDER
# ==========================================

def send_block3_qa_invite(
    db: Session,
    pipeline: models.Pipeline,
    application: models.Application,
) -> models.Message:
    # Assign a unique randomized tricky Q&A form variant (out of 7 field-specific forms)
    # using anti-collision shuffle-bag selection so consecutive applicants never get identical questions.
    variant_id, variant_label, questions = qa_bank.select_qa_form_for_application(
        db=db,
        pipeline=pipeline,
        application=application,
    )

    screening = (
        db.query(models.Screening)
        .filter(models.Screening.application_id == application.id)
        .first()
    )
    if not screening:
        screening = models.Screening(application_id=application.id)
        db.add(screening)
        db.flush()

    screening.qa_variant_id = variant_id
    screening.qa_variant_label = variant_label
    screening.assigned_questions = questions
    db.flush()

    qa_url = f"{settings.FRONTEND_URL}/qa/{application.qa_form_token}"
    q_lines = "\n\n".join(f"{idx + 1}. {q['question']}" for idx, q in enumerate(questions))

    subject = f"Re: {application.subject or pipeline.name} — Domain Screening Questions"
    body = (
        f"Hi {application.sender_name or 'there'},\n\n"
        f"Thanks for reaching out regarding {pipeline.name}! Your profile cleared our initial review. "
        f"To complete your screening, please answer your assigned {len(questions)} scenario questions "
        f"({variant_label}):\n\n"
        f"{q_lines}\n\n"
        f"Fastest option (structured form linked directly to your thread):\n"
        f"{qa_url}\n\n"
        f"Or reply directly to this email with your numbered answers. Please be specific and concrete — "
        f"generic or vague answers will not pass technical/domain review.\n\n"
        f"Best regards,\n"
        f"{pipeline.name} Screening Team"
    )

    msg = mailer_service.send_application_email(
        db=db,
        pipeline=pipeline,
        application=application,
        message_type="qa_invite",
        subject=subject,
        body=body,
        is_automated_ai=True,
    )
    application.current_state = ApplicationState.BLOCK3_QA_SENT
    return msg


# ==========================================
# BLOCK 1 -> BLOCK 2 -> BLOCK 3 ORCHESTRATOR
# ==========================================

def _run_blocks_1_and_2(
    db: Session,
    pipeline: models.Pipeline,
    application: models.Application,
    email_body: str,
    allow_ai: bool = True,
) -> dict[str, Any]:
    screening = (
        db.query(models.Screening)
        .filter(models.Screening.application_id == application.id)
        .first()
    )
    if not screening:
        screening = models.Screening(application_id=application.id)
        db.add(screening)
        db.flush()

    # Check Block 1 document availability
    extracted_text = ""
    extraction_method = "email_only"
    extraction_warning: str | None = None

    has_portfolio_link = bool(
        pipeline.allow_portfolio_link
        and re.search(r"https?://[^\s]+|github\.com/|linkedin\.com/in/", email_body or "", re.IGNORECASE)
    )

    if application.document_id and application.document:
        doc_res = extract_document_bytes(
            application.document.data,
            application.document.filename,
            db=db,
            allow_ocr=allow_ai,
        )
    elif application.resume_path and Path(application.resume_path).exists():
        doc_res = extract_document(application.resume_path)
    else:
        doc_res = None

    if doc_res is not None:
        if not doc_res.is_readable:
            extraction_warning = doc_res.warning
            if application.reminder_count == 0:
                application.reminder_count += 1
                application.current_state = ApplicationState.WAITING_FOR_CV
                mailer_service.send_application_email(
                    db=db,
                    pipeline=pipeline,
                    application=application,
                    message_type="cv_reminder",
                    subject=f"Re: {application.subject or pipeline.name} — Could you resend a readable PDF?",
                    body=(
                        f"Hi {application.sender_name or 'there'},\n\n"
                        f"Thanks for reaching out about {pipeline.name}! We received your attachment, "
                        f"but it looks like it may be password-protected, corrupted, or an unreadable scan ({extraction_warning}).\n\n"
                        f"Please reply to this email with a standard PDF or DOCX copy of your {pipeline.required_doc_type} and we'll continue right away!"
                    ),
                    is_automated_ai=True,
                )
                return {"stage": "BLOCK1", "outcome": "WAITING_FOR_CV", "reason": extraction_warning}
            else:
                extracted_text = doc_res.text or email_body
                extraction_method = doc_res.method
        else:
            extracted_text = doc_res.text
            extraction_method = doc_res.method
    elif pipeline.require_document and not has_portfolio_link:
        # Value Add #4: Smart Missing-Document Recovery (max 1 polite reminder)
        if application.reminder_count == 0:
            application.reminder_count += 1
            application.current_state = ApplicationState.WAITING_FOR_CV
            mailer_service.send_application_email(
                db=db,
                pipeline=pipeline,
                application=application,
                message_type="cv_reminder",
                subject=f"Re: {application.subject or pipeline.name} — Quick reminder to attach your {pipeline.required_doc_type}",
                body=(
                    f"Hi {application.sender_name or 'there'},\n\n"
                    f"Thanks for reaching out about {pipeline.name}! It looks like your {pipeline.required_doc_type} wasn't attached "
                    f"— please reply to this email with it attached (PDF or DOCX) and we'll continue right away."
                ),
                is_automated_ai=True,
            )
            return {"stage": "BLOCK1", "outcome": "WAITING_FOR_CV", "reason": "Missing required document; sent 1 polite auto-reminder."}
        else:
            application.current_state = ApplicationState.BLOCK2_REJECTED
            application.retention_expires_at = datetime.now(timezone.utc) + timedelta(days=pipeline.data_retention_days)
            return {"stage": "BLOCK1", "outcome": "BLOCK2_REJECTED", "reason": "Document still missing after reminder."}
    else:
        extracted_text = email_body
        extraction_method = "portfolio_link" if has_portfolio_link else "email_only"

    # Prompt injection check across CV + email body (Setback #4)
    inj_flag, inj_hits = ai_service.detect_prompt_injection(f"{extracted_text}\n{email_body}")
    if inj_flag:
        application.prompt_injection_flagged = True
        application.prompt_injection_notes = f"Suspicious instruction-like text detected: {', '.join(inj_hits[:3])}"

    # Block 1 Structured Profile Extraction (Tier 1 fast model or deterministic when allow_ai=False)
    profile, tier1_model = ai_service.extract_structured_profile(
        document_text=extracted_text,
        email_body=email_body,
        sender_name=application.sender_name,
        sender_email=application.sender_email,
        db=db,
        allow_ai=allow_ai,
    )
    if profile.get("full_name") and not application.sender_name:
        application.sender_name = profile["full_name"]

    application.block1_passed = True
    application.current_state = ApplicationState.BLOCK1_PARSED

    screening.block1_extraction_method = extraction_method
    screening.block1_raw_text = extracted_text[:30000]
    screening.block1_profile = profile

    # Block 2 Criteria Scoring (Tier 1 fast model or deterministic when allow_ai=False)
    block2_res, tier2_b2_model = ai_service.score_block2_criteria(
        profile=profile,
        document_text=extracted_text,
        email_body=email_body,
        criteria=pipeline.block2_criteria or {},
        db=db,
        allow_ai=allow_ai,
    )
    screening.block2_score = block2_res["score"]
    screening.block2_status = block2_res["status"]
    screening.block2_details = block2_res
    screening.evidence_highlights = ai_service.build_evidence_highlights(profile, block2_res, None)
    screening.model_tiers_used = {
        **(screening.model_tiers_used or {}),
        "block1": tier1_model,
        "block2": tier2_b2_model,
    }
    application.overall_score = block2_res["score"]

    if block2_res["status"] == "PASS":
        application.block2_passed = True
        application.current_state = ApplicationState.BLOCK2_PASSED

        # Automatically trigger Block 3 Q&A if questions or field form bank exist; otherwise go straight to Human Approval
        has_qa_forms = bool(pipeline.block3_questions or qa_bank.get_question_sets_for_pipeline(pipeline))
        if has_qa_forms:
            send_block3_qa_invite(db, pipeline, application)
            return {"stage": "BLOCK3", "outcome": ApplicationState.BLOCK3_QA_SENT, "score": block2_res["score"]}
        else:
            application.block3_passed = True
            _prepare_human_approval(db, pipeline, application, screening)
            return {"stage": "HUMAN_GATE", "outcome": ApplicationState.AWAITING_HUMAN_APPROVAL, "score": block2_res["score"]}

    if block2_res["status"] == "BORDERLINE":
        application.current_state = ApplicationState.BLOCK2_BORDERLINE
        return {"stage": "BLOCK2", "outcome": ApplicationState.BLOCK2_BORDERLINE, "score": block2_res["score"]}

    # FAIL
    application.current_state = ApplicationState.BLOCK2_REJECTED
    application.retention_expires_at = datetime.now(timezone.utc) + timedelta(days=pipeline.data_retention_days)
    if pipeline.auto_reject_fails and pipeline.rejection_email_template:
        rej_body = pipeline.rejection_email_template.format(
            sender_name=application.sender_name or "there",
            pipeline_name=pipeline.name,
        )
        mailer_service.send_application_email(
            db=db,
            pipeline=pipeline,
            application=application,
            message_type="rejection_final",
            subject=f"Update on your application — {pipeline.name}",
            body=rej_body,
            is_automated_ai=True,
        )
    return {"stage": "BLOCK2", "outcome": ApplicationState.BLOCK2_REJECTED, "score": block2_res["score"]}


def _prepare_human_approval(
    db: Session,
    pipeline: models.Pipeline,
    application: models.Application,
    screening: models.Screening,
) -> None:
    highlights = ai_service.build_evidence_highlights(
        screening.block1_profile or {},
        screening.block2_details or {},
        screening.block3_evaluation or None,
    )
    screening.evidence_highlights = highlights

    b2 = screening.block2_score or 0
    b3 = screening.block3_score
    application.overall_score = round((b2 * 0.55) + (b3 * 0.45)) if b3 is not None else b2

    draft_subject, draft_body = ai_service.draft_final_approval_email(
        pipeline_name=pipeline.name,
        sender_name=application.sender_name or "there",
        approval_subject_template=pipeline.approval_email_subject,
        approval_body_template=pipeline.approval_email_template,
        calendar_booking_link=pipeline.calendar_booking_link,
        evidence_highlights=highlights,
    )
    application.pre_drafted_subject = draft_subject
    application.pre_drafted_reply = draft_body
    application.current_state = ApplicationState.AWAITING_HUMAN_APPROVAL

    # Value Add #2: Fire Slack card notification if configured
    mailer_service.notify_approval_ready_slack(pipeline, application, highlights)


# ==========================================
# MAIN INBOUND EMAIL ENTRYPOINT (STAGE 0 -> BLOCKS)
# ==========================================

def process_inbound_email(
    db: Session,
    sender_email: str,
    recipient_email: str,
    subject: str,
    body: str,
    sender_name: str | None = None,
    message_id: str | None = None,
    in_reply_to: str | None = None,
    references: str | None = None,
    headers: dict[str, Any] | None = None,
    attachments: list[dict[str, Any]] | None = None,
    explicit_pipeline_id: int | None = None,
    html_body: str | None = None,
    enforce_rate_limits: bool = True,
) -> dict[str, Any]:
    # Rule 6: Bounded worker concurrency / backpressure guard
    acquired = email_filter.flood_guard.acquire_worker_slot(timeout_seconds=0.5)
    if not acquired:
        sender_domain = email_filter.extract_domain(sender_email)
        fp = email_filter.compute_email_fingerprint(
            explicit_pipeline_id, "backpressure", sender_email, sender_domain, subject or "", body or "", []
        )
        email_filter.record_filter_event(
            db,
            pipeline_id=explicit_pipeline_id,
            application_id=None,
            rfc_message_id=message_id,
            fingerprint=fp,
            sender_email=sender_email,
            sender_domain=sender_domain,
            recipient_email=recipient_email,
            subject=subject or "",
            decision="rate_limited",
            local_score=-100,
            ai_called=False,
            ai_avoided=True,
            cache_hit=False,
            reason="Ingest worker concurrency limit reached (backpressure).",
            signals=[{"signal": "worker_backpressure", "weight": -100}],
        )
        db.commit()
        return {
            "status": "rate_limited",
            "application_id": None,
            "reason": "Ingest worker concurrency limit reached (backpressure).",
            "filter_decision": "rate_limited",
        }

    try:
        # Check if this is a reply to an existing open thread before local scoring
        existing_app = find_existing_application(
            db=db,
            pipeline_id=explicit_pipeline_id or 0,
            sender_email=sender_email,
            recipient_email=recipient_email,
            in_reply_to=in_reply_to,
            references=references,
        )

        # Rules 1, 2, 3, 5, 6: Zero-AI deterministic pre-filtering, dedup, cache & local scoring
        pf = email_filter.evaluate_inbound_email(
            db=db,
            sender_email=sender_email,
            recipient_email=recipient_email,
            subject=subject or "",
            body=body or "",
            html_body=html_body,
            message_id=message_id,
            in_reply_to=in_reply_to,
            references=references,
            headers=headers,
            attachments=attachments,
            explicit_pipeline_id=explicit_pipeline_id,
            existing_application=existing_app,
            enforce_rate_limits=enforce_rate_limits,
        )

        # Immediate zero-AI exits: rate limited, duplicate, or deterministically rejected
        if pf.decision in {"rate_limited", "duplicate_ignored", "rejected_prefilter"}:
            email_filter.record_filter_event(
                db,
                pipeline_id=pf.pipeline.id if pf.pipeline else explicit_pipeline_id,
                application_id=pf.existing_application_id,
                rfc_message_id=message_id,
                fingerprint=pf.fingerprint,
                sender_email=sender_email,
                sender_domain=pf.sender_domain,
                recipient_email=recipient_email,
                subject=subject or "",
                decision=pf.decision,
                local_score=pf.local_score,
                ai_called=False,
                ai_avoided=True,
                cache_hit=False,
                reason=pf.reason,
                signals=pf.signals,
            )
            db.commit()
            status_map = {
                "rate_limited": "rate_limited",
                "duplicate_ignored": "duplicate_ignored",
                "rejected_prefilter": "ignored_prefilter",
            }
            return {
                "status": status_map[pf.decision],
                "application_id": pf.existing_application_id,
                "pipeline_id": pf.pipeline.id if pf.pipeline else None,
                "reason": pf.reason,
                "filter_decision": pf.decision,
                "local_score": pf.local_score,
                "ai_called": False,
            }

        pipeline = pf.pipeline
        if not pipeline:
            raise ValueError("No active pipeline exists to route this email. Create a pipeline first.")

        sanitized_body = pf.sanitized_body or body or ""
        filter_event_decision = pf.decision
        filter_ai_called = False
        filter_ai_avoided = True
        filter_cache_hit = False
        filter_reason = pf.reason
        allow_ai_blocks = False

        # Rule 5: Cached decision handling
        if pf.decision == "cached_hit":
            filter_cache_hit = True
            cached_relevant = bool((pf.cached_result or {}).get("relevant", True))
            if not cached_relevant:
                email_filter.record_filter_event(
                    db,
                    pipeline_id=pipeline.id,
                    application_id=None,
                    rfc_message_id=message_id,
                    fingerprint=pf.fingerprint,
                    sender_email=sender_email,
                    sender_domain=pf.sender_domain,
                    recipient_email=recipient_email,
                    subject=subject or "",
                    decision="cached_hit",
                    local_score=pf.local_score,
                    ai_called=False,
                    ai_avoided=True,
                    cache_hit=True,
                    reason=pf.reason,
                    signals=pf.signals,
                )
                db.commit()
                return {
                    "status": "ignored_prefilter",
                    "application_id": None,
                    "pipeline_id": pipeline.id,
                    "reason": pf.reason,
                    "filter_decision": "cached_hit",
                    "local_score": pf.local_score,
                    "cache_hit": True,
                    "ai_called": False,
                }
            # Relevant cache hit -> proceed with deterministic validation (0 extra AI calls)
            allow_ai_blocks = False

        # Rule 3 & Rule 4: Only UNCERTAIN emails invoke the centralized AI Gateway
        elif pf.decision == "uncertain":
            cls_res, cls_model, budget_exhausted = ai_service.classify_uncertain_email(
                db=db,
                pipeline_name=pipeline.name,
                pipeline_category=pipeline.category,
                trigger_keywords=list(pipeline.trigger_keywords or []),
                sender_email=sender_email,
                subject=subject or "",
                body=sanitized_body,
                attachment_names=pf.attachment_names,
            )

            # Rule 4: If AI budget is exhausted, NEVER lose the email — persist as WAITING_FOR_AI_BUDGET
            if budget_exhausted:
                saved_attachments, primary_doc_path, primary_doc_name, primary_doc_id = _save_attachments(db, attachments or [])
                rfc_id = message_id or mailer_service.generate_rfc_message_id()
                short_id = uuid4().hex[:10]
                application = existing_app or models.Application(
                    pipeline_id=pipeline.id,
                    sender_name=sender_name,
                    sender_email=sender_email.strip().lower(),
                    subject=subject or f"Inquiry for {pipeline.name}",
                    current_state=ApplicationState.WAITING_FOR_AI_BUDGET,
                    thread_id=f"thr_{short_id}",
                    reply_to_token=f"app_{short_id}",
                    qa_form_token=uuid4().hex[:16],
                    resume_path=primary_doc_path,
                    resume_filename=primary_doc_name,
                    document_id=primary_doc_id,
                )
                if not existing_app:
                    db.add(application)
                    db.flush()
                else:
                    application.current_state = ApplicationState.WAITING_FOR_AI_BUDGET
                    if primary_doc_id is not None or primary_doc_path:
                        application.resume_path = primary_doc_path
                        application.resume_filename = primary_doc_name
                        application.document_id = primary_doc_id

                inbound_msg = models.Message(
                    application_id=application.id,
                    direction="inbound",
                    message_type="initial",
                    sender=sender_email.strip().lower(),
                    recipient=recipient_email.strip().lower(),
                    subject=subject,
                    raw_body=sanitized_body,
                    rfc_message_id=rfc_id,
                    in_reply_to=in_reply_to,
                    headers_json=headers or {},
                    attachments_json=saved_attachments,
                    delivery_status="received",
                )
                db.add(inbound_msg)
                db.flush()

                email_filter.record_filter_event(
                    db,
                    pipeline_id=pipeline.id,
                    application_id=application.id,
                    rfc_message_id=rfc_id,
                    fingerprint=pf.fingerprint,
                    sender_email=sender_email,
                    sender_domain=pf.sender_domain,
                    recipient_email=recipient_email,
                    subject=subject or "",
                    decision="deferred_budget",
                    local_score=pf.local_score,
                    ai_called=False,
                    ai_avoided=True,
                    cache_hit=False,
                    reason=cls_res.get("reason") or "AI budget exhausted; stored pending for later processing.",
                    signals=pf.signals + [{"signal": "ai_budget_exhausted_deferred", "weight": 0}],
                )
                db.commit()
                db.refresh(application)
                return {
                    "status": "deferred_for_ai_budget",
                    "application_id": application.id,
                    "pipeline_id": pipeline.id,
                    "current_state": ApplicationState.WAITING_FOR_AI_BUDGET,
                    "reason": cls_res.get("reason"),
                    "filter_decision": "deferred_budget",
                    "local_score": pf.local_score,
                    "ai_called": False,
                }

            used_external_ai = not cls_model.startswith("local-")
            filter_event_decision = "sent_to_ai"
            filter_ai_called = used_external_ai
            filter_ai_avoided = not used_external_ai
            filter_reason = f"AI classification ({cls_model}): {cls_res.get('reason', '')}"

            # Cache the classification result scoped to pipeline + version + content fingerprint
            email_filter.store_classification_cache(
                db=db,
                fingerprint=pf.fingerprint,
                pipeline_id=pipeline.id,
                pipeline_version_hash=pf.pipeline_version_hash,
                decision="accepted_ai" if cls_res.get("relevant") else "rejected_ai",
                local_score=pf.local_score,
                result_json={
                    "relevant": bool(cls_res.get("relevant")),
                    "category": cls_res.get("category"),
                    "confidence": cls_res.get("confidence"),
                    "reason": cls_res.get("reason"),
                    "model": cls_model,
                },
            )

            if not cls_res.get("relevant"):
                email_filter.record_filter_event(
                    db,
                    pipeline_id=pipeline.id,
                    application_id=None,
                    rfc_message_id=message_id,
                    fingerprint=pf.fingerprint,
                    sender_email=sender_email,
                    sender_domain=pf.sender_domain,
                    recipient_email=recipient_email,
                    subject=subject or "",
                    decision="sent_to_ai",
                    local_score=pf.local_score,
                    ai_called=filter_ai_called,
                    ai_avoided=filter_ai_avoided,
                    cache_hit=False,
                    reason=filter_reason,
                    signals=pf.signals + [{"signal": "ai_classified_irrelevant", "weight": -50}],
                )
                db.commit()
                return {
                    "status": "ignored_ai_irrelevant",
                    "application_id": None,
                    "pipeline_id": pipeline.id,
                    "reason": filter_reason,
                    "filter_decision": "sent_to_ai",
                    "local_score": pf.local_score,
                    "ai_called": filter_ai_called,
                }
            # Already classified by AI gateway; use deterministic Block 1/2 to prevent redundant LLM burn
            allow_ai_blocks = False

        elif pf.decision == "accepted_no_ai":
            # Rule 3 & 8: High-confidence relevant email proceeds with deterministic validation (0 AI calls)
            allow_ai_blocks = False
            if not pf.is_existing_thread:
                email_filter.store_classification_cache(
                    db=db,
                    fingerprint=pf.fingerprint,
                    pipeline_id=pipeline.id,
                    pipeline_version_hash=pf.pipeline_version_hash,
                    decision="accepted_no_ai",
                    local_score=pf.local_score,
                    result_json={"relevant": True, "reason": pf.reason},
                )

        # Save valid attachments (persisted in PostgreSQL StoredDocument + local cache)
        saved_attachments, primary_doc_path, primary_doc_name, primary_doc_id = _save_attachments(db, attachments or [])

        # Thread Matching — Existing Application vs New Applicant
        application = existing_app or find_existing_application(
            db=db,
            pipeline_id=pipeline.id,
            sender_email=sender_email,
            recipient_email=recipient_email,
            in_reply_to=in_reply_to,
            references=references,
        )

        rfc_id = message_id or mailer_service.generate_rfc_message_id()

        if not application:
            short_id = uuid4().hex[:10]
            application = models.Application(
                pipeline_id=pipeline.id,
                sender_name=sender_name,
                sender_email=sender_email.strip().lower(),
                subject=subject or f"Inquiry for {pipeline.name}",
                current_state=ApplicationState.RECEIVED,
                thread_id=f"thr_{short_id}",
                reply_to_token=f"app_{short_id}",
                qa_form_token=uuid4().hex[:16],
                resume_path=primary_doc_path,
                resume_filename=primary_doc_name,
                document_id=primary_doc_id,
            )
            db.add(application)
            db.flush()
            msg_type = "initial"
        else:
            if primary_doc_id is not None or primary_doc_path:
                application.resume_path = primary_doc_path
                application.resume_filename = primary_doc_name
                application.document_id = primary_doc_id
            msg_type = "qa_reply" if application.current_state == ApplicationState.BLOCK3_QA_SENT else "initial"

        inbound_msg = models.Message(
            application_id=application.id,
            direction="inbound",
            message_type=msg_type,
            sender=sender_email.strip().lower(),
            recipient=recipient_email.strip().lower(),
            subject=subject,
            raw_body=sanitized_body,
            rfc_message_id=rfc_id,
            in_reply_to=in_reply_to,
            headers_json=headers or {},
            attachments_json=saved_attachments,
            delivery_status="received",
        )
        db.add(inbound_msg)
        db.flush()

        # Record real monitoring event in PostgreSQL (Rule 7)
        email_filter.record_filter_event(
            db,
            pipeline_id=pipeline.id,
            application_id=application.id,
            rfc_message_id=rfc_id,
            fingerprint=pf.fingerprint,
            sender_email=sender_email,
            sender_domain=pf.sender_domain,
            recipient_email=recipient_email,
            subject=subject or "",
            decision=filter_event_decision,
            local_score=pf.local_score,
            ai_called=filter_ai_called,
            ai_avoided=filter_ai_avoided,
            cache_hit=filter_cache_hit,
            reason=filter_reason,
            signals=pf.signals,
        )

        # Branch based on current state machine position
        if application.current_state in {ApplicationState.RECEIVED, ApplicationState.WAITING_FOR_CV}:
            result = _run_blocks_1_and_2(db, pipeline, application, sanitized_body, allow_ai=allow_ai_blocks)
        elif application.current_state == ApplicationState.BLOCK3_QA_SENT:
            result = evaluate_and_advance_qa(db, pipeline, application, answers={}, raw_reply_text=sanitized_body)
        else:
            result = {
                "stage": "THREAD_LOGGED",
                "outcome": application.current_state,
                "reason": "Reply attached to existing thread.",
            }

        db.commit()
        db.refresh(application)
        return {
            "status": "processed",
            "application_id": application.id,
            "pipeline_id": pipeline.id,
            "current_state": application.current_state,
            "overall_score": application.overall_score,
            "filter_decision": filter_event_decision,
            "local_score": pf.local_score,
            "ai_called": filter_ai_called,
            "cache_hit": filter_cache_hit,
            "details": result,
        }
    finally:
        email_filter.flood_guard.release_worker_slot()


def process_pending_budget_applications(db: Session, limit: int = 25) -> dict[str, Any]:
    """
    Rule 4: Replays eligible emails that were preserved in `WAITING_FOR_AI_BUDGET`
    once AI budget resets or is increased. Never drops remaining emails if budget exhausts mid-batch.
    """
    pending_apps = (
        db.query(models.Application)
        .filter(models.Application.current_state == ApplicationState.WAITING_FOR_AI_BUDGET)
        .order_by(models.Application.created_at.asc())
        .limit(limit)
        .all()
    )

    processed = 0
    rejected_by_ai = 0
    still_waiting = 0

    for app in pending_apps:
        pipeline = app.pipeline
        if not pipeline:
            still_waiting += 1
            continue

        latest_msg = (
            db.query(models.Message)
            .filter(models.Message.application_id == app.id, models.Message.direction == "inbound")
            .order_by(models.Message.created_at.desc())
            .first()
        )
        body = (latest_msg.raw_body if latest_msg else "") or ""
        att_names = [a.get("filename", "") for a in (latest_msg.attachments_json or [])] if latest_msg else []

        cls_res, cls_model, budget_exhausted = ai_service.classify_uncertain_email(
            db=db,
            pipeline_name=pipeline.name,
            pipeline_category=pipeline.category,
            trigger_keywords=list(pipeline.trigger_keywords or []),
            sender_email=app.sender_email,
            subject=app.subject or "",
            body=body,
            attachment_names=att_names,
        )
        if budget_exhausted:
            still_waiting += 1
            break

        if not cls_res.get("relevant"):
            app.current_state = ApplicationState.BLOCK2_REJECTED
            app.retention_expires_at = datetime.now(timezone.utc) + timedelta(days=pipeline.data_retention_days)
            rejected_by_ai += 1
        else:
            app.current_state = ApplicationState.RECEIVED
            _run_blocks_1_and_2(db, pipeline, app, body, allow_ai=False)
            processed += 1

    db.commit()
    remaining = (
        db.query(models.Application)
        .filter(models.Application.current_state == ApplicationState.WAITING_FOR_AI_BUDGET)
        .count()
    )
    return {
        "processed": processed,
        "rejected_by_ai": rejected_by_ai,
        "still_waiting_for_ai": remaining,
    }


# ==========================================
# BLOCK 3 Q&A EVALUATION (EMAIL OR 60s WEB FORM)
# ==========================================

def evaluate_and_advance_qa(
    db: Session,
    pipeline: models.Pipeline,
    application: models.Application,
    answers: dict[str, str],
    raw_reply_text: str | None = None,
    record_web_message: bool = False,
) -> dict[str, Any]:
    screening = (
        db.query(models.Screening)
        .filter(models.Screening.application_id == application.id)
        .first()
    )
    if not screening:
        screening = models.Screening(application_id=application.id)
        db.add(screening)
        db.flush()

    # Always grade against this applicant's exact assigned randomized form!
    if screening.assigned_questions:
        active_questions = list(screening.assigned_questions)
        variant_id = screening.qa_variant_id or "assigned"
        variant_label = screening.qa_variant_label or "Assigned Form"
    else:
        variant_id, variant_label, active_questions = qa_bank.select_qa_form_for_application(
            db=db,
            pipeline=pipeline,
            application=application,
        )
        screening.qa_variant_id = variant_id
        screening.qa_variant_label = variant_label
        screening.assigned_questions = active_questions
        db.flush()

    if record_web_message:
        formatted = "\n\n".join(
            f"Q ({q['id']}): {q['question']}\nA: {answers.get(q['id'], '')}"
            for q in active_questions
        )
        msg = models.Message(
            application_id=application.id,
            direction="inbound",
            message_type="qa_reply",
            sender=application.sender_email,
            recipient=pipeline.intake_email,
            subject=f"Web Q&A Submission ({variant_label}) — {pipeline.name}",
            raw_body=formatted,
            rfc_message_id=mailer_service.generate_rfc_message_id(),
            headers_json={"X-Source": "web_qa_form", "X-QA-Variant": variant_id},
            attachments_json=[],
            delivery_status="received",
        )
        db.add(msg)
        db.flush()

    # Prompt injection check on Q&A replies too (Setback #4)
    qa_text_blob = f"{raw_reply_text or ''} {' '.join(answers.values())}"
    inj_flag, inj_hits = ai_service.detect_prompt_injection(qa_text_blob)
    if inj_flag:
        application.prompt_injection_flagged = True
        application.prompt_injection_notes = (
            (application.prompt_injection_notes + "; " if application.prompt_injection_notes else "")
            + f"Q&A injection attempt detected: {', '.join(inj_hits[:3])}"
        )

    qa_eval, tier2_model = ai_service.evaluate_block3_qa(
        questions=active_questions,
        answers=answers,
        raw_reply_text=raw_reply_text,
        qa_pass_threshold=pipeline.qa_pass_threshold,
        db=db,
        allow_ai=True,
    )
    qa_eval["qa_variant_id"] = variant_id
    qa_eval["qa_variant_label"] = variant_label

    screening.block3_answers = answers or {"raw_email_reply": raw_reply_text or ""}
    screening.block3_score = qa_eval["overall_qa_score"]
    screening.block3_status = qa_eval["status"]
    screening.block3_evaluation = qa_eval
    screening.model_tiers_used = {
        **(screening.model_tiers_used or {}),
        "block3": tier2_model,
    }

    if qa_eval["status"] == "PASS":
        application.block3_passed = True
        application.current_state = ApplicationState.BLOCK3_QA_PASSED
        _prepare_human_approval(db, pipeline, application, screening)
        return {
            "stage": "HUMAN_GATE",
            "outcome": ApplicationState.AWAITING_HUMAN_APPROVAL,
            "qa_score": qa_eval["overall_qa_score"],
        }

    application.current_state = ApplicationState.BLOCK3_REJECTED
    application.overall_score = round(((screening.block2_score or 0) * 0.55) + (qa_eval["overall_qa_score"] * 0.45))
    application.retention_expires_at = datetime.now(timezone.utc) + timedelta(days=pipeline.data_retention_days)
    return {
        "stage": "BLOCK3",
        "outcome": ApplicationState.BLOCK3_REJECTED,
        "qa_score": qa_eval["overall_qa_score"],
    }


# ==========================================
# FINAL STAGE: HUMAN APPROVAL & AUDIT LOG
# ==========================================

def execute_human_decision(
    db: Session,
    application: models.Application,
    action: str,
    approver_name: str = "Hiring Manager",
    approver_channel: str = "web_dashboard",
    final_subject: str | None = None,
    final_body: str | None = None,
    send_rejection_email: bool = False,
    notes: str | None = None,
) -> models.ApprovalLog:
    pipeline = application.pipeline

    if action in {"approve_and_send", "edit_and_send"}:
        subj = final_subject or application.pre_drafted_subject or f"Next steps — {pipeline.name}"
        body = final_body or application.pre_drafted_reply or f"Hi {application.sender_name or 'there'}, we'd love to move forward!"
        draft_edited = (
            action == "edit_and_send"
            or (final_body is not None and final_body.strip() != (application.pre_drafted_reply or "").strip())
        )

        # Human explicitly clicked Approve & Send -> send live (even if Shadow Mode was on for screening,
        # unless we want shadow mode to still apply? Blueprint: "Human Approves -> AI Auto-Sends Final Mail").
        sent_msg = mailer_service.send_application_email(
            db=db,
            pipeline=pipeline,
            application=application,
            message_type="approval_final",
            subject=subj,
            body=body,
            is_automated_ai=False,
            force_live_send=True,
        )
        application.current_state = ApplicationState.APPROVED_AND_SENT
        application.pre_drafted_subject = subj
        application.pre_drafted_reply = body

        log = models.ApprovalLog(
            application_id=application.id,
            action="edited_and_sent" if draft_edited else "approved_and_sent",
            approver_name=approver_name,
            approver_channel=approver_channel,
            draft_edited=draft_edited,
            final_subject=subj,
            final_body=body,
            delivery_status=sent_msg.delivery_status,
            notes=notes,
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return log

    elif action == "reject":
        delivery_status = "no_email_sent"
        rej_subject = None
        rej_body = None
        if send_rejection_email:
            rej_subject = final_subject or f"Update regarding {pipeline.name}"
            rej_body = final_body or (
                pipeline.rejection_email_template.format(
                    sender_name=application.sender_name or "there",
                    pipeline_name=pipeline.name,
                )
                if pipeline.rejection_email_template
                else f"Hi {application.sender_name or 'there'},\n\nThank you for reaching out regarding {pipeline.name}. We won't be moving forward at this time, and wish you the best."
            )
            sent_msg = mailer_service.send_application_email(
                db=db,
                pipeline=pipeline,
                application=application,
                message_type="rejection_final",
                subject=rej_subject,
                body=rej_body,
                is_automated_ai=False,
                force_live_send=True,
            )
            delivery_status = sent_msg.delivery_status

        application.current_state = ApplicationState.HUMAN_REJECTED
        application.retention_expires_at = datetime.now(timezone.utc) + timedelta(days=pipeline.data_retention_days)

        log = models.ApprovalLog(
            application_id=application.id,
            action="rejected",
            approver_name=approver_name,
            approver_channel=approver_channel,
            draft_edited=False,
            final_subject=rej_subject,
            final_body=rej_body,
            delivery_status=delivery_status,
            notes=notes,
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return log

    raise ValueError(f"Unsupported human action: {action}")


def promote_borderline_application(
    db: Session,
    application: models.Application,
    approver_name: str = "Hiring Manager",
) -> dict[str, Any]:
    """Value Add #6: Human promotes a near-miss from Borderline Tab into Block 3 Q&A."""
    pipeline = application.pipeline
    application.block2_passed = True
    application.current_state = ApplicationState.BLOCK2_PASSED

    if pipeline.block3_questions:
        send_block3_qa_invite(db, pipeline, application)
        next_state = ApplicationState.BLOCK3_QA_SENT
    else:
        application.block3_passed = True
        _prepare_human_approval(db, pipeline, application, application.screening)
        next_state = ApplicationState.AWAITING_HUMAN_APPROVAL

    log = models.ApprovalLog(
        application_id=application.id,
        action="promoted_to_qa",
        approver_name=approver_name,
        approver_channel="web_dashboard",
        draft_edited=False,
        delivery_status="sent" if not pipeline.shadow_mode else "shadow_logged",
        notes="Promoted near-miss candidate from Borderline safety tab.",
    )
    db.add(log)
    db.commit()
    return {"application_id": application.id, "new_state": next_state}


# ==========================================
# SETBACK #7: GDPR AUTO-RETENTION CLEANUP
# ==========================================

def run_gdpr_retention_cleanup(db: Session, force_all_rejected: bool = False) -> dict[str, int]:
    """
    Deletes stored CV files and anonymizes PII for rejected applications past their
    retention window (e.g. 90 days). Preserves aggregate analytics and audit history.
    """
    now = datetime.now(timezone.utc)
    rejected_states = {
        ApplicationState.BLOCK2_REJECTED,
        ApplicationState.BLOCK3_REJECTED,
        ApplicationState.HUMAN_REJECTED,
    }
    query = db.query(models.Application).filter(
        models.Application.current_state.in_(rejected_states),
        models.Application.is_anonymized == False,  # noqa: E712
    )
    if not force_all_rejected:
        query = query.filter(
            models.Application.retention_expires_at != None,  # noqa: E711
            models.Application.retention_expires_at <= now,
        )

    targets = query.all()
    files_deleted = 0
    records_anonymized = 0

    for app in targets:
        deleted_doc = False
        if app.document_id:
            doc = db.query(models.StoredDocument).filter(models.StoredDocument.id == app.document_id).first()
            app.document_id = None
            if doc:
                db.delete(doc)
                deleted_doc = True

        if app.resume_path:
            p = Path(app.resume_path)
            if p.exists():
                try:
                    p.unlink()
                    deleted_doc = True
                except OSError:
                    pass
            app.resume_path = None
            app.resume_filename = None

        if deleted_doc:
            files_deleted += 1

        app.sender_name = f"Anonymized Applicant #{app.id}"
        app.sender_email = f"redacted-{app.id}@anonymized.local"
        app.is_anonymized = True

        if app.screening:
            app.screening.block1_raw_text = "[REDACTED BY GDPR RETENTION POLICY]"
            profile = dict(app.screening.block1_profile or {})
            profile.update({"full_name": "[REDACTED]", "email": "[REDACTED]", "phone": "[REDACTED]"})
            app.screening.block1_profile = profile

        records_anonymized += 1

    db.commit()
    return {"records_anonymized": records_anonymized, "files_deleted": files_deleted}
