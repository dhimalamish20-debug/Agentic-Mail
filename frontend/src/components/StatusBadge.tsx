"use client";

import { CheckCircle2, Clock, AlertTriangle, XCircle, ShieldAlert } from "lucide-react";

const STATE_STYLES: Record<string, { label: string; classes: string }> = {
  AWAITING_HUMAN_APPROVAL: {
    label: "Waiting for Approval",
    classes: "bg-amber-50 text-amber-800 border-amber-200",
  },
  APPROVED_AND_SENT: {
    label: "Approved & Sent",
    classes: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  BLOCK3_QA_SENT: {
    label: "Block 3: Q&A Sent",
    classes: "bg-sky-50 text-sky-800 border-sky-200",
  },
  WAITING_FOR_CV: {
    label: "Waiting for CV",
    classes: "bg-orange-50 text-orange-800 border-orange-200",
  },
  BLOCK2_BORDERLINE: {
    label: "Borderline / Maybe",
    classes: "bg-violet-50 text-violet-800 border-violet-200",
  },
  BLOCK2_REJECTED: {
    label: "Screened Out (Block 2)",
    classes: "bg-rose-50 text-rose-800 border-rose-200",
  },
  BLOCK3_REJECTED: {
    label: "Screened Out (Q&A)",
    classes: "bg-rose-50 text-rose-800 border-rose-200",
  },
  HUMAN_REJECTED: {
    label: "Rejected by Manager",
    classes: "bg-slate-100 text-slate-700 border-slate-200",
  },
  BLOCK1_PARSED: {
    label: "Block 1 Parsed",
    classes: "bg-blue-50 text-blue-800 border-blue-200",
  },
  BLOCK2_PASSED: {
    label: "Block 2 Passed",
    classes: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  RECEIVED: {
    label: "Received",
    classes: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

export function StateBadge({ state }: { state: string }) {
  const cfg = STATE_STYLES[state] || {
    label: state,
    classes: "bg-slate-100 text-slate-700 border-slate-200",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.classes}`}>
      {cfg.label}
    </span>
  );
}

export function ScorePill({ score }: { score?: number | null }) {
  if (score === null || score === undefined) {
    return (
      <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">
        Pending
      </span>
    );
  }
  const color =
    score >= 80
      ? "bg-emerald-600 text-white"
      : score >= 65
      ? "bg-amber-500 text-white"
      : "bg-rose-600 text-white";
  return (
    <span className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold tracking-tight ${color}`}>
      {score}/100
    </span>
  );
}

export function BlockChecklist({
  b1,
  b2,
  b3,
  state,
}: {
  b1: boolean;
  b2: boolean;
  b3: boolean;
  state: string;
}) {
  const items = [
    { label: "B1 Doc", passed: b1, waiting: state === "WAITING_FOR_CV", failed: false },
    {
      label: "B2 Criteria",
      passed: b2,
      waiting: state === "BLOCK2_BORDERLINE",
      failed: state === "BLOCK2_REJECTED",
    },
    {
      label: "B3 Q&A",
      passed: b3,
      waiting: state === "BLOCK3_QA_SENT",
      failed: state === "BLOCK3_REJECTED",
    },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {items.map((item) => (
        <span
          key={item.label}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
            item.passed
              ? "bg-emerald-50 text-emerald-700"
              : item.failed
              ? "bg-rose-50 text-rose-700"
              : item.waiting
              ? "bg-amber-50 text-amber-700"
              : "bg-slate-100 text-slate-500"
          }`}
        >
          {item.passed ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : item.failed ? (
            <XCircle className="h-3.5 w-3.5" />
          ) : item.waiting ? (
            <Clock className="h-3.5 w-3.5" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5 opacity-40" />
          )}
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function InjectionAlertBadge({ notes }: { notes?: string | null }) {
  return (
    <span
      title={notes || "Suspicious instruction-like text detected inside untrusted document"}
      className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700"
    >
      <ShieldAlert className="h-3.5 w-3.5" />
      Prompt Injection Flagged
    </span>
  );
}
