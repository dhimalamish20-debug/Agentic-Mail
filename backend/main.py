"""
Agentic Mail — Production-Secured FastAPI Backend
Implements the full 3-Block State-Driven Email Screening & Human Approval Blueprint:
- Invite-Only Team Authentication (PBKDF2-HMAC-SHA256 + HS256 Bearer Tokens + Role Control)
- Protected CV Downloads (Authenticated Bearer or Short-Lived Signed Download Tokens)
- Webhook Secret Guard on /webhooks/inbound/*
- Live Automated IMAP + SMTP Company Mailbox Sync
- Stage 0 -> Block 1 -> Block 2 -> Block 3 -> Human Approval + Audit Log + GDPR Cleanup
"""

from __future__ import annotations

import base64
import hashlib
import html
import json
import logging
import secrets
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

import auth
import imap_worker
import mailer_service
import models
import pipeline_engine
import qa_bank
from ai_gateway import ai_gateway
from candidate_extractor import extract_candidate_details
from config import settings
from criteria_schemas import ScreeningCriteriaCreate, ScreeningCriteriaResponse
from database import SessionLocal, check_database_health, init_database
from models import ApplicationState
from resume_parser import extract_document_bytes, extract_resume_text, validate_uploaded_document
from schemas import (
    AISettingsUpdateRequest,
    AcceptInviteRequest,
    ApplicantCreate,
    ApplicantResponse,
    ApplicationDetailResponse,
    ApplicationSummaryResponse,
    ApprovalLogResponse,
    BlockedRuleCreate,
    CreateInviteRequest,
    FounderSetupRequest,
    HumanDecisionRequest,
    InboundEmailRequest,
    InviteResponse,
    LoginRequest,
    MailboxConfigRequest,
    MessageResponse,
    PipelineCreate,
    PipelineResponse,
    PipelineUpdate,
    QAFormPublicResponse,
    QASubmissionRequest,
    ScreeningResponse,
    UserPublicResponse,
)
from templates import GATE_TEMPLATES


UPLOAD_DIR = settings.UPLOAD_DIR
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
MAX_FILE_SIZE = settings.MAX_FILE_SIZE
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt"}


def experience_to_days(value: int, unit: str) -> int:
    conversion = {"days": 1, "weeks": 7, "months": 30, "years": 365}
    return value * conversion[unit]


# ==========================================
# FASTAPI APPLICATION & LIFESPAN DB INIT
# ==========================================

logger = logging.getLogger("agentic_mail")
APP_STARTED_AT = time.monotonic()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_database()
    settings.load_persisted_db_settings()
    if settings.IMAP_ENABLED:
        imap_worker.imap_worker.start(only_new_from_now=True)
    yield
    imap_worker.imap_worker.stop()


app = FastAPI(
    title="Agentic Mail API",
    description="AI-powered 3-block email screening and human-in-the-loop approval assistant",
    version="2.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Webhook-Secret", "X-Agentic-Secret"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ==========================================
# SERIALIZATION HELPERS
# ==========================================

def _serialize_pipeline(db: Session, p: models.Pipeline) -> PipelineResponse:
    total_apps = db.query(models.Application).filter(models.Application.pipeline_id == p.id).count()
    awaiting = (
        db.query(models.Application)
        .filter(
            models.Application.pipeline_id == p.id,
            models.Application.current_state == ApplicationState.AWAITING_HUMAN_APPROVAL,
        )
        .count()
    )
    return PipelineResponse(
        id=p.id,
        name=p.name,
        category=p.category,
        description=p.description,
        intake_email=p.intake_email,
        trigger_keywords=p.trigger_keywords or [],
        require_document=p.require_document,
        required_doc_type=p.required_doc_type,
        allow_portfolio_link=p.allow_portfolio_link,
        block2_criteria=p.block2_criteria or {},
        block3_questions=p.block3_questions or [],
        qa_pass_threshold=p.qa_pass_threshold,
        approval_email_subject=p.approval_email_subject,
        approval_email_template=p.approval_email_template,
        rejection_email_template=p.rejection_email_template,
        calendar_booking_link=p.calendar_booking_link,
        shadow_mode=p.shadow_mode,
        auto_reject_fails=p.auto_reject_fails,
        data_retention_days=p.data_retention_days,
        slack_webhook_url=p.slack_webhook_url,
        is_active=p.is_active,
        created_at=p.created_at,
        updated_at=p.updated_at,
        application_count=total_apps,
        awaiting_approval_count=awaiting,
    )


def _serialize_application_summary(app_obj: models.Application) -> ApplicationSummaryResponse:
    screening = app_obj.screening
    shadow_count = sum(1 for m in (app_obj.messages or []) if m.direction == "shadow_outbound")
    has_resume = bool(app_obj.document_id or (app_obj.resume_path and Path(app_obj.resume_path).exists()))
    signed_resume_url = (
        f"{settings.BACKEND_URL}/applications/{app_obj.id}/resume?download_token={auth.create_cv_download_token(app_obj.id)}"
        if has_resume
        else None
    )
    return ApplicationSummaryResponse(
        id=app_obj.id,
        pipeline_id=app_obj.pipeline_id,
        pipeline_name=app_obj.pipeline.name if app_obj.pipeline else "Unknown Pipeline",
        pipeline_shadow_mode=bool(app_obj.pipeline.shadow_mode) if app_obj.pipeline else False,
        sender_name=app_obj.sender_name,
        sender_email=app_obj.sender_email,
        subject=app_obj.subject,
        current_state=app_obj.current_state,
        thread_id=app_obj.thread_id,
        reply_to_token=app_obj.reply_to_token,
        qa_form_token=app_obj.qa_form_token,
        overall_score=app_obj.overall_score,
        block1_passed=app_obj.block1_passed,
        block2_passed=app_obj.block2_passed,
        block3_passed=app_obj.block3_passed,
        reminder_count=app_obj.reminder_count,
        ai_outbound_count=app_obj.ai_outbound_count,
        prompt_injection_flagged=app_obj.prompt_injection_flagged,
        prompt_injection_notes=app_obj.prompt_injection_notes,
        resume_filename=app_obj.resume_filename,
        has_resume=has_resume,
        resume_download_url=signed_resume_url,
        pre_drafted_subject=app_obj.pre_drafted_subject,
        pre_drafted_reply=app_obj.pre_drafted_reply,
        evidence_highlights=(screening.evidence_highlights if screening else []) or [],
        block2_score=screening.block2_score if screening else None,
        block3_score=screening.block3_score if screening else None,
        shadow_draft_count=shadow_count,
        is_anonymized=app_obj.is_anonymized,
        created_at=app_obj.created_at,
        updated_at=app_obj.updated_at,
    )


def _serialize_application_detail(app_obj: models.Application) -> ApplicationDetailResponse:
    summary = _serialize_application_summary(app_obj)
    return ApplicationDetailResponse(
        **summary.model_dump(),
        messages=[MessageResponse.model_validate(m) for m in (app_obj.messages or [])],
        screening=ScreeningResponse.model_validate(app_obj.screening) if app_obj.screening else None,
        approval_logs=[ApprovalLogResponse.model_validate(l) for l in (app_obj.approval_logs or [])],
        qa_form_url=f"{settings.FRONTEND_URL}/qa/{app_obj.qa_form_token}",
        calendar_booking_link=app_obj.pipeline.calendar_booking_link if app_obj.pipeline else None,
    )


# ==========================================
# PUBLIC HEALTH CHECK & KEEP-ALIVE (GET + HEAD FOR UPTIMEROBOT)
# ==========================================

@app.api_route("/", methods=["GET", "HEAD"])
def home(request: Request):
    if request.method == "HEAD":
        return Response(status_code=200)
    return {"message": "Agentic Mail API", "status": "running", "version": "2.3.0"}


@app.api_route("/ping", methods=["GET", "HEAD"])
def ping(request: Request):
    """Lightweight liveness endpoint for UptimeRobot keep-alive pings (zero DB overhead)."""
    if request.method == "HEAD":
        return Response(status_code=200)
    return {
        "status": "ok",
        "application": "Agentic Mail",
        "uptime_seconds": round(time.monotonic() - APP_STARTED_AT, 1),
        "imap_running": imap_worker.imap_worker.running,
    }


@app.api_route("/health", methods=["GET", "HEAD"])
def health(request: Request):
    """Full health check (GET + HEAD): verifies live PostgreSQL connectivity for Render & UptimeRobot."""
    db_ok, db_error = check_database_health()
    if not db_ok:
        if request.method == "HEAD":
            return Response(status_code=503)
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "application": "Agentic Mail",
                "database": "unavailable",
                "detail": db_error,
            },
        )
    if request.method == "HEAD":
        return Response(status_code=200)
    return {
        "status": "healthy",
        "application": "Agentic Mail",
        "database": "connected",
        "environment": settings.ENVIRONMENT,
        "uptime_seconds": round(time.monotonic() - APP_STARTED_AT, 1),
        "imap_running": imap_worker.imap_worker.running,
    }


# ==========================================
# INVITE-ONLY TEAM AUTHENTICATION
# ==========================================

@app.get("/auth/status")
def auth_status(db: Session = Depends(get_db)):
    user_count = db.query(models.User).count()
    return {
        "initialized": user_count > 0,
        "invite_only": True,
    }


@app.post("/auth/setup", dependencies=[Depends(auth.check_auth_rate_limit)])
def setup_founder_account(payload: FounderSetupRequest, db: Session = Depends(get_db)):
    """One-time Founder Admin account creation. Permanently locked once 1 user exists."""
    if db.query(models.User).count() > 0:
        raise HTTPException(
            status_code=403,
            detail="Workspace already initialized. New team members must join via an Admin invite link.",
        )

    email_norm = payload.email.strip().lower()
    founder = models.User(
        full_name=payload.full_name.strip(),
        email=email_norm,
        password_hash=auth.hash_password(payload.password),
        role="admin",
        is_active=True,
        last_login_at=datetime.now(timezone.utc),
    )
    db.add(founder)
    db.commit()
    db.refresh(founder)

    token = auth.create_access_token(founder)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": UserPublicResponse.model_validate(founder),
    }


@app.post("/auth/login", dependencies=[Depends(auth.check_auth_rate_limit)])
def login_user(payload: LoginRequest, db: Session = Depends(get_db)):
    email_norm = payload.email.strip().lower()
    user = db.query(models.User).filter(models.User.email == email_norm).first()
    if not user or not auth.verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account has been deactivated by an Admin")

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    token = auth.create_access_token(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": UserPublicResponse.model_validate(user),
    }


@app.get("/auth/me", response_model=UserPublicResponse)
def get_me(current_user: models.User = Depends(auth.require_auth)):
    return UserPublicResponse.model_validate(current_user)


@app.get("/auth/invites/verify/{invite_token}")
def verify_invite_public(invite_token: str, db: Session = Depends(get_db)):
    inv = db.query(models.TeamInvite).filter(models.TeamInvite.token == invite_token).first()
    if not inv or inv.used or inv.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=404, detail="Invite link is invalid, already used, or expired")
    return {"email": inv.email, "role": inv.role, "expires_at": inv.expires_at}


@app.post("/auth/accept-invite", dependencies=[Depends(auth.check_auth_rate_limit)])
def accept_team_invite(payload: AcceptInviteRequest, db: Session = Depends(get_db)):
    inv = db.query(models.TeamInvite).filter(models.TeamInvite.token == payload.token).first()
    if not inv or inv.used or inv.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Invite link is invalid, already used, or expired")

    existing = db.query(models.User).filter(models.User.email == inv.email.lower()).first()
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")

    new_user = models.User(
        full_name=payload.full_name.strip(),
        email=inv.email.lower(),
        password_hash=auth.hash_password(payload.password),
        role=inv.role,
        is_active=True,
        last_login_at=datetime.now(timezone.utc),
    )
    inv.used = True
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    token = auth.create_access_token(new_user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": UserPublicResponse.model_validate(new_user),
    }


@app.post("/auth/invites", response_model=InviteResponse)
def create_team_invite(
    payload: CreateInviteRequest,
    admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    email_norm = payload.email.strip().lower()
    if db.query(models.User).filter(models.User.email == email_norm).first():
        raise HTTPException(status_code=409, detail="This person is already a team member")

    token = secrets.token_urlsafe(24)
    inv = models.TeamInvite(
        email=email_norm,
        role=payload.role,
        token=token,
        invited_by_id=admin.id,
        used=False,
        expires_at=datetime.now(timezone.utc) + timedelta(days=7),
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)
    return InviteResponse(
        id=inv.id,
        email=inv.email,
        role=inv.role,
        token=inv.token,
        invite_url=f"{settings.FRONTEND_URL}/?invite={inv.token}",
        used=inv.used,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
    )


@app.get("/auth/invites", response_model=list[InviteResponse])
def list_team_invites(
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    invites = db.query(models.TeamInvite).order_by(models.TeamInvite.created_at.desc()).limit(50).all()
    return [
        InviteResponse(
            id=inv.id,
            email=inv.email,
            role=inv.role,
            token=inv.token,
            invite_url=f"{settings.FRONTEND_URL}/?invite={inv.token}",
            used=inv.used,
            expires_at=inv.expires_at,
            created_at=inv.created_at,
        )
        for inv in invites
    ]


@app.get("/auth/users", response_model=list[UserPublicResponse])
def list_team_users(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    users = db.query(models.User).order_by(models.User.created_at.asc()).all()
    return [UserPublicResponse.model_validate(u) for u in users]


@app.post("/auth/users/{user_id}/toggle-active", response_model=UserPublicResponse)
def toggle_user_active(
    user_id: int,
    admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own admin account")
    target = db.query(models.User).filter(models.User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    target.is_active = not target.is_active
    db.commit()
    db.refresh(target)
    return UserPublicResponse.model_validate(target)


# ==========================================
# SYSTEM STATUS & ADMIN AI / SECURITY SETTINGS
# ==========================================

@app.get("/system/status")
def system_status(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    return {
        "llm_provider": settings.active_llm_provider(),
        "llm_fast_model": (
            settings.GEMINI_FAST_MODEL
            if settings.active_llm_provider() == "gemini"
            else settings.OPENAI_FAST_MODEL
            if settings.active_llm_provider() == "openai"
            else "deterministic-local-v2"
        ),
        "llm_reasoning_model": (
            settings.GEMINI_REASONING_MODEL
            if settings.active_llm_provider() == "gemini"
            else settings.OPENAI_REASONING_MODEL
            if settings.active_llm_provider() == "openai"
            else "deterministic-local-v2"
        ),
        "email_provider": settings.active_email_provider(),
        "inbound_domain": settings.INBOUND_DOMAIN,
        "max_ai_outbound_per_thread": settings.MAX_AI_OUTBOUND_PER_THREAD,
        "slack_configured": bool(settings.SLACK_WEBHOOK_URL),
        "webhook_secret_enabled": bool(settings.WEBHOOK_SECRET),
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "openai_configured": bool(settings.OPENAI_API_KEY),
        "webhook_endpoints": {
            "generic_json": f"{settings.BACKEND_URL}/webhooks/inbound",
            "postmark": f"{settings.BACKEND_URL}/webhooks/inbound/postmark",
            "resend": f"{settings.BACKEND_URL}/webhooks/inbound/resend",
            "simulator_multipart": f"{settings.BACKEND_URL}/webhooks/simulate",
        },
        "pipeline_count": db.query(models.Pipeline).count(),
        "application_count": db.query(models.Application).count(),
        "mailbox": imap_worker.imap_worker.get_status(),
    }


@app.get("/settings/security")
def get_security_settings(_admin: models.User = Depends(auth.require_admin)):
    return {
        "llm_provider": settings.LLM_PROVIDER,
        "active_llm_provider": settings.active_llm_provider(),
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "openai_configured": bool(settings.OPENAI_API_KEY),
        "brevo_configured": bool(settings.BREVO_API_KEY),
        "resend_configured": bool(settings.RESEND_API_KEY),
        "active_email_provider": settings.active_email_provider(),
        "email_from_address": settings.EMAIL_FROM_ADDRESS,
        "slack_configured": bool(settings.SLACK_WEBHOOK_URL),
        "webhook_secret": settings.WEBHOOK_SECRET,
        "webhook_header_name": "X-Webhook-Secret",
        "ai_daily_request_limit": settings.AI_DAILY_REQUEST_LIMIT,
        "ai_daily_token_limit": settings.AI_DAILY_TOKEN_LIMIT,
        "ai_monthly_budget_cents": settings.AI_MONTHLY_BUDGET_CENTS,
        "filter_reject_threshold": settings.FILTER_REJECT_THRESHOLD,
        "filter_auto_accept_threshold": settings.FILTER_AUTO_ACCEPT_THRESHOLD,
    }


@app.post("/settings/ai")
def update_ai_and_security_settings(
    payload: AISettingsUpdateRequest,
    _admin: models.User = Depends(auth.require_admin),
):
    updates: dict[str, str] = {"LLM_PROVIDER": payload.llm_provider}
    if payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        updates["GEMINI_API_KEY"] = payload.gemini_api_key.strip()
    if payload.openai_api_key is not None and payload.openai_api_key.strip():
        updates["OPENAI_API_KEY"] = payload.openai_api_key.strip()
    if payload.brevo_api_key is not None and payload.brevo_api_key.strip():
        updates["BREVO_API_KEY"] = payload.brevo_api_key.strip()
        updates["EMAIL_PROVIDER"] = "brevo"
    if payload.resend_api_key is not None and payload.resend_api_key.strip():
        updates["RESEND_API_KEY"] = payload.resend_api_key.strip()
        if not payload.brevo_api_key:
            updates["EMAIL_PROVIDER"] = "resend"
    if payload.email_from_address is not None and payload.email_from_address.strip():
        updates["EMAIL_FROM_ADDRESS"] = payload.email_from_address.strip()
    if payload.slack_webhook_url is not None:
        updates["SLACK_WEBHOOK_URL"] = payload.slack_webhook_url.strip()
    if payload.rotate_webhook_secret:
        updates["WEBHOOK_SECRET"] = f"whsec_{secrets.token_urlsafe(24)}"
    if payload.ai_daily_request_limit is not None:
        updates["AI_DAILY_REQUEST_LIMIT"] = str(payload.ai_daily_request_limit)
    if payload.ai_daily_token_limit is not None:
        updates["AI_DAILY_TOKEN_LIMIT"] = str(payload.ai_daily_token_limit)
    if payload.ai_monthly_budget_cents is not None:
        updates["AI_MONTHLY_BUDGET_CENTS"] = str(payload.ai_monthly_budget_cents)
    if payload.filter_reject_threshold is not None:
        updates["FILTER_REJECT_THRESHOLD"] = str(payload.filter_reject_threshold)
    if payload.filter_auto_accept_threshold is not None:
        updates["FILTER_AUTO_ACCEPT_THRESHOLD"] = str(payload.filter_auto_accept_threshold)

    settings.save_env_updates(updates)
    return {
        "message": f"Settings saved! Active AI: {settings.active_llm_provider().upper()} • Active Mail: {settings.active_email_provider().upper()}",
        "active_llm_provider": settings.active_llm_provider(),
        "active_email_provider": settings.active_email_provider(),
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "openai_configured": bool(settings.OPENAI_API_KEY),
        "brevo_configured": bool(settings.BREVO_API_KEY),
        "resend_configured": bool(settings.RESEND_API_KEY),
        "webhook_secret": settings.WEBHOOK_SECRET,
        "ai_daily_request_limit": settings.AI_DAILY_REQUEST_LIMIT,
        "ai_daily_token_limit": settings.AI_DAILY_TOKEN_LIMIT,
        "ai_monthly_budget_cents": settings.AI_MONTHLY_BUDGET_CENTS,
        "filter_reject_threshold": settings.FILTER_REJECT_THRESHOLD,
        "filter_auto_accept_threshold": settings.FILTER_AUTO_ACCEPT_THRESHOLD,
    }


# ==========================================
# LIVE REAL MAILBOX AUTO-SYNC (IMAP + SMTP)
# ==========================================

PROVIDER_HOSTS = {
    "gmail": ("imap.gmail.com", 993, "smtp.gmail.com", 587),
    "outlook": ("outlook.office365.com", 993, "smtp.office365.com", 587),
}


@app.get("/mailbox/status")
def get_mailbox_status(_user: models.User = Depends(auth.require_auth)):
    return imap_worker.imap_worker.get_status()


@app.post("/mailbox/configure")
def configure_live_mailbox(
    payload: MailboxConfigRequest,
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    if payload.provider in PROVIDER_HOSTS:
        imap_host, imap_port, smtp_host, smtp_port = PROVIDER_HOSTS[payload.provider]
    else:
        if not payload.imap_host or not payload.smtp_host:
            raise HTTPException(status_code=400, detail="Custom provider requires imap_host and smtp_host")
        imap_host = payload.imap_host.strip()
        imap_port = payload.imap_port
        smtp_host = payload.smtp_host.strip()
        smtp_port = payload.smtp_port

    email_user = payload.email_user.strip().lower()
    app_password = payload.app_password.strip().replace(" ", "")

    check = imap_worker.test_mailbox_credentials(
        imap_host=imap_host,
        imap_port=imap_port,
        smtp_host=smtp_host,
        smtp_port=smtp_port,
        email_user=email_user,
        app_password=app_password,
        smtp_use_tls=True,
    )
    if not check["imap_ok"]:
        raise HTTPException(
            status_code=400,
            detail=" | ".join(check["errors"]) or "Could not authenticate with IMAP mailbox",
        )

    domain = email_user.split("@")[1] if "@" in email_user else "agenticmail.local"
    imap_worker.imap_worker.stop()
    env_updates: dict[str, str] = {
        "IMAP_ENABLED": "true",
        "IMAP_HOST": imap_host,
        "IMAP_PORT": str(imap_port),
        "IMAP_USER": email_user,
        "IMAP_PASSWORD": app_password,
        "IMAP_POLL_SECONDS": str(payload.poll_seconds),
        "SMTP_HOST": smtp_host,
        "SMTP_PORT": str(smtp_port),
        "SMTP_USER": email_user,
        "SMTP_PASSWORD": app_password,
        "SMTP_USE_TLS": "true",
        "EMAIL_FROM_NAME": payload.from_name.strip() or "Agentic Mail Assistant",
        "INBOUND_DOMAIN": domain,
    }

    if check["smtp_ok"]:
        env_updates["EMAIL_PROVIDER"] = "smtp"
        env_updates["EMAIL_FROM_ADDRESS"] = email_user
    elif settings.BREVO_API_KEY:
        env_updates["EMAIL_PROVIDER"] = "brevo"
        env_updates["EMAIL_FROM_ADDRESS"] = email_user
    elif settings.RESEND_API_KEY:
        env_updates["EMAIL_PROVIDER"] = "resend"
    elif settings.POSTMARK_API_KEY:
        env_updates["EMAIL_PROVIDER"] = "postmark"
    else:
        env_updates["EMAIL_PROVIDER"] = "auto"
        env_updates["EMAIL_FROM_ADDRESS"] = email_user

    settings.save_env_updates(env_updates)

    updated_pipelines = 0
    if payload.update_pipelines_intake_email:
        for p in db.query(models.Pipeline).all():
            if not p.intake_email or p.intake_email.endswith(".local"):
                p.intake_email = email_user
                updated_pipelines += 1
        db.commit()

    imap_worker.imap_worker.start(only_new_from_now=payload.only_new_from_now)
    if check["smtp_ok"]:
        msg = f"Connected to {email_user} (IMAP + SMTP)! Automated inbox sync is now live (checking every {payload.poll_seconds}s)."
    else:
        outbound_note = (
            f"Using {settings.active_email_provider().upper()} HTTPS API for outbound replies."
            if settings.active_email_provider() in {"resend", "postmark"}
            else "Note: Your cloud host (Render Free Tier) blocks outbound SMTP ports 465/587. Add a free Resend API Key in Team & Security (uses HTTPS port 443) to send real outbound replies."
        )
        msg = f"IMAP Inbox connected to {email_user} (receiving emails every {payload.poll_seconds}s)! {outbound_note}"

    return {
        "message": msg,
        "imap_ok": check["imap_ok"],
        "smtp_ok": check["smtp_ok"],
        "updated_pipelines": updated_pipelines,
        "status": imap_worker.imap_worker.get_status(),
    }


@app.post("/mailbox/sync-now")
def sync_mailbox_now(
    include_today_unseen: bool = Query(default=True),
    _user: models.User = Depends(auth.require_auth),
):
    if not (settings.IMAP_HOST and settings.IMAP_USER and settings.IMAP_PASSWORD):
        raise HTTPException(status_code=400, detail="No live mailbox connected yet. Configure it in Connect Email first.")
    res = imap_worker.imap_worker.poll_once(include_today_unseen=include_today_unseen)
    return {**res, "status_snapshot": imap_worker.imap_worker.get_status()}


@app.post("/mailbox/disconnect")
def disconnect_live_mailbox(_admin: models.User = Depends(auth.require_admin)):
    imap_worker.imap_worker.stop()
    settings.save_env_updates({"IMAP_ENABLED": "false"})
    return {"message": "Automated mailbox polling paused.", "status": imap_worker.imap_worker.get_status()}


# ==========================================
# READY-MADE GATE TEMPLATES (PROTECTED)
# ==========================================

@app.get("/templates")
def list_gate_templates(_user: models.User = Depends(auth.require_auth)):
    return GATE_TEMPLATES


@app.post("/templates/{template_id}/instantiate", response_model=PipelineResponse)
def instantiate_template(
    template_id: str,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    tpl = next((t for t in GATE_TEMPLATES if t["template_id"] == template_id), None)
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found")

    data = dict(tpl["payload"])
    if settings.IMAP_USER:
        data["intake_email"] = settings.IMAP_USER
    new_pipeline = models.Pipeline(
        name=data["name"],
        category=data["category"],
        description=data.get("description"),
        intake_email=data["intake_email"],
        trigger_keywords=data.get("trigger_keywords", []),
        require_document=data.get("require_document", True),
        required_doc_type=data.get("required_doc_type", "CV / Resume"),
        allow_portfolio_link=data.get("allow_portfolio_link", True),
        block2_criteria=data.get("block2_criteria", {}),
        block3_questions=data.get("block3_questions", []),
        block3_question_sets=data.get("block3_question_sets", []),
        qa_pass_threshold=data.get("qa_pass_threshold", 70),
        approval_email_subject=data.get("approval_email_subject", "Next steps: {pipeline_name}"),
        approval_email_template=data.get("approval_email_template", ""),
        rejection_email_template=data.get("rejection_email_template", ""),
        calendar_booking_link=data.get("calendar_booking_link"),
        shadow_mode=data.get("shadow_mode", False),
        auto_reject_fails=data.get("auto_reject_fails", False),
        data_retention_days=data.get("data_retention_days", 90),
        is_active=True,
    )
    db.add(new_pipeline)
    db.commit()
    db.refresh(new_pipeline)
    return _serialize_pipeline(db, new_pipeline)


# ==========================================
# PIPELINES CRUD (PROTECTED)
# ==========================================

@app.get("/pipelines", response_model=list[PipelineResponse])
def list_pipelines(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    pipelines = db.query(models.Pipeline).order_by(models.Pipeline.created_at.desc()).all()
    return [_serialize_pipeline(db, p) for p in pipelines]


@app.post("/pipelines", response_model=PipelineResponse)
def create_pipeline(
    payload: PipelineCreate,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    new_pipeline = models.Pipeline(
        name=payload.name,
        category=payload.category,
        description=payload.description,
        intake_email=payload.intake_email.strip().lower(),
        trigger_keywords=payload.trigger_keywords,
        require_document=payload.require_document,
        required_doc_type=payload.required_doc_type,
        allow_portfolio_link=payload.allow_portfolio_link,
        block2_criteria=payload.block2_criteria.model_dump(),
        block3_questions=[q.model_dump() for q in payload.block3_questions],
        block3_question_sets=payload.block3_question_sets,
        qa_pass_threshold=payload.qa_pass_threshold,
        approval_email_subject=payload.approval_email_subject,
        approval_email_template=payload.approval_email_template,
        rejection_email_template=payload.rejection_email_template,
        calendar_booking_link=payload.calendar_booking_link,
        shadow_mode=payload.shadow_mode,
        auto_reject_fails=payload.auto_reject_fails,
        data_retention_days=payload.data_retention_days,
        slack_webhook_url=payload.slack_webhook_url,
        is_active=payload.is_active,
    )
    db.add(new_pipeline)
    db.commit()
    db.refresh(new_pipeline)
    return _serialize_pipeline(db, new_pipeline)


@app.get("/pipelines/{pipeline_id}", response_model=PipelineResponse)
def get_pipeline(
    pipeline_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    p = db.query(models.Pipeline).filter(models.Pipeline.id == pipeline_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Pipeline not found")
    return _serialize_pipeline(db, p)


@app.put("/pipelines/{pipeline_id}", response_model=PipelineResponse)
def update_pipeline(
    pipeline_id: int,
    payload: PipelineUpdate,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    p = db.query(models.Pipeline).filter(models.Pipeline.id == pipeline_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Pipeline not found")

    update_data = payload.model_dump(exclude_unset=True)
    if "block2_criteria" in update_data and update_data["block2_criteria"] is not None:
        update_data["block2_criteria"] = payload.block2_criteria.model_dump()
    if "block3_questions" in update_data and update_data["block3_questions"] is not None:
        update_data["block3_questions"] = [q.model_dump() for q in payload.block3_questions]
    if "intake_email" in update_data and update_data["intake_email"]:
        update_data["intake_email"] = update_data["intake_email"].strip().lower()

    for field, val in update_data.items():
        setattr(p, field, val)

    db.commit()
    db.refresh(p)
    return _serialize_pipeline(db, p)


@app.delete("/pipelines/{pipeline_id}")
def delete_pipeline(
    pipeline_id: int,
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    p = db.query(models.Pipeline).filter(models.Pipeline.id == pipeline_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Pipeline not found")
    db.delete(p)
    db.commit()
    return {"message": "Pipeline deleted", "pipeline_id": pipeline_id}


# ==========================================
# STAGE 0: INBOUND EMAIL WEBHOOKS (SECRET-GUARDED)
# ==========================================

@app.post("/webhooks/inbound", dependencies=[Depends(auth.verify_webhook_secret)])
def inbound_generic_webhook(payload: InboundEmailRequest, db: Session = Depends(get_db)):
    try:
        return pipeline_engine.process_inbound_email(
            db=db,
            sender_email=payload.sender_email,
            recipient_email=payload.recipient_email,
            subject=payload.subject,
            body=payload.body,
            sender_name=payload.sender_name,
            message_id=payload.message_id,
            in_reply_to=payload.in_reply_to,
            references=payload.references,
            headers=payload.headers,
            attachments=[a.model_dump() for a in payload.attachments],
            explicit_pipeline_id=payload.pipeline_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/webhooks/inbound/postmark", dependencies=[Depends(auth.verify_webhook_secret)])
async def inbound_postmark_webhook(request: Request, db: Session = Depends(get_db)):
    data = await request.json()
    headers = {h.get("Name", ""): h.get("Value", "") for h in data.get("Headers", [])}
    attachments = [
        {
            "filename": a.get("Name", "attachment.pdf"),
            "content_base64": a.get("Content"),
            "content_type": a.get("ContentType", "application/pdf"),
        }
        for a in data.get("Attachments", [])
    ]
    from_full = data.get("FromFull") or {}
    to_full = (data.get("ToFull") or [{}])[0]

    try:
        return pipeline_engine.process_inbound_email(
            db=db,
            sender_email=from_full.get("Email") or data.get("From", ""),
            sender_name=from_full.get("Name") or data.get("FromName"),
            recipient_email=to_full.get("Email") or data.get("OriginalRecipient") or data.get("To", ""),
            subject=data.get("Subject", ""),
            body=data.get("TextBody") or data.get("StrippedTextReply") or "",
            html_body=data.get("HtmlBody"),
            message_id=data.get("MessageID") or headers.get("Message-ID"),
            in_reply_to=headers.get("In-Reply-To"),
            references=headers.get("References"),
            headers=headers,
            attachments=attachments,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/webhooks/inbound/resend", dependencies=[Depends(auth.verify_webhook_secret)])
async def inbound_resend_webhook(request: Request, db: Session = Depends(get_db)):
    payload = await request.json()
    data = payload.get("data", payload)
    from_raw = data.get("from") or ""
    sender_email = from_raw
    sender_name = None
    if "<" in from_raw and ">" in from_raw:
        sender_name = from_raw.split("<")[0].strip().strip('"')
        sender_email = from_raw.split("<")[1].split(">")[0].strip()

    to_list = data.get("to") or []
    recipient = to_list[0] if isinstance(to_list, list) and to_list else str(to_list or settings.EMAIL_FROM_ADDRESS)

    attachments = [
        {
            "filename": a.get("filename", "attachment.pdf"),
            "content_base64": a.get("content"),
            "content_type": a.get("content_type", "application/pdf"),
        }
        for a in data.get("attachments", [])
    ]
    headers = data.get("headers") or {}

    try:
        return pipeline_engine.process_inbound_email(
            db=db,
            sender_email=sender_email,
            sender_name=sender_name,
            recipient_email=recipient,
            subject=data.get("subject", ""),
            body=data.get("text") or data.get("body") or "",
            html_body=data.get("html"),
            message_id=data.get("message_id") or headers.get("Message-ID"),
            in_reply_to=headers.get("In-Reply-To"),
            references=headers.get("References"),
            headers=headers,
            attachments=attachments,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/webhooks/simulate")
async def simulate_inbound_email_multipart(
    sender_email: str = Form(...),
    sender_name: str | None = Form(default=None),
    recipient_email: str = Form(default="careers@agenticmail.local"),
    subject: str = Form(default=""),
    body: str = Form(default=""),
    pipeline_id: int | None = Form(default=None),
    headers_json: str = Form(default="{}"),
    in_reply_to: str | None = Form(default=None),
    resume_text_override: str | None = Form(default=None),
    file: UploadFile | None = File(default=None),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    try:
        headers = json.loads(headers_json) if headers_json else {}
    except Exception:
        headers = {}

    attachments: list[dict[str, Any]] = []
    if file is not None and file.filename:
        raw = await file.read(MAX_FILE_SIZE + 1)
        await file.close()
        valid, err_msg = validate_uploaded_document(file.filename, raw)
        if not valid:
            raise HTTPException(status_code=400, detail=err_msg or "Invalid uploaded document")
        attachments.append(
            {
                "filename": Path(file.filename).name,
                "content_base64": base64.b64encode(raw).decode("ascii"),
                "content_type": file.content_type or "application/pdf",
            }
        )
    elif resume_text_override and resume_text_override.strip():
        attachments.append(
            {
                "filename": f"{(sender_name or 'candidate').lower().replace(' ', '_')}_cv.txt",
                "content_text": resume_text_override.strip(),
                "content_type": "text/plain",
            }
        )

    try:
        return pipeline_engine.process_inbound_email(
            db=db,
            sender_email=sender_email,
            sender_name=sender_name,
            recipient_email=recipient_email,
            subject=subject,
            body=body,
            in_reply_to=in_reply_to,
            headers=headers,
            attachments=attachments,
            explicit_pipeline_id=pipeline_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==========================================
# APPLICATIONS & 3-TAB APPROVAL QUEUE (PROTECTED)
# ==========================================

@app.get("/applications", response_model=list[ApplicationSummaryResponse])
def list_applications(
    tab: str | None = Query(default=None),
    pipeline_id: int | None = Query(default=None),
    search: str | None = Query(default=None),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    query = db.query(models.Application)
    if pipeline_id:
        query = query.filter(models.Application.pipeline_id == pipeline_id)

    if tab == "approval":
        query = query.filter(models.Application.current_state == ApplicationState.AWAITING_HUMAN_APPROVAL)
    elif tab == "in_progress":
        query = query.filter(models.Application.current_state.in_(ApplicationState.IN_PROGRESS_STATES))
    elif tab == "borderline":
        query = query.filter(models.Application.current_state == ApplicationState.BLOCK2_BORDERLINE)
    elif tab == "screened_out":
        query = query.filter(models.Application.current_state.in_(ApplicationState.SCREENED_OUT_STATES))
    elif tab == "approved":
        query = query.filter(models.Application.current_state == ApplicationState.APPROVED_AND_SENT)

    apps = query.order_by(models.Application.updated_at.desc(), models.Application.created_at.desc()).all()
    if search:
        s = search.strip().lower()
        apps = [
            a
            for a in apps
            if s in (a.sender_name or "").lower()
            or s in (a.sender_email or "").lower()
            or s in (a.subject or "").lower()
            or s in (a.pipeline.name if a.pipeline else "").lower()
        ]
    return [_serialize_application_summary(a) for a in apps]


@app.get("/applications/{application_id}", response_model=ApplicationDetailResponse)
def get_application_detail(
    application_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Application not found")
    return _serialize_application_detail(app_obj)


@app.get("/applications/{application_id}/resume")
def download_application_resume(
    application_id: int,
    download_token: str | None = Query(default=None),
    credentials: HTTPAuthorizationCredentials | None = Depends(auth.security_scheme),
    db: Session = Depends(get_db),
):
    """Protected CV download: requires either a valid team Bearer token OR a short-lived signed download_token."""
    authorized = False
    if download_token and auth.verify_cv_download_token(download_token, application_id):
        authorized = True
    elif credentials and credentials.credentials:
        payload = auth.decode_access_token(credentials.credentials)
        if payload and payload.get("sub"):
            user = db.query(models.User).filter(models.User.id == int(payload["sub"]), models.User.is_active == True).first()  # noqa: E712
            if user:
                authorized = True

    if not authorized:
        raise HTTPException(status_code=401, detail="Unauthorized CV download request")

    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="No document stored for this application")

    # Serve directly from persistent PostgreSQL StoredDocument first (survives Render restarts!)
    if app_obj.document_id and app_obj.document:
        safe_name = Path(app_obj.document.filename or "resume.pdf").name.replace('"', "")
        return Response(
            content=app_obj.document.data,
            media_type=app_obj.document.content_type or "application/octet-stream",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
        )

    if not app_obj.resume_path:
        raise HTTPException(status_code=404, detail="No document stored for this application")
    path = Path(app_obj.resume_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stored document file not found on disk")
    return FileResponse(path=str(path), filename=app_obj.resume_filename or path.name)


@app.post("/applications/{application_id}/decision", response_model=ApprovalLogResponse)
def decide_application(
    application_id: int,
    decision: HumanDecisionRequest,
    current_user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Application not found")

    approver_label = f"{current_user.full_name} ({current_user.email})"
    log = pipeline_engine.execute_human_decision(
        db=db,
        application=app_obj,
        action=decision.action,
        approver_name=approver_label,
        approver_channel="web_dashboard",
        final_subject=decision.final_subject,
        final_body=decision.final_body,
        send_rejection_email=decision.send_rejection_email,
        notes=decision.notes,
    )
    return ApprovalLogResponse.model_validate(log)


@app.post("/applications/{application_id}/promote")
def promote_borderline(
    application_id: int,
    current_user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Application not found")
    if app_obj.current_state != ApplicationState.BLOCK2_BORDERLINE:
        raise HTTPException(status_code=400, detail="Only BLOCK2_BORDERLINE applications can be promoted")
    approver_label = f"{current_user.full_name} ({current_user.email})"
    return pipeline_engine.promote_borderline_application(db, app_obj, approver_name=approver_label)


@app.post("/applications/{application_id}/simulate-cv-reply")
async def simulate_cv_reply_for_waiting(
    application_id: int,
    resume_text: str | None = Form(default=None),
    body: str = Form(default="Sorry about that! Here is my CV attached."),
    file: UploadFile | None = File(default=None),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Application not found")

    attachments: list[dict[str, Any]] = []
    if file is not None and file.filename:
        raw = await file.read(MAX_FILE_SIZE + 1)
        await file.close()
        valid, err_msg = validate_uploaded_document(file.filename, raw)
        if not valid:
            raise HTTPException(status_code=400, detail=err_msg or "Invalid uploaded document")
        attachments.append(
            {
                "filename": Path(file.filename).name,
                "content_base64": base64.b64encode(raw).decode("ascii"),
                "content_type": file.content_type or "application/pdf",
            }
        )
    elif resume_text and resume_text.strip():
        attachments.append(
            {
                "filename": f"{(app_obj.sender_name or 'applicant').lower().replace(' ', '_')}_cv.txt",
                "content_text": resume_text.strip(),
                "content_type": "text/plain",
            }
        )
    else:
        raise HTTPException(status_code=400, detail="Attach a PDF/DOCX/TXT file or provide resume_text")

    reply_to = mailer_service.make_reply_to_address(app_obj.pipeline, app_obj)
    return pipeline_engine.process_inbound_email(
        db=db,
        sender_email=app_obj.sender_email,
        sender_name=app_obj.sender_name,
        recipient_email=reply_to,
        subject=f"Re: {app_obj.subject}",
        body=body,
        attachments=attachments,
        explicit_pipeline_id=app_obj.pipeline_id,
    )


@app.post("/applications/{application_id}/one-click-links")
def get_one_click_approval_links(
    application_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.id == application_id).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Application not found")
    return mailer_service.build_one_click_links(application_id)


# ==========================================
# SIGNED 1-CLICK APPROVAL HANDLER (HMAC-SIGNED)
# ==========================================

@app.get("/approvals/one-click", response_class=HTMLResponse)
def one_click_approval_handler(token: str = Query(...), db: Session = Depends(get_db)):
    verified = mailer_service.verify_one_click_token(token)
    if not verified:
        return HTMLResponse(
            "<html><body style='font-family:sans-serif;padding:48px;text-align:center'>"
            "<h2>Invalid or Expired Approval Link</h2><p>Please open the Agentic Mail dashboard directly.</p>"
            "</body></html>",
            status_code=400,
        )

    app_id, action = verified
    app_obj = db.query(models.Application).filter(models.Application.id == app_id).first()
    if not app_obj:
        return HTMLResponse("<h2>Application not found</h2>", status_code=404)

    if app_obj.current_state in {ApplicationState.APPROVED_AND_SENT, ApplicationState.HUMAN_REJECTED}:
        return HTMLResponse(
            f"<html><body style='font-family:sans-serif;padding:48px;text-align:center'>"
            f"<h2>Already Processed ({app_obj.current_state})</h2>"
            f"<p>No duplicate email was sent.</p>"
            f"<p><a href='{settings.FRONTEND_URL}'>Return to Dashboard</a></p>"
            f"</body></html>"
        )

    decision_action = "approve_and_send" if action == "approve" else "reject"
    log = pipeline_engine.execute_human_decision(
        db=db,
        application=app_obj,
        action=decision_action,
        approver_name="1-Click Signed Notification",
        approver_channel="email_digest_or_slack",
        send_rejection_email=(action == "reject"),
    )

    color = "#16a34a" if action == "approve" else "#dc2626"
    headline = "Approved &amp; Final Email Auto-Sent!" if action == "approve" else "Candidate Rejected &amp; Logged"
    safe_candidate = html.escape(app_obj.sender_name or app_obj.sender_email or "")
    safe_pipeline = html.escape(app_obj.pipeline.name if app_obj.pipeline else "")
    safe_delivery = html.escape(log.delivery_status or "")
    safe_frontend = html.escape(settings.FRONTEND_URL)
    return HTMLResponse(
        f"<html><body style='font-family:system-ui,sans-serif;background:#f8fafc;padding:48px'>"
        f"<div style='max-width:520px;margin:auto;background:white;border-radius:16px;padding:32px;box-shadow:0 4px 20px rgba(0,0,0,0.06)'>"
        f"<h2 style='color:{color};margin-top:0'>{headline}</h2>"
        f"<p><strong>Candidate:</strong> {safe_candidate}</p>"
        f"<p><strong>Pipeline:</strong> {safe_pipeline}</p>"
        f"<p><strong>Delivery Status:</strong> {safe_delivery}</p>"
        f"<p style='margin-top:24px'><a href='{safe_frontend}' style='display:inline-block;padding:10px 18px;background:#0f172a;color:white;border-radius:8px;text-decoration:none'>Open Agentic Mail Dashboard</a></p>"
        f"</div></body></html>"
    )


# ==========================================
# BLOCK 3: PUBLIC 60-SECOND WEB Q&A FORM (TOKEN-SCOPED)
# ==========================================

@app.get("/qa/{qa_token}", response_model=QAFormPublicResponse)
def get_public_qa_form(qa_token: str, db: Session = Depends(get_db)):
    app_obj = db.query(models.Application).filter(models.Application.qa_form_token == qa_token).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Q&A link not found or expired")
    already = app_obj.current_state not in {ApplicationState.BLOCK3_QA_SENT, ApplicationState.BLOCK2_PASSED}

    screening = app_obj.screening
    if not screening:
        screening = models.Screening(application_id=app_obj.id)
        db.add(screening)
        db.flush()

    if screening.assigned_questions:
        assigned = list(screening.assigned_questions)
        variant_id = screening.qa_variant_id
        variant_label = screening.qa_variant_label
    elif app_obj.pipeline:
        variant_id, variant_label, assigned = qa_bank.select_qa_form_for_application(
            db=db,
            pipeline=app_obj.pipeline,
            application=app_obj,
        )
        screening.qa_variant_id = variant_id
        screening.qa_variant_label = variant_label
        screening.assigned_questions = assigned
        db.commit()
    else:
        assigned = []
        variant_id = None
        variant_label = None

    # Security / anti-cheating: NEVER expose expected_criteria or required_concepts to the applicant!
    public_questions = [
        {"id": q.get("id", f"q{idx + 1}"), "question": q.get("question", "")}
        for idx, q in enumerate(assigned)
    ]

    return QAFormPublicResponse(
        application_id=app_obj.id,
        pipeline_name=app_obj.pipeline.name if app_obj.pipeline else "Screening",
        sender_name=app_obj.sender_name,
        current_state=app_obj.current_state,
        already_submitted=already,
        qa_variant_id=variant_id,
        qa_variant_label=variant_label,
        questions=public_questions,
    )


@app.post("/qa/{qa_token}/submit")
def submit_public_qa_form(
    qa_token: str,
    payload: QASubmissionRequest,
    db: Session = Depends(get_db),
):
    app_obj = db.query(models.Application).filter(models.Application.qa_form_token == qa_token).first()
    if not app_obj:
        raise HTTPException(status_code=404, detail="Q&A link not found")
    if app_obj.current_state not in {ApplicationState.BLOCK3_QA_SENT, ApplicationState.BLOCK2_PASSED}:
        raise HTTPException(status_code=400, detail=f"Q&A already completed (current state: {app_obj.current_state})")

    res = pipeline_engine.evaluate_and_advance_qa(
        db=db,
        pipeline=app_obj.pipeline,
        application=app_obj,
        answers=payload.answers,
        record_web_message=True,
    )
    db.commit()
    return {
        "message": "Thank you! Your responses have been received and evaluated.",
        "application_id": app_obj.id,
        "current_state": app_obj.current_state,
        "details": res,
    }


# ==========================================
# AUDIT LOGS, ANALYTICS, DIGEST & GDPR (PROTECTED)
# ==========================================

@app.get("/audit-logs", response_model=list[ApprovalLogResponse])
def list_audit_logs(
    limit: int = Query(default=100, le=500),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    logs = (
        db.query(models.ApprovalLog)
        .order_by(models.ApprovalLog.created_at.desc())
        .limit(limit)
        .all()
    )
    return [ApprovalLogResponse.model_validate(l) for l in logs]


def _compute_filter_metrics(db: Session) -> dict[str, Any]:
    """
    Rule 7: Computes all pre-filtering, spam detection, and AI budget protection
    metrics strictly from stored PostgreSQL rows (zero fabricated values).
    """
    events = db.query(models.EmailFilterEvent).all()
    total_received = len(events)

    rejected_before_ai = sum(
        1 for e in events if e.decision in {"rejected_prefilter", "rate_limited"}
    )
    duplicates_ignored = sum(1 for e in events if e.decision == "duplicate_ignored")
    rate_limited = sum(1 for e in events if e.decision == "rate_limited")
    accepted_without_ai = sum(1 for e in events if e.decision == "accepted_no_ai")
    sent_for_ai = sum(1 for e in events if e.decision == "sent_to_ai")
    cache_hits = sum(1 for e in events if e.cache_hit)
    ai_requests_avoided = sum(1 for e in events if e.ai_avoided)

    budget = ai_gateway.get_budget_status(db)
    all_ledgers = db.query(models.AIUsageLedger).all()
    ai_requests_used_total = sum(int(r.requests_used or 0) for r in all_ledgers)

    emails_waiting_for_ai = (
        db.query(models.Application)
        .filter(models.Application.current_state == ApplicationState.WAITING_FOR_AI_BUDGET)
        .count()
    )

    spam_or_dup_rejected = rejected_before_ai + duplicates_ignored
    spam_detection_rate = (
        round((spam_or_dup_rejected / total_received) * 100.0, 1)
        if total_received > 0
        else 0.0
    )

    return {
        "total_emails_received": total_received,
        "rejected_before_ai": rejected_before_ai,
        "duplicates_ignored": duplicates_ignored,
        "rate_limited": rate_limited,
        "accepted_without_ai": accepted_without_ai,
        "sent_for_ai_classification": sent_for_ai,
        "cache_hits": cache_hits,
        "ai_requests_avoided": ai_requests_avoided,
        "ai_requests_used": budget["requests_used_today"],
        "ai_requests_used_total": ai_requests_used_total,
        "remaining_daily_ai_budget": budget["remaining_daily_requests"],
        "daily_ai_request_limit": budget["daily_request_limit"],
        "tokens_used_today": budget["tokens_used_today"],
        "daily_token_limit": budget["daily_token_limit"],
        "monthly_cost_cents": budget["monthly_cost_cents"],
        "monthly_budget_cents": budget["monthly_budget_cents"],
        "requests_blocked_budget": budget["requests_blocked_budget"],
        "emails_waiting_for_ai": emails_waiting_for_ai,
        "spam_detection_rate": spam_detection_rate,
        "circuit_open": budget["circuit_open"],
        "provider": budget["provider"],
    }


@app.get("/analytics/filter-metrics")
def get_filter_metrics(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    return _compute_filter_metrics(db)


@app.post("/ai-budget/process-pending")
def process_pending_budget_queue(
    limit: int = Query(default=25, ge=1, le=200),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    return pipeline_engine.process_pending_budget_applications(db, limit=limit)


@app.get("/filter/blocked-rules")
def list_blocked_rules(
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    rows = db.query(models.BlockedRule).order_by(models.BlockedRule.created_at.desc()).all()
    return [
        {
            "id": r.id,
            "rule_type": r.rule_type,
            "pattern": r.pattern,
            "reason": r.reason,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@app.post("/filter/blocked-rules")
def create_blocked_rule(
    payload: BlockedRuleCreate,
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    pattern = payload.pattern.strip().lower()
    existing = db.query(models.BlockedRule).filter(models.BlockedRule.pattern == pattern).first()
    if existing:
        raise HTTPException(status_code=409, detail="This sender/domain block rule already exists.")
    rule = models.BlockedRule(
        rule_type=payload.rule_type,
        pattern=pattern,
        reason=(payload.reason or f"Manually blocked {payload.rule_type}").strip(),
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return {
        "id": rule.id,
        "rule_type": rule.rule_type,
        "pattern": rule.pattern,
        "reason": rule.reason,
        "created_at": rule.created_at,
    }


@app.delete("/filter/blocked-rules/{rule_id}")
def delete_blocked_rule(
    rule_id: int,
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    rule = db.query(models.BlockedRule).filter(models.BlockedRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Blocked rule not found")
    db.delete(rule)
    db.commit()
    return {"message": "Blocked rule removed", "id": rule_id}


@app.get("/analytics/summary")
def get_analytics_summary(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    apps = db.query(models.Application).all()
    total = len(apps)
    by_state: dict[str, int] = {}
    for a in apps:
        by_state[a.current_state] = by_state.get(a.current_state, 0) + 1

    awaiting = by_state.get(ApplicationState.AWAITING_HUMAN_APPROVAL, 0)
    in_progress = sum(by_state.get(s, 0) for s in ApplicationState.IN_PROGRESS_STATES)
    borderline = by_state.get(ApplicationState.BLOCK2_BORDERLINE, 0)
    screened_out = sum(by_state.get(s, 0) for s in ApplicationState.SCREENED_OUT_STATES)
    approved = by_state.get(ApplicationState.APPROVED_AND_SENT, 0)
    injection_flags = sum(1 for a in apps if a.prompt_injection_flagged)
    shadow_messages = db.query(models.Message).filter(models.Message.direction == "shadow_outbound").count()
    outbound_messages = db.query(models.Message).filter(models.Message.direction == "outbound").count()

    scores = [a.overall_score for a in apps if a.overall_score is not None]
    avg_score = round(sum(scores) / len(scores), 1) if scores else 0
    filter_metrics = _compute_filter_metrics(db)

    return {
        "total_applications": total,
        "counts": {
            "awaiting_approval": awaiting,
            "in_progress": in_progress,
            "borderline": borderline,
            "screened_out": screened_out,
            "approved_and_sent": approved,
        },
        "by_state": by_state,
        "average_score": avg_score,
        "prompt_injections_blocked": injection_flags,
        "shadow_mode_drafts": shadow_messages,
        "live_emails_sent": outbound_messages,
        "time_saved_hours": round(total * 0.25, 1),
        "filter_metrics": filter_metrics,
    }


@app.get("/digest/preview")
def preview_daily_email_digest(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    ready_apps = (
        db.query(models.Application)
        .filter(models.Application.current_state == ApplicationState.AWAITING_HUMAN_APPROVAL)
        .order_by(models.Application.overall_score.desc())
        .all()
    )
    items = []
    for a in ready_apps:
        links = mailer_service.build_one_click_links(a.id)
        items.append(
            {
                "application_id": a.id,
                "sender_name": a.sender_name or a.sender_email,
                "sender_email": a.sender_email,
                "pipeline_name": a.pipeline.name if a.pipeline else "",
                "overall_score": a.overall_score,
                "evidence_highlights": (a.screening.evidence_highlights if a.screening else []) or [],
                "approve_url": links["approve_url"],
                "reject_url": links["reject_url"],
            }
        )
    return {
        "subject": f"Agentic Mail Daily Digest: {len(items)} qualified candidate(s) waiting for your 1-click approval",
        "count": len(items),
        "items": items,
    }


@app.post("/compliance/gdpr-cleanup")
def trigger_gdpr_cleanup(
    force_all_rejected: bool = Query(default=False),
    _admin: models.User = Depends(auth.require_admin),
    db: Session = Depends(get_db),
):
    return pipeline_engine.run_gdpr_retention_cleanup(db, force_all_rejected=force_all_rejected)


@app.post("/demo/seed")
def seed_demo_workspace(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    existing_pipelines = db.query(models.Pipeline).count()
    if existing_pipelines == 0:
        hiring_tpl = GATE_TEMPLATES[0]["payload"]
        client_tpl = GATE_TEMPLATES[1]["payload"]
        hiring_p = models.Pipeline(**hiring_tpl)
        client_p = models.Pipeline(**client_tpl)
        db.add_all([hiring_p, client_p])
        db.commit()
        db.refresh(hiring_p)
        db.refresh(client_p)
    else:
        hiring_p = db.query(models.Pipeline).order_by(models.Pipeline.id.asc()).first()

    if db.query(models.Application).count() > 0:
        return {
            "message": "Demo data already present",
            "pipelines": db.query(models.Pipeline).count(),
            "applications": db.query(models.Application).count(),
        }

    res1 = pipeline_engine.process_inbound_email(
        db=db,
        sender_name="Aarav Sharma",
        sender_email="aarav.sharma@example.com",
        recipient_email=hiring_p.intake_email,
        subject="Application for Senior Frontend Developer — Aarav Sharma",
        body="Hi team, excited to apply for the Senior Frontend Developer role. My resume is attached. Portfolio: https://github.com/aaravsharma",
        attachments=[
            {
                "filename": "Aarav_Sharma_CV.txt",
                "content_text": (
                    "Aarav Sharma\nLocation: Kathmandu (GMT+5:45) / Remote\n"
                    "Email: aarav.sharma@example.com | GitHub: https://github.com/aaravsharma\n\n"
                    "SUMMARY\nSenior Frontend Engineer with 4.5 years of experience building React, Next.js, and TypeScript apps.\n\n"
                    "EXPERIENCE\n"
                    "- Lead Frontend Developer at FinTechCo (2022 - Present): Architected Next.js + TypeScript dashboard serving 120k users, integrating REST API and GraphQL endpoints with Tailwind CSS.\n"
                    "- Software Engineer at CloudStart (Startup experience, 2020 - 2022): Built Node.js + React web platform and maintained an open-source portfolio of UI primitives.\n\n"
                    "EDUCATION\nB.Sc. Computer Science, Tribhuvan University\n"
                ),
            }
        ],
        explicit_pipeline_id=hiring_p.id,
    )
    app1 = db.query(models.Application).filter(models.Application.id == res1["application_id"]).first()
    if app1 and app1.current_state == ApplicationState.BLOCK3_QA_SENT:
        pipeline_engine.evaluate_and_advance_qa(
            db=db,
            pipeline=hiring_p,
            application=app1,
            answers={
                "q1": "Available immediately (2-week wrap-up max, can start within 14 days).",
                "q2": "Target compensation is $72,000/year or $6,000/month full-time remote.",
                "q3": "Led migration of our real-time trading table from client-side polling to Next.js App Router + React virtualization, cutting LCP from 4.1s to 1.2s and memory usage by 60%.",
                "q4": "I love building practical AI workflow products that save founders real time every day, and your state-driven screening architecture aligns with how I engineer reliable systems.",
            },
            record_web_message=True,
        )
        db.commit()

    pipeline_engine.process_inbound_email(
        db=db,
        sender_name="Maya Lin",
        sender_email="maya.lin@example.com",
        recipient_email=hiring_p.intake_email,
        subject="Senior React Engineer Role — Maya Lin",
        body="Hello! Attaching my CV for the React role.",
        attachments=[
            {
                "filename": "Maya_Lin_Resume.txt",
                "content_text": (
                    "Maya Lin\nLocation: Singapore (GMT+8)\n"
                    "EXPERIENCE\n"
                    "3 years of experience building high-traffic SaaS interfaces in React, TypeScript, Next.js, and GraphQL REST API integrations.\n"
                    "Startup experience leading frontend design systems using Tailwind and Node.js.\n"
                    "EDUCATION\nB.Eng Software Engineering, NUS\n"
                ),
            }
        ],
        explicit_pipeline_id=hiring_p.id,
    )

    pipeline_engine.process_inbound_email(
        db=db,
        sender_name="Daniel Brooks",
        sender_email="daniel.brooks@example.com",
        recipient_email=hiring_p.intake_email,
        subject="Applying for Senior Frontend Developer",
        body="Hi, I saw your opening and have 5 years of React & TypeScript experience. Would love to chat!",
        attachments=[],
        explicit_pipeline_id=hiring_p.id,
    )

    pipeline_engine.process_inbound_email(
        db=db,
        sender_name="Priya Nair",
        sender_email="priya.nair@example.com",
        recipient_email=hiring_p.intake_email,
        subject="Frontend Developer Application — Priya Nair",
        body="Hi team, please find my CV attached.",
        attachments=[
            {
                "filename": "Priya_Nair_CV.txt",
                "content_text": (
                    "Priya Nair\nLocation: Bengaluru (GMT+5:30)\n"
                    "EXPERIENCE\n"
                    "1.6 years experience as Frontend Developer building React and TypeScript web applications with Tailwind CSS.\n"
                    "Startup experience shipping dashboards and component libraries.\n"
                    "EDUCATION\nB.Tech Computer Science\n"
                ),
            }
        ],
        explicit_pipeline_id=hiring_p.id,
    )

    return {
        "message": "Demo pipelines and sample applications created successfully!",
        "pipelines": db.query(models.Pipeline).count(),
        "applications": db.query(models.Application).count(),
    }


# ==========================================
# LEGACY ENDPOINTS (PRESERVED + AUTH-PROTECTED)
# ==========================================

@app.post("/applicants", response_model=ApplicantResponse)
def create_applicant(
    applicant: ApplicantCreate,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    existing_applicant = db.query(models.Applicant).filter(models.Applicant.email == applicant.email).first()
    if existing_applicant:
        raise HTTPException(status_code=409, detail="Applicant with this email already exists")
    new_applicant = models.Applicant(full_name=applicant.full_name, email=applicant.email)
    db.add(new_applicant)
    db.commit()
    db.refresh(new_applicant)
    return new_applicant


@app.get("/applicants", response_model=list[ApplicantResponse])
def get_applicants(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    return db.query(models.Applicant).order_by(models.Applicant.created_at.desc()).all()


@app.get("/applicants/{applicant_id}", response_model=ApplicantResponse)
def get_applicant(
    applicant_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    applicant = db.query(models.Applicant).filter(models.Applicant.id == applicant_id).first()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Applicant not found")
    return applicant


@app.patch("/applicants/{applicant_id}/status")
def update_applicant_status(
    applicant_id: int,
    status: str,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    allowed_statuses = ["pending", "passed", "rejected", "under_review"]
    if status not in allowed_statuses:
        raise HTTPException(status_code=400, detail="Invalid status")
    applicant = db.query(models.Applicant).filter(models.Applicant.id == applicant_id).first()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Applicant not found")
    applicant.status = status
    db.commit()
    db.refresh(applicant)
    return {"message": "Applicant status updated successfully", "applicant_id": applicant.id, "status": applicant.status}


@app.post("/applicants/{applicant_id}/resume")
async def upload_resume(
    applicant_id: int,
    file: UploadFile = File(...),
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    applicant = db.query(models.Applicant).filter(models.Applicant.id == applicant_id).first()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Applicant not found")
    safe_name = Path(file.filename or "").name
    file_extension = Path(safe_name).suffix.lower()
    if file_extension not in {".pdf", ".docx"}:
        raise HTTPException(status_code=400, detail="Only PDF and DOCX files are allowed")
    file_content = await file.read(MAX_FILE_SIZE + 1)
    await file.close()
    valid, err_msg = validate_uploaded_document(safe_name, file_content)
    if not valid:
        raise HTTPException(status_code=400, detail=err_msg or "Invalid resume file")

    unique_filename = f"{uuid4().hex}{file_extension}"
    file_path = UPLOAD_DIR / unique_filename
    try:
        stored_doc = models.StoredDocument(
            filename=safe_name,
            content_type=file.content_type or "application/octet-stream",
            size_bytes=len(file_content),
            sha256=hashlib.sha256(file_content).hexdigest(),
            data=file_content,
        )
        db.add(stored_doc)
        db.flush()

        try:
            file_path.write_bytes(file_content)
            applicant.resume_path = str(file_path)
        except OSError:
            applicant.resume_path = None

        applicant.document_id = stored_doc.id
        db.commit()
        db.refresh(applicant)
    except Exception:
        db.rollback()
        if file_path.exists():
            file_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Failed to save resume")

    return {
        "message": "Resume uploaded successfully",
        "applicant_id": applicant.id,
        "filename": safe_name,
        "document_id": applicant.document_id,
        "resume_path": applicant.resume_path,
    }


@app.get("/applicants/{applicant_id}/resume/text")
def extract_applicant_resume(
    applicant_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    applicant = db.query(models.Applicant).filter(models.Applicant.id == applicant_id).first()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Applicant not found")
    if not applicant.document_id and not applicant.resume_path:
        raise HTTPException(status_code=404, detail="No resume uploaded for this applicant")
    try:
        if applicant.document_id and applicant.document:
            extracted_text = extract_document_bytes(applicant.document.data, applicant.document.filename).text
        else:
            extracted_text = extract_resume_text(applicant.resume_path)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Resume file not found on server")
    except Exception:
        raise HTTPException(status_code=500, detail="Failed to extract resume text")
    if not extracted_text:
        raise HTTPException(status_code=422, detail="No readable text found in resume")
    return {"applicant_id": applicant.id, "full_name": applicant.full_name, "extracted_text": extracted_text}


@app.get("/applicants/{applicant_id}/profile")
def extract_candidate_profile(
    applicant_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    applicant = db.query(models.Applicant).filter(models.Applicant.id == applicant_id).first()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Applicant not found")
    if not applicant.document_id and not applicant.resume_path:
        raise HTTPException(status_code=404, detail="No resume uploaded for this applicant")
    try:
        if applicant.document_id and applicant.document:
            resume_text = extract_document_bytes(applicant.document.data, applicant.document.filename).text
        else:
            resume_text = extract_resume_text(applicant.resume_path)
        if not resume_text:
            raise HTTPException(status_code=422, detail="No readable text found in resume")
        candidate_profile = extract_candidate_details(resume_text)
    except HTTPException:
        raise
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Resume file not found on server")
    except Exception:
        raise HTTPException(status_code=500, detail="Failed to extract candidate information")
    return {"applicant_id": applicant.id, "full_name": applicant.full_name, "profile": candidate_profile}


@app.post("/criteria", response_model=ScreeningCriteriaResponse)
def create_screening_criteria(
    criteria: ScreeningCriteriaCreate,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    experience_days = experience_to_days(criteria.minimum_experience_value, criteria.minimum_experience_unit)
    new_criteria = models.ScreeningCriteria(
        job_title=criteria.job_title,
        must_have_skills=criteria.must_have_skills,
        nice_to_have_skills=criteria.nice_to_have_skills,
        deal_breakers=criteria.deal_breakers,
        minimum_experience_days=experience_days,
        education_requirements=criteria.education_requirements,
    )
    db.add(new_criteria)
    db.commit()
    db.refresh(new_criteria)
    return new_criteria


@app.get("/criteria", response_model=list[ScreeningCriteriaResponse])
def get_all_screening_criteria(
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    return db.query(models.ScreeningCriteria).order_by(models.ScreeningCriteria.created_at.desc()).all()


@app.get("/criteria/{criteria_id}", response_model=ScreeningCriteriaResponse)
def get_screening_criteria(
    criteria_id: int,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    criteria = db.query(models.ScreeningCriteria).filter(models.ScreeningCriteria.id == criteria_id).first()
    if criteria is None:
        raise HTTPException(status_code=404, detail="Screening criteria not found")
    return criteria


@app.put("/criteria/{criteria_id}", response_model=ScreeningCriteriaResponse)
def update_screening_criteria(
    criteria_id: int,
    updated_criteria: ScreeningCriteriaCreate,
    _user: models.User = Depends(auth.require_auth),
    db: Session = Depends(get_db),
):
    criteria = db.query(models.ScreeningCriteria).filter(models.ScreeningCriteria.id == criteria_id).first()
    if criteria is None:
        raise HTTPException(status_code=404, detail="Screening criteria not found")
    experience_days = experience_to_days(updated_criteria.minimum_experience_value, updated_criteria.minimum_experience_unit)
    criteria.job_title = updated_criteria.job_title
    criteria.must_have_skills = updated_criteria.must_have_skills
    criteria.nice_to_have_skills = updated_criteria.nice_to_have_skills
    criteria.deal_breakers = updated_criteria.deal_breakers
    criteria.minimum_experience_days = experience_days
    criteria.education_requirements = updated_criteria.education_requirements
    db.commit()
    db.refresh(criteria)
    return criteria
