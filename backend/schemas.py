from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


# ==========================================
# LEGACY APPLICANT SCHEMAS
# ==========================================

class ApplicantCreate(BaseModel):
    full_name: str
    email: str


class ApplicantResponse(BaseModel):
    id: int
    full_name: str | None
    email: str
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# PIPELINE SCHEMAS
# ==========================================

class Block2CriteriaConfig(BaseModel):
    must_haves: list[str] = Field(default_factory=list)
    nice_to_haves: list[str] = Field(default_factory=list)
    deal_breakers: list[str] = Field(default_factory=list)
    minimum_experience_years: float = Field(default=0, ge=0)
    education_requirements: str | None = None
    pass_threshold: int = Field(default=75, ge=0, le=100)
    borderline_threshold: int = Field(default=60, ge=0, le=100)
    blind_screening: bool = False


class Block3QuestionConfig(BaseModel):
    id: str
    question: str
    expected_criteria: str = ""


class PipelineCreate(BaseModel):
    name: str
    category: Literal["hiring", "client", "vendor", "partnership", "custom"] = "hiring"
    description: str | None = None
    intake_email: str
    trigger_keywords: list[str] = Field(default_factory=list)
    require_document: bool = True
    required_doc_type: str = "CV / Resume"
    allow_portfolio_link: bool = True
    block2_criteria: Block2CriteriaConfig = Field(default_factory=Block2CriteriaConfig)
    block3_questions: list[Block3QuestionConfig] = Field(default_factory=list)
    block3_question_sets: list[dict[str, Any]] = Field(default_factory=list)
    qa_pass_threshold: int = Field(default=70, ge=0, le=100)
    approval_email_subject: str = "Next steps: {pipeline_name}"
    approval_email_template: str = ""
    rejection_email_template: str = ""
    calendar_booking_link: str | None = None
    shadow_mode: bool = False
    auto_reject_fails: bool = False
    data_retention_days: int = Field(default=90, ge=1, le=730)
    slack_webhook_url: str | None = None
    is_active: bool = True


class PipelineUpdate(BaseModel):
    name: str | None = None
    category: Literal["hiring", "client", "vendor", "partnership", "custom"] | None = None
    description: str | None = None
    intake_email: str | None = None
    trigger_keywords: list[str] | None = None
    require_document: bool | None = None
    required_doc_type: str | None = None
    allow_portfolio_link: bool | None = None
    block2_criteria: Block2CriteriaConfig | None = None
    block3_questions: list[Block3QuestionConfig] | None = None
    block3_question_sets: list[dict[str, Any]] | None = None
    qa_pass_threshold: int | None = Field(default=None, ge=0, le=100)
    approval_email_subject: str | None = None
    approval_email_template: str | None = None
    rejection_email_template: str | None = None
    calendar_booking_link: str | None = None
    shadow_mode: bool | None = None
    auto_reject_fails: bool | None = None
    data_retention_days: int | None = Field(default=None, ge=1, le=730)
    slack_webhook_url: str | None = None
    is_active: bool | None = None


class PipelineResponse(BaseModel):
    id: int
    name: str
    category: str
    description: str | None
    intake_email: str
    trigger_keywords: list[str]
    require_document: bool
    required_doc_type: str
    allow_portfolio_link: bool
    block2_criteria: dict[str, Any]
    block3_questions: list[dict[str, Any]]
    block3_question_sets: list[dict[str, Any]] = Field(default_factory=list)
    qa_pass_threshold: int
    approval_email_subject: str
    approval_email_template: str
    rejection_email_template: str
    calendar_booking_link: str | None
    shadow_mode: bool
    auto_reject_fails: bool
    data_retention_days: int
    slack_webhook_url: str | None
    is_active: bool
    created_at: datetime
    updated_at: datetime | None = None
    application_count: int = 0
    awaiting_approval_count: int = 0

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# INBOUND EMAIL / WEBHOOK SCHEMAS
# ==========================================

class InboundAttachmentPayload(BaseModel):
    filename: str
    content_base64: str | None = None
    content_text: str | None = None
    content_type: str = "application/pdf"


class InboundEmailRequest(BaseModel):
    sender_name: str | None = None
    sender_email: str
    recipient_email: str
    subject: str = ""
    body: str = ""
    message_id: str | None = None
    in_reply_to: str | None = None
    references: str | None = None
    headers: dict[str, str] = Field(default_factory=dict)
    attachments: list[InboundAttachmentPayload] = Field(default_factory=list)
    pipeline_id: int | None = None


# ==========================================
# MESSAGE, SCREENING & AUDIT SCHEMAS
# ==========================================

class MessageResponse(BaseModel):
    id: int
    application_id: int
    direction: str
    message_type: str
    sender: str
    recipient: str
    reply_to: str | None
    subject: str | None
    raw_body: str | None
    rfc_message_id: str | None
    in_reply_to: str | None
    headers_json: dict[str, Any]
    attachments_json: list[dict[str, Any]]
    delivery_status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ScreeningResponse(BaseModel):
    id: int
    application_id: int
    block1_extraction_method: str | None
    block1_profile: dict[str, Any]
    block2_score: int | None
    block2_status: str | None
    block2_details: dict[str, Any]
    qa_variant_id: str | None = None
    qa_variant_label: str | None = None
    assigned_questions: list[dict[str, Any]] = Field(default_factory=list)
    block3_score: int | None
    block3_status: str | None
    block3_answers: dict[str, Any]
    block3_evaluation: dict[str, Any]
    evidence_highlights: list[str]
    model_tiers_used: dict[str, Any]
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class ApprovalLogResponse(BaseModel):
    id: int
    application_id: int
    action: str
    approver_name: str
    approver_channel: str
    draft_edited: bool
    final_subject: str | None
    final_body: str | None
    delivery_status: str
    notes: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ApplicationSummaryResponse(BaseModel):
    id: int
    pipeline_id: int
    pipeline_name: str
    pipeline_shadow_mode: bool
    sender_name: str | None
    sender_email: str
    subject: str | None
    current_state: str
    thread_id: str
    reply_to_token: str
    qa_form_token: str
    overall_score: int | None
    block1_passed: bool
    block2_passed: bool
    block3_passed: bool
    reminder_count: int
    ai_outbound_count: int
    prompt_injection_flagged: bool
    prompt_injection_notes: str | None
    resume_filename: str | None
    has_resume: bool
    resume_download_url: str | None = None
    pre_drafted_subject: str | None
    pre_drafted_reply: str | None
    evidence_highlights: list[str] = Field(default_factory=list)
    block2_score: int | None = None
    block3_score: int | None = None
    shadow_draft_count: int = 0
    is_anonymized: bool = False
    created_at: datetime
    updated_at: datetime | None = None


class ApplicationDetailResponse(ApplicationSummaryResponse):
    messages: list[MessageResponse] = Field(default_factory=list)
    screening: ScreeningResponse | None = None
    approval_logs: list[ApprovalLogResponse] = Field(default_factory=list)
    qa_form_url: str
    calendar_booking_link: str | None = None


# ==========================================
# HUMAN DECISION & Q&A SCHEMAS
# ==========================================

class HumanDecisionRequest(BaseModel):
    action: Literal["approve_and_send", "edit_and_send", "reject"]
    approver_name: str = "Hiring Manager"
    final_subject: str | None = None
    final_body: str | None = None
    send_rejection_email: bool = False
    notes: str | None = None


class QASubmissionRequest(BaseModel):
    answers: dict[str, str]


class QAFormPublicResponse(BaseModel):
    application_id: int
    pipeline_name: str
    sender_name: str | None
    current_state: str
    already_submitted: bool
    qa_variant_id: str | None = None
    qa_variant_label: str | None = None
    questions: list[dict[str, Any]]


class MailboxConfigRequest(BaseModel):
    provider: Literal["gmail", "outlook", "custom"] = "gmail"
    email_user: str
    app_password: str
    imap_host: str | None = None
    imap_port: int = 993
    smtp_host: str | None = None
    smtp_port: int = 587
    poll_seconds: int = Field(default=15, ge=5, le=300)
    only_new_from_now: bool = True
    update_pipelines_intake_email: bool = True
    from_name: str = "Agentic Mail Assistant"


# ==========================================
# INVITE-ONLY TEAM AUTH & AI SETTINGS SCHEMAS
# ==========================================

class FounderSetupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: str
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str
    password: str


class CreateInviteRequest(BaseModel):
    email: str
    role: Literal["admin", "reviewer"] = "reviewer"


class AcceptInviteRequest(BaseModel):
    token: str
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=128)


class UserPublicResponse(BaseModel):
    id: int
    full_name: str
    email: str
    role: str
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class InviteResponse(BaseModel):
    id: int
    email: str
    role: str
    token: str
    invite_url: str
    used: bool
    expires_at: datetime
    created_at: datetime


class AISettingsUpdateRequest(BaseModel):
    llm_provider: Literal["auto", "gemini", "openai", "local"] = "auto"
    gemini_api_key: str | None = None
    openai_api_key: str | None = None
    brevo_api_key: str | None = None
    resend_api_key: str | None = None
    email_from_address: str | None = None
    slack_webhook_url: str | None = None
    rotate_webhook_secret: bool = False
    ai_daily_request_limit: int | None = Field(default=None, ge=0, le=100000)
    ai_daily_token_limit: int | None = Field(default=None, ge=0, le=50000000)
    ai_monthly_budget_cents: int | None = Field(default=None, ge=0, le=10000000)
    filter_reject_threshold: int | None = Field(default=None, ge=-100, le=0)
    filter_auto_accept_threshold: int | None = Field(default=None, ge=10, le=100)


class BlockedRuleCreate(BaseModel):
    rule_type: Literal["sender", "domain"]
    pattern: str = Field(min_length=3, max_length=255)
    reason: str | None = Field(default=None, max_length=300)
