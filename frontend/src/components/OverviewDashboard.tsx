"use client";

import { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  EyeOff,
  GitBranch,
  Inbox,
  Mail,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  api,
  AnalyticsSummary,
  ApplicationSummary,
  ApprovalLog,
  Pipeline,
  SystemStatus,
} from "@/lib/api";
import { ScorePill, StateBadge } from "./StatusBadge";
import { Button, EmptyState, PageHeader, Surface } from "./ui/Primitives";
import { NavSection } from "./AppShell";

interface Props {
  analytics: AnalyticsSummary | null;
  applications: ApplicationSummary[];
  pipelines: Pipeline[];
  auditLogs: ApprovalLog[];
  systemStatus: SystemStatus | null;
  onNavigate: (section: NavSection) => void;
  onSelectApplication: (appId: number) => void;
  onSeedDemo: () => void;
  onRefresh: () => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
  seeding: boolean;
}

export function OverviewDashboard({
  analytics,
  applications,
  pipelines,
  auditLogs,
  systemStatus,
  onNavigate,
  onSelectApplication,
  onSeedDemo,
  onRefresh,
  onToast,
  seeding,
}: Props) {
  const [replayingBudget, setReplayingBudget] = useState(false);

  async function handleProcessPendingBudget() {
    setReplayingBudget(true);
    try {
      const res = await api.processPendingBudgetEmails();
      onToast(
        "success",
        `Processed ${res.processed} queued email(s). ${res.still_waiting_for_ai} still waiting for AI budget.`
      );
      onRefresh();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Failed to process pending AI queue");
    } finally {
      setReplayingBudget(false);
    }
  }
  const total = analytics?.total_applications ?? applications.length;
  const awaiting = analytics?.counts.awaiting_approval ?? 0;
  const inProgress = analytics?.counts.in_progress ?? 0;
  const approved = analytics?.counts.approved_and_sent ?? 0;
  const borderline = analytics?.counts.borderline ?? 0;
  const screenedOut = analytics?.counts.screened_out ?? 0;
  const timeSaved = analytics?.time_saved_hours ?? 0;

  // Real funnel counts derived directly from actual applications
  const b1Cleared = applications.filter((a) => a.block1_passed).length;
  const b2Cleared = applications.filter((a) => a.block2_passed).length;
  const b3Cleared = applications.filter((a) => a.block3_passed).length;
  const qualificationRate = total > 0 ? Math.round(((awaiting + approved) / total) * 100) : 0;

  const funnelStages = [
    { label: "Emails Received", count: total, color: "bg-[#141413]" },
    { label: "Block 1 · Document Verified", count: b1Cleared, color: "bg-[#1d4ed8]" },
    { label: "Block 2 · Criteria Cleared", count: b2Cleared, color: "bg-[#2563eb]" },
    { label: "Block 3 · Q&A Cleared", count: b3Cleared, color: "bg-[#d97706]" },
    { label: "Approved & Auto-Sent", count: approved, color: "bg-[#047857]" },
  ];

  const awaitingItems = applications
    .filter((a) => a.current_state === "AWAITING_HUMAN_APPROVAL")
    .slice(0, 5);

  // Merge real audit actions + recent live mailbox events
  const recentActivity = [
    ...auditLogs.slice(0, 6).map((l) => ({
      id: `audit-${l.id}`,
      title: `${l.action.replace(/_/g, " ")} · App #${l.application_id}`,
      subtitle: `${l.approver_name} · ${l.delivery_status}`,
      time: l.created_at,
      kind: "audit" as const,
      appId: l.application_id,
    })),
    ...(systemStatus?.mailbox?.recent_events || []).slice(0, 6).map((ev, idx) => ({
      id: `mail-${idx}-${ev.timestamp}`,
      title: `Inbound: ${ev.sender_email}`,
      subtitle: `${ev.subject || "(No subject)"} · ${ev.current_state || ev.status}`,
      time: ev.timestamp,
      kind: "mail" as const,
      appId: ev.application_id ?? null,
    })),
  ]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 7);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Real-time screening throughput, pipeline conversion, and human approval workload."
        actions={
          <>
            {pipelines.length === 0 && applications.length === 0 && (
              <Button variant="secondary" onClick={onSeedDemo} disabled={seeding}>
                <Sparkles className="h-3.5 w-3.5" />
                {seeding ? "Loading..." : "Load Sample Data"}
              </Button>
            )}
            <Button variant="secondary" onClick={() => onNavigate("pipelines")}>
              <GitBranch className="h-3.5 w-3.5" />
              Manage Pipelines
            </Button>
            <Button variant="primary" onClick={() => onNavigate("queue")}>
              <Inbox className="h-3.5 w-3.5" />
              Open Approval Queue
              {awaiting > 0 && (
                <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10.5px]">
                  {awaiting}
                </span>
              )}
            </Button>
          </>
        }
      />

      {/* Unified Compact KPI Strip (not 6 separate oversized cards) */}
      <Surface className="overflow-hidden">
        <div className="grid grid-cols-2 divide-y divide-[#efefec] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
          {[
            { label: "Emails Screened", value: String(total), sub: "All pipelines" },
            {
              label: "Awaiting Approval",
              value: String(awaiting),
              sub: awaiting > 0 ? "Action needed" : "Inbox clear",
              accent: awaiting > 0 ? "text-[#b45309]" : "text-[#141413]",
            },
            { label: "In Progress", value: String(inProgress), sub: "CV chase & Q&A" },
            {
              label: "Approved & Sent",
              value: String(approved),
              sub: `${qualificationRate}% pass rate`,
              accent: "text-[#047857]",
            },
            {
              label: "Screened Out",
              value: String(screenedOut),
              sub: `${borderline} borderline`,
            },
            {
              label: "Time Saved",
              value: `${timeSaved}h`,
              sub: analytics?.average_score ? `Avg score ${analytics.average_score}` : "Est. 15m/email",
            },
          ].map((m) => (
            <div key={m.label} className="px-4 py-3.5">
              <div className="text-[11px] font-medium text-[#7a7a73]">{m.label}</div>
              <div
                className={`mt-1 font-mono text-[22px] font-semibold tracking-[-0.02em] tabular-nums ${
                  m.accent || "text-[#141413]"
                }`}
              >
                {m.value}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8a8a83]">{m.sub}</div>
            </div>
          ))}
        </div>
      </Surface>

      {/* Zero-AI Pre-Filter & API Budget Protection (Real DB Metrics — Rule 7) */}
      {analytics?.filter_metrics && (() => {
        const fm = analytics.filter_metrics;
        const dailyLimit = Math.max(1, fm.daily_ai_request_limit);
        const budgetUsedPct = Math.min(100, Math.round((fm.ai_requests_used / dailyLimit) * 100));
        return (
          <Surface className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efefec] px-5 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#047857]" />
                <div>
                  <h2 className="text-[13.5px] font-semibold text-[#141413]">
                    Zero-AI Pre-Filter &amp; API Budget Protection
                  </h2>
                  <p className="text-[11.5px] text-[#7a7a73]">
                    Deterministic spam shielding, per-pipeline caching, and centralized AI gateway quotas.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {fm.circuit_open && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 text-[11px] font-medium text-[#b91c1c]">
                    <ShieldAlert className="h-3 w-3" />
                    Quota Cooldown Active
                  </span>
                )}
                {fm.emails_waiting_for_ai > 0 && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={handleProcessPendingBudget}
                    disabled={replayingBudget}
                  >
                    <Play className="h-3 w-3" />
                    {replayingBudget
                      ? "Processing..."
                      : `Process ${fm.emails_waiting_for_ai} Pending`}
                  </Button>
                )}
                <Button variant="ghost" size="xs" onClick={() => onNavigate("settings")}>
                  <Cpu className="h-3 w-3" />
                  Budget Limits
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-y divide-[#efefec] sm:grid-cols-3 lg:grid-cols-9 lg:divide-x lg:divide-y-0">
              {[
                {
                  label: "Total Received",
                  value: String(fm.total_emails_received),
                  sub: "Pre-filter events",
                },
                {
                  label: "Rejected Pre-AI",
                  value: String(fm.rejected_before_ai),
                  sub: `${fm.duplicates_ignored} dup · ${fm.rate_limited} RL`,
                },
                {
                  label: "Accepted No-AI",
                  value: String(fm.accepted_without_ai),
                  sub: "High confidence",
                  accent: "text-[#047857]",
                },
                {
                  label: "Sent to AI",
                  value: String(fm.sent_for_ai_classification),
                  sub: `${fm.cache_hits} cache hits`,
                },
                {
                  label: "AI Avoided",
                  value: String(fm.ai_requests_avoided),
                  sub: "Zero-cost checks",
                  accent: "text-[#047857]",
                },
                {
                  label: "AI Used Today",
                  value: String(fm.ai_requests_used),
                  sub: `of ${fm.daily_ai_request_limit} limit`,
                },
                {
                  label: "Daily Budget Left",
                  value: String(fm.remaining_daily_ai_budget),
                  sub: `$${(fm.monthly_cost_cents / 100).toFixed(2)} / $${(fm.monthly_budget_cents / 100).toFixed(2)} mo`,
                  accent:
                    fm.remaining_daily_ai_budget === 0 ? "text-[#b91c1c]" : "text-[#141413]",
                },
                {
                  label: "Waiting for AI",
                  value: String(fm.emails_waiting_for_ai),
                  sub: fm.emails_waiting_for_ai > 0 ? "Preserved safely" : "Queue empty",
                  accent: fm.emails_waiting_for_ai > 0 ? "text-[#b45309]" : "text-[#141413]",
                },
                {
                  label: "Spam Caught",
                  value: `${fm.spam_detection_rate}%`,
                  sub: `${fm.requests_blocked_budget} budget blocks`,
                },
              ].map((stat) => (
                <div key={stat.label} className="px-3.5 py-3">
                  <div className="truncate text-[10.5px] font-medium text-[#7a7a73]">
                    {stat.label}
                  </div>
                  <div
                    className={`mt-1 font-mono text-[18px] font-semibold tracking-[-0.02em] tabular-nums ${
                      stat.accent || "text-[#141413]"
                    }`}
                  >
                    {stat.value}
                  </div>
                  <div className="mt-0.5 truncate text-[10.5px] text-[#8a8a83]">{stat.sub}</div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efefec] bg-[#fbfbfa] px-5 py-2 text-[11px] text-[#7a7a73]">
              <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                <span className="font-medium text-[#575752]">Daily AI Request Utilization</span>
                <div className="h-1.5 w-36 overflow-hidden rounded-full bg-[#e6e6e2]">
                  <div
                    className={`h-full rounded-full ${
                      budgetUsedPct >= 90
                        ? "bg-[#dc2626]"
                        : budgetUsedPct >= 70
                        ? "bg-[#d97706]"
                        : "bg-[#047857]"
                    }`}
                    style={{ width: `${budgetUsedPct}%` }}
                  />
                </div>
                <span className="font-mono tabular-nums text-[#575752]">{budgetUsedPct}%</span>
              </div>
              <div className="font-mono text-[10.5px] text-[#8a8a83] tabular-nums">
                Tokens today: {fm.tokens_used_today.toLocaleString()} / {fm.daily_token_limit.toLocaleString()}
              </div>
            </div>
          </Surface>
        );
      })()}

      {/* Main 2-Column Executive Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 7 cols: Screening Funnel + Pipeline Performance Table */}
        <div className="space-y-6 lg:col-span-7">
          {/* Screening Conversion Funnel */}
          <Surface className="p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[#141413]">3-Block Screening Funnel</h2>
                <p className="mt-0.5 text-[12px] text-[#7a7a73]">
                  Live stage progression across all received applications.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11.5px] text-[#575752]">
                {analytics && analytics.prompt_injections_blocked > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 font-medium text-[#b91c1c]">
                    <ShieldAlert className="h-3 w-3" />
                    {analytics.prompt_injections_blocked} injection flagged
                  </span>
                )}
                {analytics && analytics.shadow_mode_drafts > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#e6e6e2] bg-[#f7f7f5] px-2 py-0.5 font-medium text-[#575752]">
                    <EyeOff className="h-3 w-3" />
                    {analytics.shadow_mode_drafts} shadow drafts
                  </span>
                )}
              </div>
            </div>

            <div className="mt-5 space-y-3">
              {funnelStages.map((stage) => {
                const pct = total > 0 ? Math.round((stage.count / total) * 100) : 0;
                return (
                  <div key={stage.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-medium text-[#3f3f3a]">{stage.label}</span>
                      <span className="font-mono text-[11.5px] text-[#575752] tabular-nums">
                        <strong className="text-[#141413]">{stage.count}</strong>{" "}
                        <span className="text-[#8a8a83]">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#f2f2ef]">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${stage.color}`}
                        style={{ width: `${Math.max(pct, stage.count > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Surface>

          {/* Pipeline Performance Table */}
          <Surface className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
              <div>
                <h2 className="text-[14px] font-semibold text-[#141413]">Pipeline Performance</h2>
                <p className="text-[12px] text-[#7a7a73]">
                  Active intake workflows and approval backlog.
                </p>
              </div>
              <Button variant="ghost" size="xs" onClick={() => onNavigate("pipelines")}>
                View all <ArrowRight className="h-3 w-3" />
              </Button>
            </div>

            {pipelines.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<GitBranch className="h-5 w-5" />}
                  title="No active pipelines"
                  description="Configure a workflow from a preset template to start screening incoming emails."
                  action={
                    <Button variant="primary" onClick={() => onNavigate("pipelines")}>
                      Create Pipeline
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-[#efefec] bg-[#fbfbfa] text-[11px] font-medium uppercase tracking-[0.04em] text-[#8a8a83]">
                    <tr>
                      <th className="px-5 py-2.5">Pipeline</th>
                      <th className="px-3 py-2.5">Mode</th>
                      <th className="px-3 py-2.5 text-right">Received</th>
                      <th className="px-3 py-2.5 text-right">Awaiting</th>
                      <th className="px-5 py-2.5 text-right">Avg Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#efefec]">
                    {pipelines.map((p) => {
                      const pApps = applications.filter((a) => a.pipeline_id === p.id);
                      const scored = pApps.filter((a) => a.overall_score !== null && a.overall_score !== undefined);
                      const avg =
                        scored.length > 0
                          ? Math.round(
                              scored.reduce((acc, a) => acc + (a.overall_score || 0), 0) / scored.length
                            )
                          : null;
                      return (
                        <tr
                          key={p.id}
                          onClick={() => onNavigate("pipelines")}
                          className="cursor-pointer transition-colors hover:bg-[#fbfbfa]"
                        >
                          <td className="px-5 py-3">
                            <div className="font-medium text-[#141413]">{p.name}</div>
                            <div className="font-mono text-[11px] text-[#8a8a83]">{p.intake_email}</div>
                          </td>
                          <td className="px-3 py-3">
                            {p.shadow_mode ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[#ddd6fe] bg-[#f5f3ff] px-2 py-0.5 text-[11px] font-medium text-[#5b21b6]">
                                Shadow
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[#a7f3d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#065f46]">
                                Live
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[#3f3f3a]">
                            {p.application_count}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            <span
                              className={
                                p.awaiting_approval_count > 0
                                  ? "font-semibold text-[#b45309]"
                                  : "text-[#8a8a83]"
                              }
                            >
                              {p.awaiting_approval_count}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right">
                            <ScorePill score={avg} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Surface>
        </div>

        {/* Right 5 cols: Requires Human Decision + Recent Activity */}
        <div className="space-y-6 lg:col-span-5">
          {/* Actionable Approval Queue Preview */}
          <Surface className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
              <div>
                <h2 className="text-[14px] font-semibold text-[#141413]">Awaiting Human Decision</h2>
                <p className="text-[12px] text-[#7a7a73]">
                  Qualified candidates cleared across all 3 gates.
                </p>
              </div>
              <Button variant="ghost" size="xs" onClick={() => onNavigate("queue")}>
                Queue <ArrowRight className="h-3 w-3" />
              </Button>
            </div>

            {awaitingItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
                <CheckCircle2 className="h-7 w-7 text-[#047857]" />
                <p className="mt-2.5 text-[13px] font-semibold text-[#141413]">All caught up</p>
                <p className="mt-0.5 text-[12px] text-[#7a7a73]">
                  No candidates are waiting for your approval right now.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#efefec]">
                {awaitingItems.map((app) => (
                  <button
                    key={app.id}
                    onClick={() => onSelectApplication(app.id)}
                    className="flex w-full items-start justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#fbfbfa]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-semibold text-[#141413]">
                          {app.sender_name || app.sender_email}
                        </span>
                        <ScorePill score={app.overall_score} />
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-[#575752]">
                        {app.pipeline_name}
                      </p>
                      {app.evidence_highlights[0] && (
                        <p className="mt-1 line-clamp-1 text-[11.5px] text-[#7a7a73]">
                          &ldquo;{app.evidence_highlights[0]}&rdquo;
                        </p>
                      )}
                    </div>
                    <span className="mt-0.5 shrink-0 text-[11.5px] font-medium text-[#1d4ed8]">
                      Review →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Surface>

          {/* Real Activity Feed */}
          <Surface className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
              <h2 className="text-[14px] font-semibold text-[#141413]">Recent Activity</h2>
              <Button variant="ghost" size="xs" onClick={() => onNavigate("compliance")}>
                Audit Log <ArrowRight className="h-3 w-3" />
              </Button>
            </div>
            {recentActivity.length === 0 ? (
              <div className="px-5 py-9 text-center text-[12.5px] text-[#8a8a83]">
                No approval decisions or live inbox events recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-[#efefec]">
                {recentActivity.map((ev) => (
                  <div
                    key={ev.id}
                    onClick={() => ev.appId && onSelectApplication(ev.appId)}
                    className={`flex items-start gap-3 px-5 py-3 text-[12px] ${
                      ev.appId ? "cursor-pointer hover:bg-[#fbfbfa]" : ""
                    }`}
                  >
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#e6e6e2] bg-[#f7f7f5] text-[#575752]">
                      {ev.kind === "audit" ? (
                        <Clock className="h-3.5 w-3.5" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium capitalize text-[#141413]">{ev.title}</p>
                      <p className="truncate text-[11.5px] text-[#7a7a73]">{ev.subtitle}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] text-[#8a8a83] tabular-nums">
                      {new Date(ev.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Surface>
        </div>
      </div>

      {/* Quick recent applications table when items exist */}
      {applications.length > 0 && (
        <Surface className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
            <h2 className="text-[14px] font-semibold text-[#141413]">Latest Incoming Applications</h2>
            <Button variant="ghost" size="xs" onClick={() => onNavigate("queue")}>
              Open workspace <ArrowRight className="h-3 w-3" />
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-[#efefec] bg-[#fbfbfa] text-[11px] font-medium uppercase tracking-[0.04em] text-[#8a8a83]">
                <tr>
                  <th className="px-5 py-2.5">Sender</th>
                  <th className="px-3 py-2.5">Pipeline</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Score</th>
                  <th className="px-5 py-2.5 text-right">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efefec]">
                {applications.slice(0, 6).map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => onSelectApplication(a.id)}
                    className="cursor-pointer transition-colors hover:bg-[#fbfbfa]"
                  >
                    <td className="px-5 py-2.5">
                      <div className="font-medium text-[#141413]">{a.sender_name || a.sender_email}</div>
                      <div className="text-[11px] text-[#8a8a83]">{a.subject || a.sender_email}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[#575752]">{a.pipeline_name}</td>
                    <td className="px-3 py-2.5">
                      <StateBadge state={a.current_state} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <ScorePill score={a.overall_score} />
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-[11px] text-[#8a8a83] tabular-nums">
                      {new Date(a.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Surface>
      )}
    </div>
  );
}
