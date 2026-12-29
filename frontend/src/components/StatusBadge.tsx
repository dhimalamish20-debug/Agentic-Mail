"use client";

import { ShieldAlert } from "lucide-react";

const STATE_CONFIG: Record<string, { label: string; dot: string; badge: string }> = {
  AWAITING_HUMAN_APPROVAL: {
    label: "Awaiting Approval",
    dot: "bg-[#d97706]",
    badge: "bg-[#fffbeb] text-[#92400e] border-[#fde68a]",
  },
  APPROVED_AND_SENT: {
    label: "Approved & Sent",
    dot: "bg-[#059669]",
    badge: "bg-[#ecfdf5] text-[#065f46] border-[#a7f3d0]",
  },
  BLOCK3_QA_SENT: {
    label: "Q&A Follow-Up",
    dot: "bg-[#2563eb]",
    badge: "bg-[#eff6ff] text-[#1e40af] border-[#bfdbfe]",
  },
  WAITING_FOR_CV: {
    label: "Waiting for CV",
    dot: "bg-[#ea580c]",
    badge: "bg-[#fff7ed] text-[#9a3412] border-[#fed7aa]",
  },
  WAITING_FOR_AI_BUDGET: {
    label: "Waiting for AI Budget",
    dot: "bg-[#d97706]",
    badge: "bg-[#fffbeb] text-[#92400e] border-[#fde68a]",
  },
  BLOCK2_BORDERLINE: {
    label: "Borderline",
    dot: "bg-[#7c3aed]",
    badge: "bg-[#f5f3ff] text-[#5b21b6] border-[#ddd6fe]",
  },
  BLOCK2_REJECTED: {
    label: "Screened Out (B2)",
    dot: "bg-[#dc2626]",
    badge: "bg-[#fef2f2] text-[#991b1b] border-[#fecaca]",
  },
  BLOCK3_REJECTED: {
    label: "Screened Out (Q&A)",
    dot: "bg-[#dc2626]",
    badge: "bg-[#fef2f2] text-[#991b1b] border-[#fecaca]",
  },
  HUMAN_REJECTED: {
    label: "Rejected",
    dot: "bg-[#71717a]",
    badge: "bg-[#f4f4f5] text-[#3f3f46] border-[#e4e4e7]",
  },
  BLOCK1_PARSED: {
    label: "Doc Parsed",
    dot: "bg-[#2563eb]",
    badge: "bg-[#eff6ff] text-[#1e40af] border-[#bfdbfe]",
  },
  BLOCK2_PASSED: {
    label: "Criteria Passed",
    dot: "bg-[#059669]",
    badge: "bg-[#ecfdf5] text-[#065f46] border-[#a7f3d0]",
  },
  RECEIVED: {
    label: "Received",
    dot: "bg-[#71717a]",
    badge: "bg-[#f4f4f5] text-[#3f3f46] border-[#e4e4e7]",
  },
};

export function StateBadge({ state }: { state: string }) {
  const cfg = STATE_CONFIG[state] || {
    label: state.replace(/_/g, " "),
    dot: "bg-[#71717a]",
    badge: "bg-[#f4f4f5] text-[#3f3f46] border-[#e4e4e7]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cfg.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

export function ScorePill({ score }: { score?: number | null }) {
  if (score === null || score === undefined) {
    return (
      <span className="inline-flex items-center rounded-md border border-[#e6e6e2] bg-[#f7f7f5] px-2 py-0.5 font-mono text-[11px] font-medium text-[#8a8a83] tabular-nums">
        —
      </span>
    );
  }
  const styles =
    score >= 80
      ? "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46]"
      : score >= 65
      ? "border-[#fde68a] bg-[#fffbeb] text-[#92400e]"
      : "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]";

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${styles}`}
    >
      {score}
      <span className="opacity-55">/100</span>
    </span>
  );
}

export function BlockChecklist({
  b1,
  b2,
  b3,
  state,
  compact = false,
}: {
  b1: boolean;
  b2: boolean;
  b3: boolean;
  state: string;
  compact?: boolean;
}) {
  const stages = [
    { key: "B1", label: "Doc", passed: b1, active: state === "WAITING_FOR_CV", failed: false },
    {
      key: "B2",
      label: "Criteria",
      passed: b2,
      active: state === "BLOCK2_BORDERLINE",
      failed: state === "BLOCK2_REJECTED",
    },
    {
      key: "B3",
      label: "Q&A",
      passed: b3,
      active: state === "BLOCK3_QA_SENT",
      failed: state === "BLOCK3_REJECTED",
    },
  ];

  return (
    <div className="inline-flex items-center gap-1">
      {stages.map((s) => {
        const cls = s.passed
          ? "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46]"
          : s.failed
          ? "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]"
          : s.active
          ? "border-[#fde68a] bg-[#fffbeb] text-[#92400e]"
          : "border-[#e6e6e2] bg-[#f7f7f5] text-[#8a8a83]";
        return (
          <span
            key={s.key}
            title={`${s.key} ${s.label}: ${
              s.passed ? "Passed" : s.failed ? "Failed" : s.active ? "In Progress" : "Pending"
            }`}
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${cls}`}
          >
            <span>{s.passed ? "✓" : s.failed ? "×" : s.active ? "•" : "○"}</span>
            <span>{compact ? s.key : `${s.key} ${s.label}`}</span>
          </span>
        );
      })}
    </div>
  );
}

export function InjectionAlertBadge({ notes }: { notes?: string | null }) {
  return (
    <span
      title={notes || "Suspicious instruction-like text detected inside untrusted document"}
      className="inline-flex items-center gap-1 rounded-md border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 text-[11px] font-medium text-[#b91c1c]"
    >
      <ShieldAlert className="h-3 w-3" />
      Injection Flagged
    </span>
  );
}
