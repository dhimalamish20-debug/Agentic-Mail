"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Mail,
  CheckCircle2,
  Clock,
  Archive,
  Layers,
  FlaskConical,
  ShieldCheck,
  Sparkles,
  Send,
  Edit3,
  XCircle,
  Search,
  ExternalLink,
  RefreshCw,
  ArrowUpRight,
  EyeOff,
  FileText,
  Download,
  Zap,
  Users,
  LogOut,
} from "lucide-react";
import {
  api,
  AnalyticsSummary,
  ApplicationSummary,
  AuthUser,
  GateTemplate,
  getAuthToken,
  Pipeline,
  setAuthToken,
  SystemStatus,
} from "@/lib/api";
import { BlockChecklist, InjectionAlertBadge, ScorePill, StateBadge } from "@/components/StatusBadge";
import { ApplicationDrawer } from "@/components/ApplicationDrawer";
import { PipelineBuilder } from "@/components/PipelineBuilder";
import { EmailSimulator } from "@/components/EmailSimulator";
import { AuditAndCompliance } from "@/components/AuditAndCompliance";
import { EmailConnectPanel } from "@/components/EmailConnectPanel";
import { AuthGate } from "@/components/AuthGate";
import { TeamSecurityPanel } from "@/components/TeamSecurityPanel";

type MainView = "queue" | "pipelines" | "connect" | "simulator" | "compliance" | "team";
type QueueTab = "approval" | "in_progress" | "screened_out";
type ArchiveFilter = "all" | "borderline" | "approved" | "rejected";

export default function DashboardPage() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [view, setView] = useState<MainView>("queue");
  const [queueTab, setQueueTab] = useState<QueueTab>("approval");
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>("all");
  const [selectedPipelineFilter, setSelectedPipelineFilter] = useState<number | undefined>(undefined);
  const [search, setSearch] = useState("");

  const [applications, setApplications] = useState<ApplicationSummary[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [templates, setTemplates] = useState<GateTemplate[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyActionId, setBusyActionId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [allApps, pList, tList, stats, sys] = await Promise.all([
        api.listApplications({ pipeline_id: selectedPipelineFilter, search: search || undefined }),
        api.listPipelines(),
        api.getTemplates(),
        api.getAnalytics(),
        api.getSystemStatus(),
      ]);
      setApplications(allApps);
      setPipelines(pList);
      setTemplates(tList);
      setAnalytics(stats);
      setSystemStatus(sys);
    } catch (e: unknown) {
      setBanner({
        type: "error",
        text: e instanceof Error ? `Backend connection error: ${e.message}` : "Failed to reach API",
      });
    } finally {
      setLoading(false);
    }
  }, [selectedPipelineFilter, search]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    api
      .getMe()
      .then((u) => setCurrentUser(u))
      .catch(() => setAuthToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    loadAll();
  }, [currentUser, loadAll]);

  // Auto-refresh dashboard every 15s when live real mailbox sync is active
  useEffect(() => {
    if (!currentUser || !systemStatus?.mailbox?.running) return;
    const timer = setInterval(() => {
      loadAll();
    }, 15000);
    return () => clearInterval(timer);
  }, [currentUser, systemStatus?.mailbox?.running, loadAll]);

  function handleLogout() {
    setAuthToken(null);
    setCurrentUser(null);
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verifying secure session...
      </div>
    );
  }

  if (!currentUser) {
    return <AuthGate onAuthenticated={(user) => setCurrentUser(user)} />;
  }

  async function handleSeedDemo() {
    setBanner(null);
    try {
      const res = await api.seedDemo();
      setBanner({ type: "success", text: res.message });
      await loadAll();
    } catch (e: unknown) {
      setBanner({ type: "error", text: e instanceof Error ? e.message : "Failed to seed demo" });
    }
  }

  async function handleQuickApprove(app: ApplicationSummary) {
    setBusyActionId(app.id);
    setBanner(null);
    try {
      const log = await api.decideApplication(app.id, {
        action: "approve_and_send",
        approver_name: "Company Head",
      });
      setBanner({
        type: "success",
        text: `Approved ${app.sender_name || app.sender_email}! Final email auto-sent (${log.delivery_status}) and logged in audit trail.`,
      });
      await loadAll();
    } catch (e: unknown) {
      setBanner({ type: "error", text: e instanceof Error ? e.message : "Approval failed" });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleQuickReject(app: ApplicationSummary) {
    setBusyActionId(app.id);
    setBanner(null);
    try {
      await api.decideApplication(app.id, {
        action: "reject",
        approver_name: "Company Head",
        send_rejection_email: false,
      });
      setBanner({
        type: "success",
        text: `Rejected ${app.sender_name || app.sender_email} and archived in Screened Out.`,
      });
      await loadAll();
    } catch (e: unknown) {
      setBanner({ type: "error", text: e instanceof Error ? e.message : "Rejection failed" });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handlePromote(app: ApplicationSummary) {
    setBusyActionId(app.id);
    setBanner(null);
    try {
      const res = await api.promoteApplication(app.id);
      setBanner({
        type: "success",
        text: `Promoted ${app.sender_name || app.sender_email} from Borderline → ${res.new_state}!`,
      });
      await loadAll();
    } catch (e: unknown) {
      setBanner({ type: "error", text: e instanceof Error ? e.message : "Promote failed" });
    } finally {
      setBusyActionId(null);
    }
  }

  // Filter applications into the 3 radical simplicity tabs (Blueprint Page 5)
  const awaitingApps = applications.filter((a) => a.current_state === "AWAITING_HUMAN_APPROVAL");
  const inProgressApps = applications.filter((a) =>
    ["RECEIVED", "WAITING_FOR_CV", "BLOCK1_PARSED", "BLOCK2_PASSED", "BLOCK3_QA_SENT", "BLOCK3_QA_PASSED"].includes(
      a.current_state
    )
  );
  const archiveAppsAll = applications.filter((a) =>
    [
      "BLOCK2_BORDERLINE",
      "BLOCK2_REJECTED",
      "BLOCK3_REJECTED",
      "HUMAN_REJECTED",
      "APPROVED_AND_SENT",
      "IGNORED_SPAM",
    ].includes(a.current_state)
  );

  const filteredArchiveApps = archiveAppsAll.filter((a) => {
    if (archiveFilter === "borderline") return a.current_state === "BLOCK2_BORDERLINE";
    if (archiveFilter === "approved") return a.current_state === "APPROVED_AND_SENT";
    if (archiveFilter === "rejected")
      return ["BLOCK2_REJECTED", "BLOCK3_REJECTED", "HUMAN_REJECTED"].includes(a.current_state);
    return true;
  });

  const borderlineCount = applications.filter((a) => a.current_state === "BLOCK2_BORDERLINE").length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-sm">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-slate-900">Agentic Mail</h1>
              <p className="text-[11px] font-medium text-slate-500">
                AI Screens &amp; Chases • Human Approves • AI Auto-Sends
              </p>
            </div>
          </div>

          {/* Primary Navigation */}
          <nav className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            {(
              [
                ["queue", "Approval Queue", CheckCircle2, awaitingApps.length],
                ["pipelines", "Pipelines", Layers, pipelines.length],
                ["connect", "Connect Email", Zap, null],
                ["simulator", "Simulator", FlaskConical, null],
                ["compliance", "Audit & GDPR", ShieldCheck, null],
                ["team", "Team & Security", Users, null],
              ] as const
            ).map(([key, label, Icon, badge]) => (
              <button
                key={key}
                onClick={() => setView(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  view === key
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {key === "connect" && systemStatus?.mailbox?.running && (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" title="Live Auto-Sync Active" />
                )}
                {badge !== null && badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                      key === "queue" ? "bg-amber-500 text-white" : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Status & Refresh */}
          <div className="flex items-center gap-2">
            {systemStatus && (
              <span
                title={`Tier 1: ${systemStatus.llm_fast_model} | Tier 2: ${systemStatus.llm_reasoning_model} | Mail: ${systemStatus.email_provider}`}
                className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 md:inline-flex"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                AI: <strong className="uppercase">{systemStatus.llm_provider}</strong> • Mail:{" "}
                <strong className="uppercase">{systemStatus.email_provider}</strong>
              </span>
            )}
            <button
              onClick={loadAll}
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
              title="Refresh data"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700"
              title={`Signed in as ${currentUser.full_name} (${currentUser.role})`}
            >
              <span className="hidden sm:inline">{currentUser.full_name.split(" ")[0]}</span>
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
        {/* Feedback Banner */}
        {banner && (
          <div
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              banner.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            <span>{banner.text}</span>
            <button onClick={() => setBanner(null)} className="text-xs font-bold opacity-70 hover:opacity-100">
              Dismiss
            </button>
          </div>
        )}

        {/* Empty Workspace Onboarding CTA */}
        {!loading && pipelines.length === 0 && applications.length === 0 && (
          <div className="rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-700 p-6 text-white shadow-md">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold">Welcome to AI-Powered Agentic Mail</h2>
                <p className="mt-1 max-w-2xl text-sm text-blue-100">
                  Every incoming email passes Block 1 (CV / Doc Check) → Block 2 (Company Criteria) → Block 3 (AI Q&amp;A).
                  Load a ready-to-test demo workspace in 1 click to explore all 3 tabs immediately.
                </p>
              </div>
              <button
                onClick={handleSeedDemo}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-indigo-700 shadow-sm hover:bg-blue-50"
              >
                <Sparkles className="h-4 w-4" />
                Load Demo Pipelines &amp; Candidates
              </button>
            </div>
          </div>
        )}

        {/* KPI Strip */}
        {analytics && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="text-[11px] font-bold uppercase text-amber-800">Waiting for Approval</p>
              <p className="mt-1 text-2xl font-extrabold text-amber-950">{analytics.counts.awaiting_approval}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-slate-500">In Progress (CV / Q&amp;A)</p>
              <p className="mt-1 text-2xl font-extrabold text-slate-900">{analytics.counts.in_progress}</p>
            </div>
            <div className="rounded-2xl border border-violet-200 bg-violet-50/50 p-4">
              <p className="text-[11px] font-bold uppercase text-violet-800">Borderline / Maybe</p>
              <p className="mt-1 text-2xl font-extrabold text-violet-950">{analytics.counts.borderline}</p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
              <p className="text-[11px] font-bold uppercase text-emerald-800">Approved &amp; Sent</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-950">{analytics.counts.approved_and_sent}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-slate-500">Leadership Time Saved</p>
              <p className="mt-1 text-2xl font-extrabold text-indigo-700">{analytics.time_saved_hours}h</p>
            </div>
          </div>
        )}

        {/* VIEW 1: RADICALLY SIMPLE 3-TAB APPROVAL QUEUE (BLUEPRINT PAGE 5) */}
        {view === "queue" && (
          <div className="space-y-4">
            {/* 3 Hero Tabs + Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setQueueTab("approval")}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    queueTab === "approval"
                      ? "bg-amber-500 text-white shadow-xs"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  1. Waiting for My Approval
                  <span className="rounded-full bg-black/15 px-2 py-0.5 text-[11px]">{awaitingApps.length}</span>
                </button>

                <button
                  onClick={() => setQueueTab("in_progress")}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    queueTab === "in_progress"
                      ? "bg-sky-600 text-white shadow-xs"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  2. In Progress
                  <span className="rounded-full bg-black/15 px-2 py-0.5 text-[11px]">{inProgressApps.length}</span>
                </button>

                <button
                  onClick={() => setQueueTab("screened_out")}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    queueTab === "screened_out"
                      ? "bg-slate-900 text-white shadow-xs"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <Archive className="h-4 w-4" />
                  3. Screened Out / Borderline
                  <span className="rounded-full bg-black/15 px-2 py-0.5 text-[11px]">
                    {archiveAppsAll.length}
                  </span>
                </button>
              </div>

              {/* Search & Pipeline Filter */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search applicant..."
                    className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  value={selectedPipelineFilter ?? ""}
                  onChange={(e) =>
                    setSelectedPipelineFilter(e.target.value ? Number(e.target.value) : undefined)
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                >
                  <option value="">All Pipelines</option>
                  {pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {applications.length === 0 && (
                  <button
                    onClick={handleSeedDemo}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Seed Demo
                  </button>
                )}
              </div>
            </div>

            {/* TAB 1: WAITING FOR MY APPROVAL — 10-SECOND REVIEW CARDS */}
            {queueTab === "approval" && (
              <div className="space-y-4">
                {awaitingApps.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
                    <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
                    <h3 className="mt-3 text-base font-bold text-slate-900">Your Approval Queue is Clear</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Only candidates who pass Block 1 (CV), Block 2 (Criteria), and Block 3 (Q&amp;A) appear here.
                    </p>
                    <div className="mt-4 flex justify-center gap-2">
                      <button
                        onClick={() => setView("simulator")}
                        className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Simulate an Incoming Email
                      </button>
                      {applications.length === 0 && (
                        <button
                          onClick={handleSeedDemo}
                          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Load Demo Data
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  awaitingApps.map((app) => (
                    <article
                      key={app.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-amber-300"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="text-lg font-extrabold text-slate-900">
                              {app.sender_name || app.sender_email}
                            </h3>
                            <ScorePill score={app.overall_score} />
                            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                              {app.pipeline_name}
                            </span>
                            {app.pipeline_shadow_mode && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                                <EyeOff className="h-3 w-3" /> Shadow Mode
                              </span>
                            )}
                            {app.prompt_injection_flagged && (
                              <InjectionAlertBadge notes={app.prompt_injection_notes} />
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            {app.sender_email} • {app.subject}
                          </p>
                          <div className="pt-1">
                            <BlockChecklist
                              b1={app.block1_passed}
                              b2={app.block2_passed}
                              b3={app.block3_passed}
                              state={app.current_state}
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {app.has_resume && app.resume_download_url && (
                            <a
                              href={app.resume_download_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Original CV
                            </a>
                          )}
                          <button
                            onClick={() => setSelectedAppId(app.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Full Dossier
                          </button>
                        </div>
                      </div>

                      {/* 2-Column 10-Second Decision Layout */}
                      <div className="mt-4 grid gap-4 lg:grid-cols-2">
                        {/* Value Add #3: Evidence Highlight Card */}
                        <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-800">
                            10-Second Evidence Highlights (Exact Quotes)
                          </p>
                          <ul className="mt-2 space-y-1.5 text-xs text-slate-800">
                            {(app.evidence_highlights.length > 0
                              ? app.evidence_highlights
                              : ["Cleared Block 1 document check, Block 2 criteria, and Block 3 Q&A."]
                            ).map((quote, idx) => (
                              <li key={idx} className="flex items-start gap-2 leading-relaxed">
                                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" />
                                <span>&ldquo;{quote}&rdquo;</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        {/* Pre-Written Final Email Draft */}
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Pre-Written Final Email Draft (Auto-Sends on Approval)
                          </p>
                          <p className="mt-1.5 text-xs font-semibold text-slate-900">
                            {app.pre_drafted_subject}
                          </p>
                          <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">
                            {app.pre_drafted_reply}
                          </p>
                        </div>
                      </div>

                      {/* 3 Clear Buttons (Blueprint Page 4) */}
                      <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                        <button
                          onClick={() => handleQuickApprove(app)}
                          disabled={busyActionId === app.id}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Send className="h-4 w-4" />
                          {busyActionId === app.id ? "Sending..." : "Approve & Send"}
                        </button>
                        <button
                          onClick={() => setSelectedAppId(app.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-4 w-4" />
                          Edit &amp; Send
                        </button>
                        <button
                          onClick={() => handleQuickReject(app)}
                          disabled={busyActionId === app.id}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </button>
                      </div>
                    </article>
                  ))
                )}
              </div>
            )}

            {/* TAB 2: IN PROGRESS (BLOCK 3 Q&A & WAITING FOR CV) */}
            {queueTab === "in_progress" && (
              <div className="space-y-3">
                {inProgressApps.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                    No applications currently waiting on CV reminders or Block 3 Q&amp;A replies.
                  </div>
                ) : (
                  inProgressApps.map((app) => (
                    <div
                      key={app.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900">
                            {app.sender_name || app.sender_email}
                          </h3>
                          <StateBadge state={app.current_state} />
                          <ScorePill score={app.overall_score} />
                          {app.shadow_draft_count > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                              <EyeOff className="h-3 w-3" /> {app.shadow_draft_count} Shadow Draft(s)
                            </span>
                          )}
                          {app.prompt_injection_flagged && (
                            <InjectionAlertBadge notes={app.prompt_injection_notes} />
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {app.sender_email} • {app.pipeline_name} • AI outbound: {app.ai_outbound_count}/2
                        </p>
                        <BlockChecklist
                          b1={app.block1_passed}
                          b2={app.block2_passed}
                          b3={app.block3_passed}
                          state={app.current_state}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {app.current_state === "BLOCK3_QA_SENT" && (
                          <a
                            href={`/qa/${app.qa_form_token}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Fill 60s Candidate Q&amp;A
                          </a>
                        )}
                        {app.current_state === "WAITING_FOR_CV" && (
                          <button
                            onClick={() => setSelectedAppId(app.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-orange-700"
                          >
                            Simulate CV Reply
                          </button>
                        )}
                        <button
                          onClick={() => setSelectedAppId(app.id)}
                          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Inspect Thread
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* TAB 3: SCREENED OUT / BORDERLINE ARCHIVE */}
            {queueTab === "screened_out" && (
              <div className="space-y-4">
                {/* Sub-filters including Value Add #6: Borderline / Maybe Safety Tab */}
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ["all", `All Archive (${archiveAppsAll.length})`],
                      ["borderline", `Borderline / Maybe (${borderlineCount})`],
                      [
                        "approved",
                        `Approved & Sent (${archiveAppsAll.filter((a) => a.current_state === "APPROVED_AND_SENT").length})`,
                      ],
                      [
                        "rejected",
                        `Screened Out (${
                          archiveAppsAll.filter((a) =>
                            ["BLOCK2_REJECTED", "BLOCK3_REJECTED", "HUMAN_REJECTED"].includes(a.current_state)
                          ).length
                        })`,
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setArchiveFilter(key)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        archiveFilter === key
                          ? key === "borderline"
                            ? "bg-violet-600 text-white"
                            : "bg-slate-900 text-white"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {filteredArchiveApps.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                    No applications match this archive filter.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredArchiveApps.map((app) => (
                      <div
                        key={app.id}
                        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-900">
                              {app.sender_name || app.sender_email}
                            </h3>
                            <StateBadge state={app.current_state} />
                            <ScorePill score={app.overall_score} />
                            {app.is_anonymized && (
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                                GDPR Anonymized
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            {app.sender_email} • {app.pipeline_name}
                          </p>
                          {app.evidence_highlights.length > 0 && (
                            <p className="text-xs italic text-slate-600">
                              &ldquo;{app.evidence_highlights[0]}&rdquo;
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {app.current_state === "BLOCK2_BORDERLINE" && (
                            <button
                              onClick={() => handlePromote(app)}
                              disabled={busyActionId === app.id}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              Promote to Block 3 Q&amp;A
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedAppId(app.id)}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            View Dossier
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* VIEW 2: PIPELINES & GATE TEMPLATES */}
        {view === "pipelines" && (
          <PipelineBuilder pipelines={pipelines} templates={templates} onChanged={loadAll} />
        )}

        {/* VIEW 2.5: CONNECT REAL COMPANY EMAIL (IMAP + SMTP AUTO-SYNC) */}
        {view === "connect" && (
          <EmailConnectPanel
            mailbox={systemStatus?.mailbox ?? null}
            onUpdated={loadAll}
            onOpenApplication={(id) => setSelectedAppId(id)}
          />
        )}

        {/* VIEW 3: EMAIL SIMULATOR & WEBHOOKS */}
        {view === "simulator" && (
          <EmailSimulator
            pipelines={pipelines}
            systemStatus={systemStatus}
            onProcessed={(appId) => {
              loadAll();
              if (appId) setSelectedAppId(appId);
            }}
          />
        )}

        {/* VIEW 4: AUDIT LOG, 1-CLICK DIGEST & GDPR */}
        {view === "compliance" && <AuditAndCompliance onChanged={loadAll} />}

        {/* VIEW 5: INVITE-ONLY TEAM & SECURITY SETTINGS */}
        {view === "team" && <TeamSecurityPanel currentUser={currentUser} onUpdated={loadAll} />}
      </main>

      {/* Slide-over Candidate Dossier Drawer */}
      <ApplicationDrawer
        applicationId={selectedAppId}
        onClose={() => setSelectedAppId(null)}
        onUpdated={loadAll}
      />
    </div>
  );
}
