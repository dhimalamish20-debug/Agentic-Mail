"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  EyeOff,
  FileText,
  Inbox,
  Link2,
  Mail,
  Search,
  Send,
  ShieldAlert,
  Upload,
  XCircle,
} from "lucide-react";
import { api, ApplicationDetail, ApplicationSummary, Pipeline } from "@/lib/api";
import { BlockChecklist, InjectionAlertBadge, ScorePill, StateBadge } from "./StatusBadge";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SkeletonRows,
  Surface,
  Textarea,
} from "./ui/Primitives";

type QueueScope = "approval" | "in_progress" | "archive";
type ArchiveSubFilter = "all" | "borderline" | "approved" | "rejected";

interface Props {
  applications: ApplicationSummary[];
  pipelines: Pipeline[];
  loading: boolean;
  initialSelectedId?: number | null;
  onUpdated: () => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
  onOpenSimulator: () => void;
}

export function ApprovalWorkspace({
  applications,
  pipelines,
  loading,
  initialSelectedId,
  onUpdated,
  onToast,
  onOpenSimulator,
}: Props) {
  const [scope, setScope] = useState<QueueScope>(() => {
    if (!initialSelectedId) return "approval";
    const match = applications.find((a) => a.id === initialSelectedId);
    if (!match || match.current_state === "AWAITING_HUMAN_APPROVAL") return "approval";
    if (
      ["RECEIVED", "WAITING_FOR_CV", "BLOCK1_PARSED", "BLOCK2_PASSED", "BLOCK3_QA_SENT", "BLOCK3_QA_PASSED"].includes(
        match.current_state
      )
    ) {
      return "in_progress";
    }
    return "archive";
  });
  const [archiveFilter, setArchiveFilter] = useState<ArchiveSubFilter>("all");
  const [pipelineFilter, setPipelineFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId ?? null);
  const [mobileShowDetail, setMobileShowDetail] = useState(Boolean(initialSelectedId));

  // Detail state
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [detailTab, setDetailTab] = useState<"analysis" | "thread" | "audit">("analysis");

  // Decision & Edit state
  const [editMode, setEditMode] = useState(false);
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Reject confirmation modal
  const [rejectOpen, setRejectOpen] = useState(false);
  const [sendRejectionEmail, setSendRejectionEmail] = useState(false);

  // Waiting-for-CV simulation state
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [cvText, setCvText] = useState("");

  // 1-Click signed links
  const [oneClickLinks, setOneClickLinks] = useState<{ approve_url: string; reject_url: string } | null>(null);

  const scopedLists = useMemo(() => {
    const base = applications.filter((a) => {
      if (pipelineFilter && String(a.pipeline_id) !== pipelineFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hit =
          (a.sender_name || "").toLowerCase().includes(q) ||
          a.sender_email.toLowerCase().includes(q) ||
          (a.subject || "").toLowerCase().includes(q) ||
          a.pipeline_name.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    const approval = base.filter((a) => a.current_state === "AWAITING_HUMAN_APPROVAL");
    const inProgress = base.filter((a) =>
      ["RECEIVED", "WAITING_FOR_CV", "BLOCK1_PARSED", "BLOCK2_PASSED", "BLOCK3_QA_SENT", "BLOCK3_QA_PASSED"].includes(
        a.current_state
      )
    );
    const archiveAll = base.filter((a) =>
      [
        "BLOCK2_BORDERLINE",
        "BLOCK2_REJECTED",
        "BLOCK3_REJECTED",
        "HUMAN_REJECTED",
        "APPROVED_AND_SENT",
        "IGNORED_SPAM",
      ].includes(a.current_state)
    );

    const archive = archiveAll.filter((a) => {
      if (archiveFilter === "borderline") return a.current_state === "BLOCK2_BORDERLINE";
      if (archiveFilter === "approved") return a.current_state === "APPROVED_AND_SENT";
      if (archiveFilter === "rejected")
        return ["BLOCK2_REJECTED", "BLOCK3_REJECTED", "HUMAN_REJECTED"].includes(a.current_state);
      return true;
    });

    return { approval, inProgress, archive, archiveAll };
  }, [applications, pipelineFilter, search, archiveFilter]);

  const visibleItems =
    scope === "approval"
      ? scopedLists.approval
      : scope === "in_progress"
      ? scopedLists.inProgress
      : scopedLists.archive;

  // Derive active selection purely (avoids cascading setState in effects)
  const activeSelectedId =
    selectedId && visibleItems.some((i) => i.id === selectedId)
      ? selectedId
      : visibleItems[0]?.id ?? null;

  const activeDetail = detail && detail.id === activeSelectedId ? detail : null;
  const detailLoading = Boolean(activeSelectedId && !activeDetail);

  // Fetch full ApplicationDetail for activeSelectedId
  useEffect(() => {
    if (!activeSelectedId) return;
    let cancelled = false;
    api
      .getApplication(activeSelectedId)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setDraftSubject(data.pre_drafted_subject || "");
        setDraftBody(data.pre_drafted_reply || "");
        setEditMode(false);
        setOneClickLinks(null);
      })
      .catch((e) => {
        if (!cancelled) onToast("error", e.message || "Failed to load application details");
      });
    return () => {
      cancelled = true;
    };
  }, [activeSelectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard J/K navigation for rapid Superhuman-style triage
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (visibleItems.length === 0) return;
      const idx = visibleItems.findIndex((i) => i.id === activeSelectedId);
      if (e.key === "j" && idx < visibleItems.length - 1) {
        setSelectedId(visibleItems[idx + 1].id);
      } else if (e.key === "k" && idx > 0) {
        setSelectedId(visibleItems[idx - 1].id);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visibleItems, activeSelectedId]);

  async function reloadSelected(id: number) {
    const fresh = await api.getApplication(id);
    setDetail(fresh);
    setDraftSubject(fresh.pre_drafted_subject || "");
    setDraftBody(fresh.pre_drafted_reply || "");
  }

  async function handleDecision(action: "approve_and_send" | "edit_and_send" | "reject") {
    if (!detail) return;
    setSubmitting(true);
    try {
      const log = await api.decideApplication(detail.id, {
        action,
        final_subject: action !== "reject" ? draftSubject : undefined,
        final_body: action !== "reject" ? draftBody : undefined,
        send_rejection_email: action === "reject" ? sendRejectionEmail : false,
      });
      setRejectOpen(false);
      setEditMode(false);
      onToast(
        "success",
        action === "reject"
          ? `Rejected ${detail.sender_name || detail.sender_email} and recorded in audit log.`
          : `Approved ${detail.sender_name || detail.sender_email} — final reply sent (${log.delivery_status}).`
      );
      await reloadSelected(detail.id);
      onUpdated();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Action failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePromote() {
    if (!detail) return;
    setSubmitting(true);
    try {
      const res = await api.promoteApplication(detail.id);
      onToast("success", `Promoted ${detail.sender_name || detail.sender_email} → ${res.new_state}.`);
      await reloadSelected(detail.id);
      onUpdated();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Failed to promote candidate");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCvReply(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSubmitting(true);
    try {
      const fd = new FormData();
      if (cvFile) fd.append("file", cvFile);
      if (cvText.trim()) fd.append("resume_text", cvText.trim());
      fd.append("body", "Attaching my CV as requested.");
      await api.simulateCvReply(detail.id, fd);
      setCvFile(null);
      setCvText("");
      onToast("success", "CV attached — pipeline resumed automatically.");
      await reloadSelected(detail.id);
      onUpdated();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to submit CV reply");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoadOneClickLinks() {
    if (!detail) return;
    try {
      const links = await api.getOneClickLinks(detail.id);
      setOneClickLinks(links);
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Could not generate 1-click links");
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approval Queue"
        description="Review AI-screened candidates, verify verbatim evidence, and approve final replies with one click."
        actions={
          <span className="hidden rounded-md border border-[#e6e6e2] bg-white px-2.5 py-1 text-[11px] text-[#7a7a73] lg:inline-flex">
            Shortcuts: <kbd className="mx-1 font-mono font-semibold text-[#141413]">J</kbd> /{" "}
            <kbd className="ml-1 font-mono font-semibold text-[#141413]">K</kbd> to navigate
          </span>
        }
      />

      {/* Unified Queue Toolbar */}
      <Surface className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 3 Primary Scopes */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#f2f2ef] p-1">
            {(
              [
                ["approval", "Awaiting Approval", scopedLists.approval.length],
                ["in_progress", "In Progress", scopedLists.inProgress.length],
                ["archive", "Archive & Borderline", scopedLists.archiveAll.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                onClick={() => {
                  setScope(key);
                  setMobileShowDetail(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  scope === key
                    ? "bg-white text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-[#575752] hover:text-[#141413]"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded px-1.5 py-0.2 font-mono text-[10.5px] tabular-nums ${
                    key === "approval" && count > 0
                      ? "bg-[#fef3c7] font-semibold text-[#92400e]"
                      : "bg-[#efefec] text-[#575752]"
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>

          {/* Search & Pipeline Filter */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-initial">
            <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-initial">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8a8a83]" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sender, subject..."
                className="h-8 pl-8 text-[12px]"
              />
            </div>
            <Select
              value={pipelineFilter}
              onChange={(e) => setPipelineFilter(e.target.value)}
              className="h-8 w-auto min-w-[150px] text-[12px]"
            >
              <option value="">All Pipelines</option>
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Archive sub-filters */}
        {scope === "archive" && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#efefec] pt-2.5">
            {(
              [
                ["all", `All (${scopedLists.archiveAll.length})`],
                [
                  "borderline",
                  `Borderline / Maybe (${
                    scopedLists.archiveAll.filter((a) => a.current_state === "BLOCK2_BORDERLINE").length
                  })`,
                ],
                [
                  "approved",
                  `Approved & Sent (${
                    scopedLists.archiveAll.filter((a) => a.current_state === "APPROVED_AND_SENT").length
                  })`,
                ],
                [
                  "rejected",
                  `Screened Out (${
                    scopedLists.archiveAll.filter((a) =>
                      ["BLOCK2_REJECTED", "BLOCK3_REJECTED", "HUMAN_REJECTED"].includes(a.current_state)
                    ).length
                  })`,
                ],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setArchiveFilter(k)}
                className={`rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  archiveFilter === k
                    ? "border-[#141413] bg-[#141413] text-white"
                    : "border-[#e6e6e2] bg-white text-[#575752] hover:bg-[#f7f7f5]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        )}
      </Surface>

      {/* Split-View Workspace */}
      {loading && applications.length === 0 ? (
        <SkeletonRows count={5} />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title={
            scope === "approval"
              ? "Approval queue is clear"
              : scope === "in_progress"
              ? "No candidates currently in progress"
              : "No archived applications match"
          }
          description={
            scope === "approval"
              ? "Only applicants who clear Block 1 (CV), Block 2 (Criteria), and Block 3 (Q&A) appear here for your final sign-off."
              : "Incoming emails and active Q&A follow-ups will appear here automatically."
          }
          action={
            <Button variant="secondary" onClick={onOpenSimulator}>
              Test in Email Simulator
            </Button>
          }
        />
      ) : (
        <Surface className="overflow-hidden">
          <div className="grid min-h-[620px] lg:grid-cols-12">
            {/* LEFT PANE: Queue List */}
            <div
              className={`border-r border-[#e6e6e2] lg:col-span-4 lg:block ${
                mobileShowDetail ? "hidden" : "block"
              }`}
            >
              <div className="max-h-[760px] divide-y divide-[#efefec] overflow-y-auto">
                {visibleItems.map((item) => {
                  const isSelected = item.id === activeSelectedId;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setSelectedId(item.id);
                        setMobileShowDetail(true);
                      }}
                      className={`block w-full border-l-2 px-4 py-3.5 text-left transition-colors ${
                        isSelected
                          ? "border-l-[#141413] bg-[#f7f7f5]"
                          : "border-l-transparent bg-white hover:bg-[#fbfbfa]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-[#141413]">
                              {item.sender_name || item.sender_email}
                            </span>
                            {item.prompt_injection_flagged && (
                              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#b91c1c]" />
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-[#575752]">
                            {item.subject || item.sender_email}
                          </p>
                        </div>
                        <ScorePill score={item.overall_score} />
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <BlockChecklist
                          b1={item.block1_passed}
                          b2={item.block2_passed}
                          b3={item.block3_passed}
                          state={item.current_state}
                          compact
                        />
                        <span className="font-mono text-[10.5px] text-[#8a8a83] tabular-nums">
                          {new Date(item.created_at).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#8a8a83]">
                        <span className="truncate">{item.pipeline_name}</span>
                        {item.shadow_draft_count > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[#5b21b6]">
                            <EyeOff className="h-3 w-3" /> {item.shadow_draft_count} shadow
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT PANE: Decision & Dossier Workspace */}
            <div
              className={`flex flex-col bg-white lg:col-span-8 lg:flex ${
                mobileShowDetail ? "flex" : "hidden"
              }`}
            >
              {detailLoading || !activeDetail || !detail ? (
                <div className="flex flex-1 items-center justify-center p-12 text-[13px] text-[#8a8a83]">
                  {detailLoading ? "Loading candidate dossier..." : "Select an application to inspect"}
                </div>
              ) : (
                <div className="flex flex-1 flex-col">
                  {/* Sticky Candidate Header */}
                  <div className="border-b border-[#e6e6e2] px-5 py-4">
                    <button
                      onClick={() => setMobileShowDetail(false)}
                      className="mb-2 inline-flex items-center gap-1 text-[12px] font-medium text-[#575752] lg:hidden"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" /> Back to queue
                    </button>

                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[#141413]">
                            {detail.sender_name || detail.sender_email}
                          </h2>
                          <ScorePill score={detail.overall_score} />
                          <StateBadge state={detail.current_state} />
                          {detail.prompt_injection_flagged && (
                            <InjectionAlertBadge notes={detail.prompt_injection_notes} />
                          )}
                        </div>
                        <p className="mt-1 text-[12px] text-[#575752]">
                          {detail.sender_email} · {detail.pipeline_name} ·{" "}
                          <span className="font-mono text-[11px] text-[#8a8a83]">
                            {detail.reply_to_token}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {detail.has_resume && detail.resume_download_url && (
                          <a
                            href={detail.resume_download_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4ce] bg-white px-3 text-[12px] font-medium text-[#141413] hover:bg-[#f7f7f5]"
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
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] px-3 text-[12px] font-medium text-[#1e40af] hover:bg-[#dbeafe]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open 60s Q&amp;A Form
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <BlockChecklist
                        b1={detail.block1_passed}
                        b2={detail.block2_passed}
                        b3={detail.block3_passed}
                        state={detail.current_state}
                      />
                      <span className="font-mono text-[11px] text-[#8a8a83] tabular-nums">
                        AI replies used: {detail.ai_outbound_count}/2
                      </span>
                    </div>
                  </div>

                  {/* Scrollable Detail Canvas */}
                  <div className="max-h-[650px] flex-1 space-y-5 overflow-y-auto px-5 py-5">
                    {/* Prompt Injection Alert */}
                    {detail.prompt_injection_flagged && (
                      <div className="flex items-start gap-2.5 rounded-lg border border-[#fecaca] bg-[#fef2f2] p-3.5 text-[12.5px] text-[#991b1b]">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#b91c1c]" />
                        <div>
                          <p className="font-semibold">Prompt Injection Guard Triggered</p>
                          <p className="mt-0.5 text-[12px]">
                            {detail.prompt_injection_notes ||
                              "Suspicious command text detected inside untrusted document. Isolated from LLM instructions."}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Contextual Action Block: AWAITING_HUMAN_APPROVAL */}
                    {detail.current_state === "AWAITING_HUMAN_APPROVAL" && (
                      <div className="rounded-xl border border-[#fde68a] bg-[#fffdf5] p-4 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-[13px] font-semibold text-[#141413]">
                              Final Human Gate · Ready to Auto-Send
                            </h3>
                            <p className="text-[11.5px] text-[#575752]">
                              Verify the draft below. Clicking Approve sends immediately in-thread and logs your decision.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleLoadOneClickLinks}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1d4ed8] hover:underline"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            1-Click Approval Links
                          </button>
                        </div>

                        {oneClickLinks && (
                          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#e6e6e2] bg-white px-3 py-2 text-[11.5px]">
                            <span className="font-medium text-[#575752]">Signed links:</span>
                            <a
                              href={oneClickLinks.approve_url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-[#047857] hover:underline"
                            >
                              Approve URL ↗
                            </a>
                            <span className="text-[#d4d4ce]">|</span>
                            <a
                              href={oneClickLinks.reject_url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-[#b91c1c] hover:underline"
                            >
                              Reject URL ↗
                            </a>
                          </div>
                        )}

                        {editMode ? (
                          <div className="space-y-2.5">
                            <div>
                              <label className="mb-1 block text-[11.5px] font-medium text-[#575752]">
                                Subject
                              </label>
                              <Input
                                value={draftSubject}
                                onChange={(e) => setDraftSubject(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11.5px] font-medium text-[#575752]">
                                Email Body
                              </label>
                              <Textarea
                                rows={7}
                                value={draftBody}
                                onChange={(e) => setDraftBody(e.target.value)}
                                className="font-mono text-[12px]"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-[#e6e6e2] bg-white p-3.5">
                            <div className="text-[11.5px] font-medium text-[#7a7a73]">
                              Subject:{" "}
                              <span className="font-semibold text-[#141413]">{draftSubject}</span>
                            </div>
                            <pre className="mt-2 whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-[#3f3f3a]">
                              {draftBody}
                            </pre>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <Button
                            variant="danger"
                            onClick={() => setRejectOpen(true)}
                            disabled={submitting}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => setEditMode(!editMode)}
                            disabled={submitting}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            {editMode ? "Cancel Edit" : "Edit Draft"}
                          </Button>
                          <Button
                            variant="approve"
                            onClick={() =>
                              handleDecision(editMode ? "edit_and_send" : "approve_and_send")
                            }
                            disabled={submitting}
                          >
                            <Send className="h-3.5 w-3.5" />
                            {submitting
                              ? "Sending..."
                              : editMode
                              ? "Save & Send Final Mail"
                              : "Approve & Send"}
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Contextual Action Block: BLOCK2_BORDERLINE */}
                    {detail.current_state === "BLOCK2_BORDERLINE" && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ddd6fe] bg-[#faf8ff] p-4">
                        <div>
                          <p className="text-[13px] font-semibold text-[#141413]">
                            Borderline Near-Miss ({detail.block2_score}/100)
                          </p>
                          <p className="text-[12px] text-[#575752]">
                            Saved from auto-rejection. Promote to Block 3 Q&amp;A or archive as rejected.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button variant="primary" onClick={handlePromote} disabled={submitting}>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            Promote to Block 3 Q&amp;A
                          </Button>
                          <Button
                            variant="danger"
                            onClick={() => setRejectOpen(true)}
                            disabled={submitting}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Contextual Action Block: WAITING_FOR_CV */}
                    {detail.current_state === "WAITING_FOR_CV" && (
                      <form
                        onSubmit={handleCvReply}
                        className="rounded-xl border border-[#fed7aa] bg-[#fffaf5] p-4 space-y-3"
                      >
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#9a3412]">
                          <Upload className="h-4 w-4" />
                          Waiting for Missing Document (1 Auto-Reminder Logged)
                        </div>
                        <p className="text-[12px] text-[#7c2d12]">
                          Attach a PDF/DOCX or paste sample CV text to simulate the applicant replying and resume screening:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="file"
                            accept=".pdf,.docx,.txt"
                            onChange={(e) => setCvFile(e.target.files?.[0] || null)}
                            className="flex-1 rounded-lg border border-[#d4d4ce] bg-white px-2.5 py-1.5 text-[12px]"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setCvText(
                                `${detail.sender_name || "Applicant"}\nRemote (GMT+5)\nSenior Frontend Engineer with 4 years experience in React, TypeScript, Next.js, Tailwind, and REST API / GraphQL integrations.\nStartup experience and open-source portfolio.`
                              )
                            }
                          >
                            Insert Sample CV
                          </Button>
                        </div>
                        <Textarea
                          rows={3}
                          value={cvText}
                          onChange={(e) => setCvText(e.target.value)}
                          placeholder="Or paste CV text here..."
                          className="text-[12px]"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          disabled={submitting || (!cvFile && !cvText.trim())}
                        >
                          <Send className="h-3.5 w-3.5" />
                          {submitting ? "Resuming..." : "Simulate CV Reply"}
                        </Button>
                      </form>
                    )}

                    {/* Verbatim Evidence Highlights */}
                    {detail.evidence_highlights.length > 0 && (
                      <div className="rounded-xl border border-[#e6e6e2] bg-[#fbfbfa] p-4">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#7a7a73]">
                          10-Second Evidence Highlights (Verbatim Quotes)
                        </div>
                        <ul className="mt-2 space-y-1.5 text-[12.5px] text-[#141413]">
                          {detail.evidence_highlights.map((q, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1d4ed8]" />
                              <span className="leading-relaxed">&ldquo;{q}&rdquo;</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Sub-tabs inside Right Pane */}
                    <div className="flex items-center gap-4 border-b border-[#e6e6e2]">
                      {(
                        [
                          ["analysis", "Screening Breakdown"],
                          ["thread", `Email Thread (${detail.messages.length})`],
                          ["audit", `Audit Trail (${detail.approval_logs.length})`],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          onClick={() => setDetailTab(k)}
                          className={`border-b-2 pb-2.5 text-[12.5px] font-medium transition-colors ${
                            detailTab === k
                              ? "border-[#141413] text-[#141413]"
                              : "border-transparent text-[#7a7a73] hover:text-[#141413]"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {/* SUB-TAB 1: SCREENING BREAKDOWN */}
                    {detailTab === "analysis" && (
                      <div className="space-y-4">
                        {detail.screening ? (
                          <>
                            {/* Block 1 */}
                            <div className="rounded-xl border border-[#e6e6e2] p-4">
                              <div className="flex items-center justify-between">
                                <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#141413]">
                                  <FileText className="h-3.5 w-3.5 text-[#575752]" />
                                  Block 1 · Extracted Profile
                                </h4>
                                <span className="font-mono text-[11px] text-[#8a8a83]">
                                  {detail.screening.block1_extraction_method || "pending"}
                                </span>
                              </div>
                              <div className="mt-3 grid gap-3 text-[12px] sm:grid-cols-3">
                                <div>
                                  <span className="text-[#8a8a83]">Experience</span>
                                  <div className="mt-0.5 font-medium text-[#141413]">
                                    {detail.screening.block1_profile.years_experience ?? 0} yrs
                                  </div>
                                </div>
                                <div>
                                  <span className="text-[#8a8a83]">Location</span>
                                  <div className="mt-0.5 font-medium text-[#141413]">
                                    {detail.screening.block1_profile.location || "Not stated"}
                                  </div>
                                </div>
                                <div>
                                  <span className="text-[#8a8a83]">Document</span>
                                  <div className="mt-0.5 truncate font-medium text-[#141413]">
                                    {detail.resume_filename || "Email only"}
                                  </div>
                                </div>
                              </div>
                              {(detail.screening.block1_profile.skills || []).length > 0 && (
                                <div className="mt-3 flex flex-wrap gap-1.5">
                                  {(detail.screening.block1_profile.skills || []).map((sk) => (
                                    <span
                                      key={sk}
                                      className="rounded-md border border-[#e6e6e2] bg-[#f7f7f5] px-2 py-0.5 text-[11px] font-medium text-[#3f3f3a]"
                                    >
                                      {sk}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Block 2 */}
                            {detail.screening.block2_details && (
                              <div className="rounded-xl border border-[#e6e6e2] p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                  <h4 className="text-[13px] font-semibold text-[#141413]">
                                    Block 2 · Criteria Rubric
                                  </h4>
                                  <div className="flex items-center gap-2">
                                    {detail.screening.block2_details.blind_screening_applied && (
                                      <span className="rounded border border-[#ddd6fe] bg-[#f5f3ff] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5b21b6]">
                                        Blind Mode
                                      </span>
                                    )}
                                    <ScorePill score={detail.screening.block2_score} />
                                  </div>
                                </div>
                                {detail.screening.block2_details.reasoning && (
                                  <p className="text-[12px] text-[#575752]">
                                    {detail.screening.block2_details.reasoning}
                                  </p>
                                )}
                                <div className="space-y-1.5">
                                  {(detail.screening.block2_details.must_have_results || []).map(
                                    (m, i) => (
                                      <div
                                        key={i}
                                        className="rounded-lg border border-[#efefec] bg-[#fbfbfa] px-3 py-2 text-[12px]"
                                      >
                                        <div className="flex items-center gap-1.5 font-medium text-[#141413]">
                                          {m.met ? (
                                            <CheckCircle2 className="h-3.5 w-3.5 text-[#047857]" />
                                          ) : (
                                            <XCircle className="h-3.5 w-3.5 text-[#b91c1c]" />
                                          )}
                                          <span>{m.criterion}</span>
                                        </div>
                                        {m.quote && (
                                          <p className="mt-1 pl-5 text-[11.5px] italic text-[#7a7a73]">
                                            &ldquo;{m.quote}&rdquo;
                                          </p>
                                        )}
                                      </div>
                                    )
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Block 3 */}
                            {detail.screening.block3_evaluation?.question_scores && (
                              <div className="rounded-xl border border-[#e6e6e2] p-4 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <h4 className="text-[13px] font-semibold text-[#141413]">
                                      Block 3 · Strict Domain Q&amp;A Scoring
                                    </h4>
                                    {(detail.screening.qa_variant_label ||
                                      detail.screening.block3_evaluation.qa_variant_label) && (
                                      <p className="mt-0.5 text-[11px] font-medium text-[#1e40af]">
                                        Assigned Variant:{" "}
                                        {detail.screening.qa_variant_label ||
                                          detail.screening.block3_evaluation.qa_variant_label}
                                      </p>
                                    )}
                                  </div>
                                  <ScorePill score={detail.screening.block3_score} />
                                </div>
                                <div className="space-y-2">
                                  {detail.screening.block3_evaluation.question_scores.map((qs) => (
                                    <div
                                      key={qs.id}
                                      className="rounded-lg border border-[#efefec] bg-[#fbfbfa] p-3 text-[12px]"
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <p className="font-medium text-[#141413]">{qs.question}</p>
                                        <ScorePill score={qs.score} />
                                      </div>
                                      <p className="mt-1.5 text-[#3f3f3a]">
                                        {qs.answer_excerpt || "(No response)"}
                                      </p>
                                      {qs.concepts_matched && qs.concepts_matched.length > 0 && (
                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                          {qs.concepts_matched.map((c) => (
                                            <span
                                              key={c}
                                              className="rounded border border-[#a7f3d0] bg-[#ecfdf5] px-1.5 py-0.5 font-mono text-[10px] text-[#065f46]"
                                            >
                                              ✓ {c}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                      <p className="mt-1 text-[11px] text-[#7a7a73]">{qs.feedback}</p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          <p className="py-8 text-center text-[12.5px] text-[#8a8a83]">
                            Screening results will appear once the applicant provides their required document.
                          </p>
                        )}
                      </div>
                    )}

                    {/* SUB-TAB 2: EMAIL THREAD */}
                    {detailTab === "thread" && (
                      <div className="space-y-3">
                        {detail.messages.map((m) => {
                          const isShadow = m.direction === "shadow_outbound";
                          const isOut = m.direction === "outbound";
                          return (
                            <div
                              key={m.id}
                              className={`rounded-xl border p-4 text-[12px] ${
                                isShadow
                                  ? "border-dashed border-[#c4b5fd] bg-[#faf8ff]"
                                  : isOut
                                  ? "border-[#a7f3d0] bg-[#f7fdf9]"
                                  : "border-[#e6e6e2] bg-white"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-[#141413]">
                                  <Mail className="h-3.5 w-3.5 text-[#7a7a73]" />
                                  {isShadow
                                    ? "Shadow Draft · Not Sent Externally"
                                    : isOut
                                    ? `Outbound · ${m.message_type}`
                                    : `Inbound · ${m.message_type}`}
                                </span>
                                <span className="font-mono text-[11px] text-[#7a7a73]">
                                  {m.delivery_status} · {new Date(m.created_at).toLocaleString()}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-[#7a7a73]">
                                {m.sender} → {m.recipient}
                              </p>
                              {m.subject && (
                                <p className="mt-1.5 font-medium text-[#141413]">{m.subject}</p>
                              )}
                              {Boolean(m.headers_json?.["X-Delivery-Error"]) && (
                                <p className="mt-1.5 rounded-md border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1.5 text-[11px] text-[#991b1b]">
                                  Delivery error: {String(m.headers_json["X-Delivery-Error"])}
                                </p>
                              )}
                              <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed text-[#3f3f3a]">
                                {m.raw_body}
                              </pre>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* SUB-TAB 3: AUDIT LOG */}
                    {detailTab === "audit" && (
                      <div className="space-y-2.5">
                        {detail.approval_logs.length === 0 ? (
                          <p className="py-8 text-center text-[12.5px] text-[#8a8a83]">
                            No human decisions recorded yet for this application.
                          </p>
                        ) : (
                          detail.approval_logs.map((log) => (
                            <div
                              key={log.id}
                              className="rounded-xl border border-[#e6e6e2] bg-[#fbfbfa] px-4 py-3 text-[12px]"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-semibold uppercase tracking-[0.03em] text-[#141413]">
                                  {log.action.replace(/_/g, " ")}
                                </span>
                                <span className="font-mono text-[11px] text-[#8a8a83]">
                                  {new Date(log.created_at).toLocaleString()}
                                </span>
                              </div>
                              <p className="mt-1 text-[#575752]">
                                By <strong className="text-[#141413]">{log.approver_name}</strong> (
                                {log.approver_channel}) · Edited: {log.draft_edited ? "Yes" : "No"} ·
                                Delivery: <strong>{log.delivery_status}</strong>
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Surface>
      )}

      {/* Reject Confirmation Dialog */}
      <ConfirmDialog
        open={rejectOpen}
        title="Reject candidate?"
        description={`This will move ${
          detail?.sender_name || detail?.sender_email || "this applicant"
        } to Rejected and record your decision in the immutable audit log.`}
        confirmLabel="Confirm Reject"
        confirmVariant="danger"
        busy={submitting}
        extraContent={
          <label className="flex items-center gap-2 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] px-3 py-2 text-[12px] text-[#3f3f3a]">
            <input
              type="checkbox"
              checked={sendRejectionEmail}
              onChange={(e) => setSendRejectionEmail(e.target.checked)}
            />
            Send polite decline email in-thread
          </label>
        }
        onCancel={() => setRejectOpen(false)}
        onConfirm={() => handleDecision("reject")}
      />
    </div>
  );
}
