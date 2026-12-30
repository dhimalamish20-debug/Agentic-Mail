const CONFIGURED_API_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  ""
)
  .trim()
  .replace(/\/$/, "");

export function getApiBaseUrl(): string {
  if (CONFIGURED_API_URL) {
    return CONFIGURED_API_URL;
  }
  // Safe fallback for local development only — never silently call localhost from a live production host
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "http://localhost:8000";
    }
    return "";
  }
  return process.env.NODE_ENV === "production" ? "" : "http://localhost:8000";
}

export const API_BASE = getApiBaseUrl();

const TOKEN_STORAGE_KEY = "agentic_mail_access_token";

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setAuthToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: "admin" | "reviewer" | string;
  is_active: boolean;
  created_at: string;
  last_login_at?: string | null;
}

export interface TeamInvite {
  id: number;
  email: string;
  role: string;
  token: string;
  invite_url: string;
  used: boolean;
  expires_at: string;
  created_at: string;
}

export interface SecuritySettings {
  llm_provider: string;
  active_llm_provider: string;
  gemini_configured: boolean;
  openai_configured: boolean;
  brevo_configured?: boolean;
  resend_configured?: boolean;
  active_email_provider?: string;
  email_from_address?: string;
  slack_configured: boolean;
  webhook_secret: string;
  webhook_header_name: string;
  ai_daily_request_limit?: number;
  ai_daily_token_limit?: number;
  ai_monthly_budget_cents?: number;
  filter_reject_threshold?: number;
  filter_auto_accept_threshold?: number;
}

export interface BlockedRule {
  id: number;
  rule_type: "sender" | "domain";
  pattern: string;
  reason?: string | null;
  created_at: string;
}

export interface FilterMetrics {
  total_emails_received: number;
  rejected_before_ai: number;
  duplicates_ignored: number;
  rate_limited: number;
  accepted_without_ai: number;
  sent_for_ai_classification: number;
  cache_hits: number;
  ai_requests_avoided: number;
  ai_requests_used: number;
  ai_requests_used_total: number;
  remaining_daily_ai_budget: number;
  daily_ai_request_limit: number;
  tokens_used_today: number;
  daily_token_limit: number;
  monthly_cost_cents: number;
  monthly_budget_cents: number;
  requests_blocked_budget: number;
  emails_waiting_for_ai: number;
  spam_detection_rate: number;
  circuit_open: boolean;
  provider: string;
}

export interface Block2Criteria {
  must_haves: string[];
  nice_to_haves: string[];
  deal_breakers: string[];
  minimum_experience_years: number;
  education_requirements?: string | null;
  pass_threshold: number;
  borderline_threshold: number;
  blind_screening: boolean;
}

export interface Block3Question {
  id: string;
  question: string;
  expected_criteria: string;
}

export interface Pipeline {
  id: number;
  name: string;
  category: "hiring" | "client" | "vendor" | "partnership" | "custom";
  description?: string | null;
  intake_email: string;
  trigger_keywords: string[];
  require_document: boolean;
  required_doc_type: string;
  allow_portfolio_link: boolean;
  block2_criteria: Block2Criteria;
  block3_questions: Block3Question[];
  qa_pass_threshold: number;
  approval_email_subject: string;
  approval_email_template: string;
  rejection_email_template: string;
  calendar_booking_link?: string | null;
  shadow_mode: boolean;
  auto_reject_fails: boolean;
  data_retention_days: number;
  slack_webhook_url?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at?: string | null;
  application_count: number;
  awaiting_approval_count: number;
}

export interface GateTemplate {
  template_id: string;
  label: string;
  tagline: string;
  category: string;
  payload: Omit<Pipeline, "id" | "created_at" | "updated_at" | "application_count" | "awaiting_approval_count" | "is_active">;
}

export interface ApplicationSummary {
  id: number;
  pipeline_id: number;
  pipeline_name: string;
  pipeline_shadow_mode: boolean;
  sender_name?: string | null;
  sender_email: string;
  subject?: string | null;
  current_state: string;
  thread_id: string;
  reply_to_token: string;
  qa_form_token: string;
  overall_score?: number | null;
  block1_passed: boolean;
  block2_passed: boolean;
  block3_passed: boolean;
  reminder_count: number;
  ai_outbound_count: number;
  prompt_injection_flagged: boolean;
  prompt_injection_notes?: string | null;
  resume_filename?: string | null;
  has_resume: boolean;
  resume_download_url?: string | null;
  pre_drafted_subject?: string | null;
  pre_drafted_reply?: string | null;
  evidence_highlights: string[];
  block2_score?: number | null;
  block3_score?: number | null;
  shadow_draft_count: number;
  is_anonymized: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface EmailMessage {
  id: number;
  application_id: number;
  direction: "inbound" | "outbound" | "shadow_outbound";
  message_type: string;
  sender: string;
  recipient: string;
  reply_to?: string | null;
  subject?: string | null;
  raw_body?: string | null;
  rfc_message_id?: string | null;
  in_reply_to?: string | null;
  headers_json: Record<string, unknown>;
  attachments_json: Array<{ filename: string; size_bytes?: number }>;
  delivery_status: string;
  created_at: string;
}

export interface ScreeningData {
  id: number;
  application_id: number;
  block1_extraction_method?: string | null;
  block1_profile: {
    full_name?: string;
    email?: string;
    phone?: string | null;
    years_experience?: number;
    skills?: string[];
    education?: string | null;
    location?: string | null;
    links?: string[];
    summary_3_lines?: string[];
  };
  block2_score?: number | null;
  block2_status?: string | null;
  block2_details: {
    must_have_results?: Array<{ criterion: string; met: boolean; quote?: string | null }>;
    nice_to_have_results?: Array<{ criterion: string; met: boolean; quote?: string | null }>;
    deal_breaker_hits?: Array<{ criterion: string; triggered: boolean; quote?: string | null }>;
    evidence_quotes?: string[];
    reasoning?: string;
    blind_screening_applied?: boolean;
  };
  qa_variant_id?: string | null;
  qa_variant_label?: string | null;
  block3_score?: number | null;
  block3_status?: string | null;
  block3_answers: Record<string, string>;
  block3_evaluation: {
    overall_qa_score?: number;
    status?: string;
    qa_variant_id?: string;
    qa_variant_label?: string;
    question_scores?: Array<{
      id: string;
      question: string;
      answer_excerpt: string;
      score: number;
      signal: "green" | "yellow" | "red";
      concepts_matched?: string[];
      feedback: string;
    }>;
    green_signals?: string[];
    red_signals?: string[];
    qa_quotes?: string[];
  };
  evidence_highlights: string[];
  model_tiers_used: Record<string, string>;
}

export interface ApprovalLog {
  id: number;
  application_id: number;
  action: string;
  approver_name: string;
  approver_channel: string;
  draft_edited: boolean;
  final_subject?: string | null;
  final_body?: string | null;
  delivery_status: string;
  notes?: string | null;
  created_at: string;
}

export interface ApplicationDetail extends ApplicationSummary {
  messages: EmailMessage[];
  screening?: ScreeningData | null;
  approval_logs: ApprovalLog[];
  qa_form_url: string;
  calendar_booking_link?: string | null;
}

export interface AnalyticsSummary {
  total_applications: number;
  counts: {
    awaiting_approval: number;
    in_progress: number;
    borderline: number;
    screened_out: number;
    approved_and_sent: number;
  };
  by_state: Record<string, number>;
  average_score: number;
  prompt_injections_blocked: number;
  shadow_mode_drafts: number;
  live_emails_sent: number;
  time_saved_hours: number;
  filter_metrics?: FilterMetrics;
}

export interface MailboxEvent {
  timestamp: string;
  sender_email: string;
  subject: string;
  attachments: number;
  status: string;
  current_state?: string | null;
  application_id?: number | null;
  reason?: string | null;
}

export interface MailboxStatus {
  enabled: boolean;
  running: boolean;
  connected: boolean;
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
  email_user: string;
  poll_seconds: number;
  last_poll_at?: string | null;
  last_error?: string | null;
  processed_count: number;
  ignored_count: number;
  recent_events: MailboxEvent[];
}

export interface SystemStatus {
  llm_provider: string;
  llm_fast_model: string;
  llm_reasoning_model: string;
  email_provider: string;
  inbound_domain: string;
  max_ai_outbound_per_thread: number;
  slack_configured: boolean;
  webhook_endpoints: Record<string, string>;
  pipeline_count: number;
  application_count: number;
  mailbox?: MailboxStatus;
}

export interface DigestPreview {
  subject: string;
  count: number;
  items: Array<{
    application_id: number;
    sender_name: string;
    sender_email: string;
    pipeline_name: string;
    overall_score: number | null;
    evidence_highlights: string[];
    approve_url: string;
    reject_url: string;
  }>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new Error(
      "Backend API URL is not configured. Set NEXT_PUBLIC_API_URL in Vercel Environment Variables to your Render backend URL and redeploy."
    );
  }
  const token = getAuthToken();
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (res.status === 401) {
    setAuthToken(null);
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      // ignore parse error
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Invite-only Auth & Team Security
  getAuthStatus: () => request<{ initialized: boolean; invite_only: boolean }>("/auth/status"),
  setupFounder: (payload: { full_name: string; email: string; password: string }) =>
    request<{ access_token: string; user: AuthUser }>("/auth/setup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    request<{ access_token: string; user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getMe: () => request<AuthUser>("/auth/me"),
  verifyInvite: (inviteToken: string) =>
    request<{ email: string; role: string; expires_at: string }>(`/auth/invites/verify/${inviteToken}`),
  acceptInvite: (payload: { token: string; full_name: string; password: string }) =>
    request<{ access_token: string; user: AuthUser }>("/auth/accept-invite", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listUsers: () => request<AuthUser[]>("/auth/users"),
  toggleUserActive: (userId: number) =>
    request<AuthUser>(`/auth/users/${userId}/toggle-active`, { method: "POST" }),
  listInvites: () => request<TeamInvite[]>("/auth/invites"),
  createInvite: (payload: { email: string; role: "admin" | "reviewer" }) =>
    request<TeamInvite>("/auth/invites", { method: "POST", body: JSON.stringify(payload) }),
  getSecuritySettings: () => request<SecuritySettings>("/settings/security"),
  updateAISettings: (payload: {
    llm_provider: "auto" | "gemini" | "openai" | "local";
    gemini_api_key?: string;
    openai_api_key?: string;
    brevo_api_key?: string;
    resend_api_key?: string;
    email_from_address?: string;
    slack_webhook_url?: string;
    rotate_webhook_secret?: boolean;
    ai_daily_request_limit?: number;
    ai_daily_token_limit?: number;
    ai_monthly_budget_cents?: number;
    filter_reject_threshold?: number;
    filter_auto_accept_threshold?: number;
  }) =>
    request<{
      message: string;
      active_llm_provider: string;
      gemini_configured: boolean;
      openai_configured: boolean;
      webhook_secret: string;
    }>("/settings/ai", { method: "POST", body: JSON.stringify(payload) }),
  getFilterMetrics: () => request<FilterMetrics>("/analytics/filter-metrics"),
  processPendingBudgetEmails: (limit = 25) =>
    request<{ processed: number; rejected_by_ai: number; still_waiting_for_ai: number }>(
      `/ai-budget/process-pending?limit=${limit}`,
      { method: "POST" }
    ),
  listBlockedRules: () => request<BlockedRule[]>("/filter/blocked-rules"),
  createBlockedRule: (payload: { rule_type: "sender" | "domain"; pattern: string; reason?: string }) =>
    request<BlockedRule>("/filter/blocked-rules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteBlockedRule: (id: number) =>
    request<{ message: string; id: number }>(`/filter/blocked-rules/${id}`, { method: "DELETE" }),
  getSystemStatus: () => request<SystemStatus>("/system/status"),
  getAnalytics: () => request<AnalyticsSummary>("/analytics/summary"),
  getTemplates: () => request<GateTemplate[]>("/templates"),
  instantiateTemplate: (templateId: string) =>
    request<Pipeline>(`/templates/${templateId}/instantiate`, { method: "POST" }),
  seedDemo: () => request<{ message: string }>("/demo/seed", { method: "POST" }),

  listPipelines: () => request<Pipeline[]>("/pipelines"),
  createPipeline: (payload: Record<string, unknown>) =>
    request<Pipeline>("/pipelines", { method: "POST", body: JSON.stringify(payload) }),
  updatePipeline: (id: number, payload: Record<string, unknown>) =>
    request<Pipeline>(`/pipelines/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deletePipeline: (id: number) =>
    request<{ message: string }>(`/pipelines/${id}`, { method: "DELETE" }),

  listApplications: (params?: { tab?: string; pipeline_id?: number; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.tab) qs.set("tab", params.tab);
    if (params?.pipeline_id) qs.set("pipeline_id", String(params.pipeline_id));
    if (params?.search) qs.set("search", params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ApplicationSummary[]>(`/applications${suffix}`);
  },
  getApplication: (id: number) => request<ApplicationDetail>(`/applications/${id}`),
  decideApplication: (
    id: number,
    payload: {
      action: "approve_and_send" | "edit_and_send" | "reject";
      approver_name?: string;
      final_subject?: string;
      final_body?: string;
      send_rejection_email?: boolean;
      notes?: string;
    }
  ) =>
    request<ApprovalLog>(`/applications/${id}/decision`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  promoteApplication: (id: number) =>
    request<{ application_id: number; new_state: string }>(`/applications/${id}/promote`, {
      method: "POST",
    }),
  simulateCvReply: (id: number, formData: FormData) =>
    request<Record<string, unknown>>(`/applications/${id}/simulate-cv-reply`, {
      method: "POST",
      body: formData,
    }),
  getOneClickLinks: (id: number) =>
    request<{ approve_url: string; reject_url: string }>(`/applications/${id}/one-click-links`, {
      method: "POST",
    }),

  simulateInboundEmail: (formData: FormData) =>
    request<Record<string, unknown>>("/webhooks/simulate", {
      method: "POST",
      body: formData,
    }),

  getAuditLogs: () => request<ApprovalLog[]>("/audit-logs"),
  getDigestPreview: () => request<DigestPreview>("/digest/preview"),
  runGdprCleanup: (forceAllRejected = false) =>
    request<{ records_anonymized: number; files_deleted: number }>(
      `/compliance/gdpr-cleanup?force_all_rejected=${forceAllRejected}`,
      { method: "POST" }
    ),

  getPublicQA: (token: string) =>
    request<{
      application_id: number;
      pipeline_name: string;
      sender_name?: string | null;
      current_state: string;
      already_submitted: boolean;
      qa_variant_id?: string | null;
      qa_variant_label?: string | null;
      questions: Block3Question[];
    }>(`/qa/${token}`),
  submitPublicQA: (token: string, answers: Record<string, string>) =>
    request<{ message: string; current_state: string }>(`/qa/${token}/submit`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    }),

  getMailboxStatus: () => request<MailboxStatus>("/mailbox/status"),
  configureMailbox: (payload: {
    provider: "gmail" | "outlook" | "custom";
    email_user: string;
    app_password: string;
    imap_host?: string;
    imap_port?: number;
    smtp_host?: string;
    smtp_port?: number;
    poll_seconds?: number;
    only_new_from_now?: boolean;
    update_pipelines_intake_email?: boolean;
    from_name?: string;
  }) =>
    request<{ message: string; updated_pipelines: number; status: MailboxStatus }>(
      "/mailbox/configure",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  syncMailboxNow: (includeTodayUnseen = true) =>
    request<{
      status: string;
      processed: number;
      ignored: number;
      events: MailboxEvent[];
      error?: string;
      status_snapshot: MailboxStatus;
    }>(`/mailbox/sync-now?include_today_unseen=${includeTodayUnseen}`, { method: "POST" }),
  disconnectMailbox: () =>
    request<{ message: string; status: MailboxStatus }>("/mailbox/disconnect", { method: "POST" }),

  resumeDownloadUrl: (applicationId: number) => {
    const baseUrl = getApiBaseUrl();
    return baseUrl ? `${baseUrl}/applications/${applicationId}/resume` : "";
  },
};
