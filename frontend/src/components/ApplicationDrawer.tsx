"use client";

import { useEffect, useState } from "react";
import {
  X,
  FileText,
  Download,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Send,
  Edit3,
  ShieldAlert,
  EyeOff,
  Mail,
  Sparkles,
  Link2,
  ArrowUpRight,
  Upload,
} from "lucide-react";
import { api, ApplicationDetail } from "@/lib/api";
import { BlockChecklist, InjectionAlertBadge, ScorePill, StateBadge } from "./StatusBadge";

interface Props {
  applicationId: number | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function ApplicationDrawer({ applicationId, onClose, onUpdated }: Props) {
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<"evidence" | "thread" | "audit">("evidence");

  // Edit & Send state
  const [editMode, setEditMode] = useState(false);
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [approverName, setApproverName] = useState("Hiring Manager");
  const [sendRejectionMail, setSendRejectionMail] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // WAITING_FOR_CV helper
  const [cvText, setCvText] = useState("");
  const [cvFile, setCvFile] = useState<File | null>(null);

  // One-click links
  const [oneClickLinks, setOneClickLinks] = useState<{ approve_url: string; reject_url: string } | null>(null);

  useEffect(() => {
    if (!applicationId) return;
    let active = true;
    api
      .getApplication(applicationId)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        setDraftSubject(data.pre_drafted_subject || "");
        setDraftBody(data.pre_drafted_reply || "");
        setError(null);
        setEditMode(false);
        setOneClickLinks(null);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applicationId]);

  if (!applicationId) return null;

  async function handleDecision(action: "approve_and_send" | "edit_and_send" | "reject") {
    if (!detail) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.decideApplication(detail.id, {
        action,
        approver_name: approverName || "Hiring Manager",
        final_subject: action !== "reject" ? draftSubject : undefined,
        final_body: action !== "reject" ? draftBody : undefined,
        send_rejection_email: action === "reject" ? sendRejectionMail : false,
      });
      const fresh = await api.getApplication(detail.id);
      setDetail(fresh);
      setEditMode(false);
      onUpdated();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to submit decision");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePromote() {
    if (!detail) return;
    setSubmitting(true);
    try {
      await api.promoteApplication(detail.id);
      const fresh = await api.getApplication(detail.id);
      setDetail(fresh);
      onUpdated();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to promote candidate");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCvReply(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSubmitting(true);
    setError(null);
    try {
      const fd = new FormData();
      if (cvFile) fd.append("file", cvFile);
      if (cvText.trim()) fd.append("resume_text", cvText.trim());
      fd.append("body", "Hi! Thanks for the reminder — attaching my CV now.");
      await api.simulateCvReply(detail.id, fd);
      const fresh = await api.getApplication(detail.id);
      setDetail(fresh);
      setCvText("");
      setCvFile(null);
      onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to submit CV reply");
    } finally {
      setSubmitting(false);
    }
  }

  async function loadOneClickLinks() {
    if (!detail) return;
    try {
      const links = await api.getOneClickLinks(detail.id);
      setOneClickLinks(links);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not generate links");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="min-w-0 pr-4">
            {detail ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-bold text-slate-900">
                    {detail.sender_name || detail.sender_email}
                  </h2>
                  <ScorePill score={detail.overall_score} />
                  <StateBadge state={detail.current_state} />
                  {detail.pipeline_shadow_mode && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                      <EyeOff className="h-3 w-3" /> Shadow Mode
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {detail.sender_email} • {detail.pipeline_name} • Thread{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5">{detail.reply_to_token}</code>
                </p>
              </>
            ) : (
              <h2 className="text-lg font-bold text-slate-900">Candidate Dossier</h2>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading && <div className="py-16 text-center text-sm text-slate-500">Loading candidate dossier...</div>}
          {error && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          {detail && !loading && (
            <div className="space-y-5">
              {/* Alert & quick links bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <BlockChecklist
                    b1={detail.block1_passed}
                    b2={detail.block2_passed}
                    b3={detail.block3_passed}
                    state={detail.current_state}
                  />
                  {detail.prompt_injection_flagged && (
                    <InjectionAlertBadge notes={detail.prompt_injection_notes} />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {detail.has_resume && detail.resume_download_url && (
                    <a
                      href={detail.resume_download_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Original CV
                    </a>
                  )}
                  {detail.current_state === "BLOCK3_QA_SENT" && (
                    <a
                      href={`/qa/${detail.qa_form_token}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Candidate Q&amp;A Form
                    </a>
                  )}
                </div>
              </div>

              {detail.prompt_injection_flagged && (
                <div className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                  <div>
                    <p className="font-semibold">Prompt Injection Defense Triggered</p>
                    <p className="mt-0.5 text-xs text-rose-700">
                      {detail.prompt_injection_notes ||
                        "Untrusted document contained instruction-like text. Isolated in untrusted prompt delimiters; LLM has no email send tools."}
                    </p>
                  </div>
                </div>
              )}

              {/* Contextual Action Panel: WAITING_FOR_CV */}
              {detail.current_state === "WAITING_FOR_CV" && (
                <form
                  onSubmit={handleCvReply}
                  className="rounded-xl border border-orange-200 bg-orange-50/70 p-4 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-orange-900">
                    <Upload className="h-4 w-4" />
                    Missing-Document Recovery Active (1 Polite Auto-Reminder Sent)
                  </div>
                  <p className="text-xs text-orange-800">
                    Simulate the applicant replying to the reminder with their CV/document attached to watch Block 1 → Block 2 → Block 3 resume automatically:
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt"
                      onChange={(e) => setCvFile(e.target.files?.[0] || null)}
                      className="rounded-lg border border-orange-200 bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCvText(
                          `${detail.sender_name || "Daniel Brooks"}\nLocation: Remote (GMT+5)\nSenior Frontend Engineer with 4 years experience in React, TypeScript, Next.js, Tailwind CSS, and REST API / GraphQL platforms.\nStartup experience building SaaS apps and open-source portfolio.`
                        )
                      }
                      className="rounded-lg border border-orange-300 bg-white px-3 py-2 text-xs font-medium text-orange-900 hover:bg-orange-100"
                    >
                      Fill Sample Strong React CV
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={cvText}
                    onChange={(e) => setCvText(e.target.value)}
                    placeholder="Or paste sample CV text here if not uploading a file..."
                    className="w-full rounded-lg border border-orange-200 bg-white p-2.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={submitting || (!cvFile && !cvText.trim())}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {submitting ? "Resuming Pipeline..." : "Simulate Candidate CV Reply"}
                  </button>
                </form>
              )}

              {/* Contextual Action Panel: BLOCK2_BORDERLINE */}
              {detail.current_state === "BLOCK2_BORDERLINE" && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4">
                  <div>
                    <p className="text-sm font-semibold text-violet-900">Near-Miss in Borderline Safety Queue</p>
                    <p className="text-xs text-violet-700">
                      Scored {detail.block2_score}/100. Promote to send Block 3 Q&amp;A questions, or reject.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handlePromote}
                      disabled={submitting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      Promote to Block 3 Q&amp;A
                    </button>
                    <button
                      onClick={() => handleDecision("reject")}
                      disabled={submitting}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}

              {/* Contextual Action Panel: AWAITING_HUMAN_APPROVAL */}
              {detail.current_state === "AWAITING_HUMAN_APPROVAL" && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                      <Sparkles className="h-4 w-4 text-emerald-600" />
                      Final Gate — Pre-Drafted Reply Ready to Auto-Send
                    </div>
                    <button
                      type="button"
                      onClick={loadOneClickLinks}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Generate 1-Click Slack/Digest Links
                    </button>
                  </div>

                  {oneClickLinks && (
                    <div className="rounded-lg border border-emerald-200 bg-white p-3 text-xs space-y-1">
                      <p className="font-semibold text-slate-700">Signed 1-Click Approval Links (Value Add #2):</p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <a
                          href={oneClickLinks.approve_url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700"
                        >
                          Test 1-Click Approve URL
                        </a>
                        <a
                          href={oneClickLinks.reject_url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-700"
                        >
                          Test 1-Click Reject URL
                        </a>
                      </div>
                    </div>
                  )}

                  {editMode ? (
                    <div className="space-y-2.5">
                      <div>
                        <label className="block text-xs font-medium text-slate-600">Approver Name</label>
                        <input
                          value={approverName}
                          onChange={(e) => setApproverName(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600">Email Subject</label>
                        <input
                          value={draftSubject}
                          onChange={(e) => setDraftSubject(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600">Email Body</label>
                        <textarea
                          rows={7}
                          value={draftBody}
                          onChange={(e) => setDraftBody(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm font-mono"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-sm">
                      <p className="text-xs font-semibold text-slate-500">Subject: {draftSubject}</p>
                      <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700">
                        {draftBody}
                      </pre>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="flex items-center gap-2 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={sendRejectionMail}
                        onChange={(e) => setSendRejectionMail(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Send polite decline email if rejected
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => handleDecision(editMode ? "edit_and_send" : "approve_and_send")}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {editMode ? "Save & Send Final Mail" : "Approve & Send"}
                      </button>
                      <button
                        onClick={() => setEditMode(!editMode)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {editMode ? "Cancel Edit" : "Edit & Send"}
                      </button>
                      <button
                        onClick={() => handleDecision("reject")}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Sub-tabs inside Drawer */}
              <div className="flex gap-1 border-b border-slate-200">
                {(
                  [
                    ["evidence", "3-Block Evidence & Quotes"],
                    ["thread", `Email Thread (${detail.messages.length})`],
                    ["audit", `Audit Log (${detail.approval_logs.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setActiveSection(key)}
                    className={`border-b-2 px-4 py-2 text-xs font-semibold transition-colors ${
                      activeSection === key
                        ? "border-indigo-600 text-indigo-700"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* SECTION 1: 3-BLOCK EVIDENCE */}
              {activeSection === "evidence" && (
                <div className="space-y-4">
                  {/* Evidence Highlight Card */}
                  {detail.evidence_highlights.length > 0 && (
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800">
                        10-Second Evidence Highlights (Verbatim Quotes)
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-sm text-slate-800">
                        {detail.evidence_highlights.map((q, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                            <span>&ldquo;{q}&rdquo;</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Block 1 */}
                  {detail.screening && (
                    <div className="rounded-xl border border-slate-200 p-4">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                          <FileText className="h-4 w-4 text-blue-600" />
                          Block 1 — Parsed Document Profile
                        </h3>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          Extractor: {detail.screening.block1_extraction_method || "n/a"}
                        </span>
                      </div>
                      <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                        <div>
                          <span className="text-slate-500">Experience:</span>{" "}
                          <strong className="text-slate-800">
                            {detail.screening.block1_profile.years_experience ?? 0} yrs
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Location:</span>{" "}
                          <strong className="text-slate-800">
                            {detail.screening.block1_profile.location || "Not specified"}
                          </strong>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-slate-500">Skills:</span>{" "}
                          <div className="mt-1 flex flex-wrap gap-1">
                            {(detail.screening.block1_profile.skills || []).map((sk) => (
                              <span
                                key={sk}
                                className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700"
                              >
                                {sk}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Block 2 */}
                  {detail.screening?.block2_details && (
                    <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900">
                          Block 2 — Company Criteria Gate ({detail.screening.block2_score ?? 0}/100)
                        </h3>
                        <div className="flex items-center gap-2">
                          {detail.screening.block2_details.blind_screening_applied && (
                            <span className="rounded bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">
                              Blind Screening (PII Redacted)
                            </span>
                          )}
                          <span className="text-xs font-semibold text-slate-700">
                            {detail.screening.block2_status}
                          </span>
                        </div>
                      </div>
                      {detail.screening.block2_details.reasoning && (
                        <p className="text-xs text-slate-600">{detail.screening.block2_details.reasoning}</p>
                      )}

                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold uppercase text-slate-500">Must-Haves</p>
                        {(detail.screening.block2_details.must_have_results || []).map((m, i) => (
                          <div key={i} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                            <div className="flex items-center gap-1.5 font-medium">
                              {m.met ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-rose-500" />
                              )}
                              <span>{m.criterion}</span>
                            </div>
                            {m.quote && (
                              <p className="mt-1 pl-5 text-[11px] italic text-slate-500">&ldquo;{m.quote}&rdquo;</p>
                            )}
                          </div>
                        ))}
                      </div>

                      {(detail.screening.block2_details.nice_to_have_results || []).length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-bold uppercase text-slate-500">Nice-to-Haves</p>
                          <div className="flex flex-wrap gap-1.5">
                            {(detail.screening.block2_details.nice_to_have_results || []).map((n, i) => (
                              <span
                                key={i}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs ${
                                  n.met ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {n.met ? "✓" : "–"} {n.criterion}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {(detail.screening.block2_details.deal_breaker_hits || []).length > 0 && (
                        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                          <strong>Deal-Breaker Triggered:</strong>{" "}
                          {detail.screening.block2_details.deal_breaker_hits!.map((d) => d.criterion).join(", ")}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Block 3 */}
                  {detail.screening?.block3_evaluation?.question_scores && (
                    <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900">
                          Block 3 — Automated Q&amp;A Evaluation ({detail.screening.block3_score ?? 0}/100)
                        </h3>
                        <span className="text-xs font-semibold text-emerald-700">
                          {detail.screening.block3_status}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {detail.screening.block3_evaluation.question_scores.map((qs) => (
                          <div key={qs.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold text-slate-800">{qs.question}</p>
                              <span
                                className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
                                  qs.signal === "green"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : qs.signal === "yellow"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-rose-100 text-rose-800"
                                }`}
                              >
                                {qs.score}/100
                              </span>
                            </div>
                            <p className="mt-1.5 text-slate-700">{qs.answer_excerpt || "(No answer)"}</p>
                            <p className="mt-1 text-[11px] text-slate-500">{qs.feedback}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SECTION 2: EMAIL THREAD */}
              {activeSection === "thread" && (
                <div className="space-y-3">
                  {detail.messages.map((m) => {
                    const isShadow = m.direction === "shadow_outbound";
                    const isOut = m.direction === "outbound";
                    return (
                      <div
                        key={m.id}
                        className={`rounded-xl border p-4 text-xs ${
                          isShadow
                            ? "border-dashed border-indigo-300 bg-indigo-50/50"
                            : isOut
                            ? "border-emerald-200 bg-emerald-50/30"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold text-slate-800">
                            <Mail className="h-3.5 w-3.5 text-slate-500" />
                            <span>
                              {isShadow
                                ? "SHADOW MODE — What AI Would Have Sent"
                                : isOut
                                ? `Outbound (${m.message_type})`
                                : `Inbound (${m.message_type})`}
                            </span>
                          </div>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                            {m.delivery_status} • {new Date(m.created_at).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          From: {m.sender} → To: {m.recipient}
                          {m.reply_to ? ` • Reply-To: ${m.reply_to}` : ""}
                        </p>
                        {m.subject && <p className="mt-1.5 font-semibold text-slate-900">{m.subject}</p>}
                        {Boolean(m.headers_json?.["X-Delivery-Error"]) && (
                          <p className="mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
                            Delivery error: {String(m.headers_json["X-Delivery-Error"])}
                          </p>
                        )}
                        <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed text-slate-700">
                          {m.raw_body}
                        </pre>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SECTION 3: AUDIT LOG */}
              {activeSection === "audit" && (
                <div className="space-y-2.5">
                  {detail.approval_logs.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">No human approval actions recorded yet.</p>
                  ) : (
                    detail.approval_logs.map((log) => (
                      <div key={log.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold uppercase text-slate-900">{log.action.replace(/_/g, " ")}</span>
                          <span className="text-slate-500">{new Date(log.created_at).toLocaleString()}</span>
                        </div>
                        <p className="mt-1 text-slate-600">
                          Approver: <strong>{log.approver_name}</strong> ({log.approver_channel}) • Draft Edited:{" "}
                          {log.draft_edited ? "Yes" : "No"} • Delivery: <strong>{log.delivery_status}</strong>
                        </p>
                        {log.notes && <p className="mt-1 text-slate-500">{log.notes}</p>}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
