from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


# ==========================================
# STATE MACHINE CONSTANTS (BLUEPRINT PAGE 4)
# ==========================================

class ApplicationState:
    RECEIVED = "RECEIVED"
    WAITING_FOR_CV = "WAITING_FOR_CV"
    BLOCK1_PARSED = "BLOCK1_PARSED"
    BLOCK2_PASSED = "BLOCK2_PASSED"
    BLOCK2_BORDERLINE = "BLOCK2_BORDERLINE"
    BLOCK2_REJECTED = "BLOCK2_REJECTED"
    BLOCK3_QA_SENT = "BLOCK3_QA_SENT"
    BLOCK3_QA_PASSED = "BLOCK3_QA_PASSED"
    BLOCK3_REJECTED = "BLOCK3_REJECTED"
    AWAITING_HUMAN_APPROVAL = "AWAITING_HUMAN_APPROVAL"
    APPROVED_AND_SENT = "APPROVED_AND_SENT"
    HUMAN_REJECTED = "HUMAN_REJECTED"
    IGNORED_SPAM = "IGNORED_SPAM"
    WAITING_FOR_AI_BUDGET = "WAITING_FOR_AI_BUDGET"

    IN_PROGRESS_STATES = {
        RECEIVED,
        WAITING_FOR_CV,
        WAITING_FOR_AI_BUDGET,
        BLOCK1_PARSED,
        BLOCK2_PASSED,
        BLOCK3_QA_SENT,
        BLOCK3_QA_PASSED,
    }

    SCREENED_OUT_STATES = {
        BLOCK2_BORDERLINE,
        BLOCK2_REJECTED,
        BLOCK3_REJECTED,
        HUMAN_REJECTED,
        IGNORED_SPAM,
    }


# ==========================================
# PERSISTENT DOCUMENT STORAGE (SURVIVES EPHEMERAL CLOUD RESTARTS)
# ==========================================

class StoredDocument(Base):
    __tablename__ = "stored_documents"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String(255), nullable=False)
    content_type = Column(String(120), nullable=False, default="application/octet-stream")
    size_bytes = Column(Integer, nullable=False)
    sha256 = Column(String(64), nullable=False, index=True)
    data = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


# ==========================================
# LEGACY MODELS (PRESERVED FOR COMPATIBILITY)
# ==========================================

class Applicant(Base):
    __tablename__ = "applicants"

    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String(255), nullable=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    resume_path = Column(String(500), nullable=True)
    document_id = Column(Integer, ForeignKey("stored_documents.id"), nullable=True)
    status = Column(String(50), default="pending")
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    document = relationship("StoredDocument")


class Email(Base):
    __tablename__ = "emails"

    id = Column(Integer, primary_key=True, index=True)
    applicant_id = Column(Integer, ForeignKey("applicants.id"))
    subject = Column(String(500), nullable=True)
    body = Column(Text, nullable=True)
    received_at = Column(DateTime(timezone=True), server_default=func.now())


class ScreeningResult(Base):
    __tablename__ = "screening_results"

    id = Column(Integer, primary_key=True, index=True)
    applicant_id = Column(Integer, ForeignKey("applicants.id"))
    score = Column(Integer, nullable=True)
    decision = Column(String(50), nullable=True)
    evidence = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class ScreeningCriteria(Base):
    __tablename__ = "screening_criteria"

    id = Column(Integer, primary_key=True, index=True)
    job_title = Column(String(255), nullable=False)
    must_have_skills = Column(JSON, nullable=False, default=list)
    nice_to_have_skills = Column(JSON, nullable=False, default=list)
    deal_breakers = Column(JSON, nullable=False, default=list)
    minimum_experience_days = Column(Integer, nullable=False, default=0)
    education_requirements = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


# ==========================================
# BLUEPRINT TABLE 1: PIPELINES
# ==========================================

class Pipeline(Base):
    __tablename__ = "pipelines"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)
    category = Column(String(64), nullable=False, default="hiring")  # hiring | client | vendor | partnership | custom
    description = Column(Text, nullable=True)

    # Stage 0 routing
    intake_email = Column(String(255), nullable=False, index=True)
    trigger_keywords = Column(JSON, nullable=False, default=list)

    # Block 1 settings
    require_document = Column(Boolean, nullable=False, default=True)
    required_doc_type = Column(String(120), nullable=False, default="CV / Resume")
    allow_portfolio_link = Column(Boolean, nullable=False, default=True)

    # Block 2 criteria JSON:
    # {
    #   "must_haves": [...],
    #   "nice_to_haves": [...],
    #   "deal_breakers": [...],
    #   "minimum_experience_years": 2,
    #   "education_requirements": "...",
    #   "pass_threshold": 75,
    #   "borderline_threshold": 60,
    #   "blind_screening": false
    # }
    block2_criteria = Column(JSON, nullable=False, default=dict)

    # Block 3 Q&A questions JSON:
    # [{"id": "q1", "question": "...", "expected_criteria": "..."}]
    block3_questions = Column(JSON, nullable=False, default=list)
    # Optional custom pool of 6-7 randomized Q&A form variants:
    # [{"variant_id": "form_a", "label": "Form A — ...", "questions": [...]}]
    block3_question_sets = Column(JSON, nullable=False, default=list)
    qa_pass_threshold = Column(Integer, nullable=False, default=65)

    # Final Stage & Value Adds
    approval_email_subject = Column(String(255), nullable=False, default="Next steps: {pipeline_name}")
    approval_email_template = Column(Text, nullable=False, default="")
    rejection_email_template = Column(Text, nullable=False, default="")
    calendar_booking_link = Column(String(500), nullable=True)  # Value Add #7
    shadow_mode = Column(Boolean, nullable=False, default=False)  # Value Add #5
    auto_reject_fails = Column(Boolean, nullable=False, default=False)
    data_retention_days = Column(Integer, nullable=False, default=90)  # GDPR Setback #7
    slack_webhook_url = Column(String(500), nullable=True)  # Value Add #2
    is_active = Column(Boolean, nullable=False, default=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    applications = relationship("Application", back_populates="pipeline", cascade="all, delete-orphan")


# ==========================================
# BLUEPRINT TABLE 2: APPLICATIONS
# ==========================================

class Application(Base):
    __tablename__ = "applications"

    id = Column(Integer, primary_key=True, index=True)
    pipeline_id = Column(Integer, ForeignKey("pipelines.id"), nullable=False, index=True)
    applicant_id = Column(Integer, ForeignKey("applicants.id"), nullable=True)

    sender_name = Column(String(255), nullable=True)
    sender_email = Column(String(255), nullable=False, index=True)
    subject = Column(String(500), nullable=True)

    current_state = Column(String(64), nullable=False, default=ApplicationState.RECEIVED, index=True)
    thread_id = Column(String(255), nullable=False, index=True)
    reply_to_token = Column(String(64), nullable=False, unique=True, index=True)
    qa_form_token = Column(String(64), nullable=False, unique=True, index=True)

    overall_score = Column(Integer, nullable=True)
    block1_passed = Column(Boolean, nullable=False, default=False)
    block2_passed = Column(Boolean, nullable=False, default=False)
    block3_passed = Column(Boolean, nullable=False, default=False)

    reminder_count = Column(Integer, nullable=False, default=0)
    ai_outbound_count = Column(Integer, nullable=False, default=0)  # Hard loop guard (Setback #2)
    prompt_injection_flagged = Column(Boolean, nullable=False, default=False)
    prompt_injection_notes = Column(Text, nullable=True)

    resume_path = Column(String(500), nullable=True)
    resume_filename = Column(String(255), nullable=True)
    document_id = Column(Integer, ForeignKey("stored_documents.id"), nullable=True)

    pre_drafted_subject = Column(String(500), nullable=True)
    pre_drafted_reply = Column(Text, nullable=True)

    is_anonymized = Column(Boolean, nullable=False, default=False)
    retention_expires_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    pipeline = relationship("Pipeline", back_populates="applications")
    document = relationship("StoredDocument")
    messages = relationship("Message", back_populates="application", order_by="Message.created_at", cascade="all, delete-orphan")
    screening = relationship("Screening", back_populates="application", uselist=False, cascade="all, delete-orphan")
    approval_logs = relationship("ApprovalLog", back_populates="application", order_by="ApprovalLog.created_at.desc()", cascade="all, delete-orphan")


# ==========================================
# BLUEPRINT TABLE 3: MESSAGES
# ==========================================

class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True, index=True)
    application_id = Column(Integer, ForeignKey("applications.id"), nullable=False, index=True)

    direction = Column(String(32), nullable=False)  # inbound | outbound | shadow_outbound
    message_type = Column(String(64), nullable=False, default="initial")  # initial | cv_reminder | qa_invite | qa_reply | approval_final | rejection_final | other
    sender = Column(String(255), nullable=False)
    recipient = Column(String(255), nullable=False)
    reply_to = Column(String(255), nullable=True)
    subject = Column(String(500), nullable=True)
    raw_body = Column(Text, nullable=True)

    rfc_message_id = Column(String(255), nullable=True, index=True)
    in_reply_to = Column(String(255), nullable=True)
    headers_json = Column(JSON, nullable=False, default=dict)
    attachments_json = Column(JSON, nullable=False, default=list)

    delivery_status = Column(String(64), nullable=False, default="received")  # received | sent | shadow_logged | simulated | failed | blocked_loop_guard
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    application = relationship("Application", back_populates="messages")


# ==========================================
# BLUEPRINT TABLE 4: SCREENINGS
# ==========================================

class Screening(Base):
    __tablename__ = "screenings"

    id = Column(Integer, primary_key=True, index=True)
    application_id = Column(Integer, ForeignKey("applications.id"), nullable=False, unique=True, index=True)

    # Block 1 parsed document output
    block1_extraction_method = Column(String(64), nullable=True)  # text | vision_ocr | portfolio_link | email_only
    block1_raw_text = Column(Text, nullable=True)
    block1_profile = Column(JSON, nullable=False, default=dict)

    # Block 2 criteria output
    block2_score = Column(Integer, nullable=True)
    block2_status = Column(String(32), nullable=True)  # PASS | BORDERLINE | FAIL
    block2_details = Column(JSON, nullable=False, default=dict)

    # Block 3 Q&A output (per-applicant randomized form variant + strict grading)
    qa_variant_id = Column(String(64), nullable=True, index=True)
    qa_variant_label = Column(String(160), nullable=True)
    assigned_questions = Column(JSON, nullable=False, default=list)
    block3_score = Column(Integer, nullable=True)
    block3_status = Column(String(32), nullable=True)  # PASS | FAIL | PENDING
    block3_answers = Column(JSON, nullable=False, default=dict)
    block3_evaluation = Column(JSON, nullable=False, default=dict)

    # Top 3 verbatim quotes for 10-Second Decision Cards (Value Add #3)
    evidence_highlights = Column(JSON, nullable=False, default=list)
    model_tiers_used = Column(JSON, nullable=False, default=dict)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    application = relationship("Application", back_populates="screening")


# ==========================================
# BLUEPRINT TABLE 5: APPROVAL LOGS
# ==========================================

class ApprovalLog(Base):
    __tablename__ = "approval_logs"

    id = Column(Integer, primary_key=True, index=True)
    application_id = Column(Integer, ForeignKey("applications.id"), nullable=False, index=True)

    action = Column(String(64), nullable=False)  # approved_and_sent | edited_and_sent | rejected | promoted_to_qa | shadow_released
    approver_name = Column(String(255), nullable=False, default="Hiring Manager")
    approver_channel = Column(String(64), nullable=False, default="web_dashboard")  # web_dashboard | slack | email_digest
    draft_edited = Column(Boolean, nullable=False, default=False)
    final_subject = Column(String(500), nullable=True)
    final_body = Column(Text, nullable=True)
    delivery_status = Column(String(64), nullable=False, default="sent")
    notes = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())

    application = relationship("Application", back_populates="approval_logs")


# ==========================================
# SECURITY TABLES: INVITE-ONLY TEAM AUTH
# ==========================================

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String(255), nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=False)
    password_hash = Column(String(500), nullable=False)
    role = Column(String(32), nullable=False, default="reviewer")  # admin | reviewer
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_login_at = Column(DateTime(timezone=True), nullable=True)


class TeamInvite(Base):
    __tablename__ = "team_invites"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), nullable=False, index=True)
    role = Column(String(32), nullable=False, default="reviewer")  # admin | reviewer
    token = Column(String(128), unique=True, index=True, nullable=False)
    invited_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    used = Column(Boolean, nullable=False, default=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


# ==========================================
# ENCRYPTED PERSISTENT SETTINGS (SURVIVES RENDER RESTARTS)
# ==========================================

class SystemSetting(Base):
    __tablename__ = "system_settings"

    key = Column(String(120), primary_key=True)
    value_encrypted = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


# ==========================================
# ZERO-AI PRE-FILTERING, CACHE & BUDGET TABLES
# ==========================================

class EmailFilterEvent(Base):
    __tablename__ = "email_filter_events"

    id = Column(Integer, primary_key=True, index=True)
    pipeline_id = Column(Integer, ForeignKey("pipelines.id"), nullable=True, index=True)
    application_id = Column(Integer, ForeignKey("applications.id"), nullable=True, index=True)
    rfc_message_id = Column(String(255), nullable=True, index=True)
    fingerprint = Column(String(64), nullable=False, index=True)
    sender_email = Column(String(255), nullable=False)
    sender_domain = Column(String(255), nullable=False)
    recipient_email = Column(String(255), nullable=False)
    subject = Column(String(500), nullable=True)

    # rejected_prefilter | duplicate_ignored | rate_limited | accepted_no_ai | sent_to_ai | cached_hit | deferred_budget
    decision = Column(String(64), nullable=False, index=True)
    local_score = Column(Integer, nullable=False, default=0)
    ai_called = Column(Boolean, nullable=False, default=False)
    ai_avoided = Column(Boolean, nullable=False, default=True)
    cache_hit = Column(Boolean, nullable=False, default=False)
    reason = Column(Text, nullable=True)
    signals_json = Column(JSON, nullable=False, default=list)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)


class ClassificationCache(Base):
    __tablename__ = "classification_cache"

    fingerprint = Column(String(64), primary_key=True)
    pipeline_id = Column(Integer, ForeignKey("pipelines.id"), nullable=True, index=True)
    pipeline_version_hash = Column(String(64), nullable=False)
    decision = Column(String(64), nullable=False)
    local_score = Column(Integer, nullable=False, default=0)
    result_json = Column(JSON, nullable=False, default=dict)
    hit_count = Column(Integer, nullable=False, default=0)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class AIUsageLedger(Base):
    __tablename__ = "ai_usage_ledger"

    usage_date = Column(String(10), primary_key=True)  # YYYY-MM-DD (UTC)
    requests_used = Column(Integer, nullable=False, default=0)
    requests_blocked_budget = Column(Integer, nullable=False, default=0)
    tokens_estimated = Column(Integer, nullable=False, default=0)
    estimated_cost_usd_cents = Column(Integer, nullable=False, default=0)
    provider_errors = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class BlockedRule(Base):
    __tablename__ = "blocked_rules"

    id = Column(Integer, primary_key=True, index=True)
    rule_type = Column(String(32), nullable=False)  # sender | domain
    pattern = Column(String(255), unique=True, nullable=False)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
