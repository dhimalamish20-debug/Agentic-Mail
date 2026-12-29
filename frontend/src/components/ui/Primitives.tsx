"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

/* ============================================================
   BUTTONS
   ============================================================ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "approve" | "danger";
type ButtonSize = "xs" | "sm" | "md";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const BTN_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[#18181b] text-white border border-[#18181b] hover:bg-[#27272a] shadow-[0_1px_2px_rgba(0,0,0,0.08)]",
  secondary:
    "bg-white text-[#141413] border border-[#d4d4ce] hover:bg-[#f7f7f5] hover:border-[#b8b8b0] shadow-[0_1px_2px_rgba(0,0,0,0.03)]",
  ghost:
    "bg-transparent text-[#575752] border border-transparent hover:bg-[#efefec] hover:text-[#141413]",
  approve:
    "bg-[#047857] text-white border border-[#047857] hover:bg-[#065f46] shadow-[0_1px_2px_rgba(4,120,87,0.18)]",
  danger:
    "bg-white text-[#b91c1c] border border-[#fecaca] hover:bg-[#fef2f2] hover:border-[#fca5a5]",
};

const BTN_SIZES: Record<ButtonSize, string> = {
  xs: "h-7 px-2.5 text-[11px] gap-1 rounded-md",
  sm: "h-8 px-3 text-[12px] gap-1.5 rounded-lg",
  md: "h-9 px-3.5 text-[13px] gap-1.5 rounded-lg",
};

export function Button({
  variant = "secondary",
  size = "sm",
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/30 disabled:cursor-not-allowed disabled:opacity-50 ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
    />
  );
}

/* ============================================================
   FORM INPUTS
   ============================================================ */

export const inputBaseClass =
  "w-full rounded-lg border border-[#d4d4ce] bg-white px-3 text-[13px] text-[#141413] placeholder:text-[#8a8a83] transition-colors focus:border-[#1d4ed8] focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]/15 disabled:bg-[#f7f7f5] disabled:text-[#8a8a83]";

export function Input({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`h-9 ${inputBaseClass} ${className}`} />;
}

export function Select({ className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`h-9 ${inputBaseClass} ${className}`} />;
}

export function Textarea({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`py-2 leading-relaxed ${inputBaseClass} ${className}`} />;
}

export function FieldLabel({
  children,
  hint,
}: {
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <label className="text-[12px] font-medium text-[#3f3f3a]">{children}</label>
      {hint && <span className="text-[11px] text-[#8a8a83]">{hint}</span>}
    </div>
  );
}

/* ============================================================
   SURFACES & HEADERS
   ============================================================ */

export function Surface({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-[#e6e6e2] bg-white shadow-[0_1px_2px_rgba(20,20,19,0.03)] ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#141413]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-[#575752]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ============================================================
   EMPTY & LOADING STATES
   ============================================================ */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#d4d4ce] bg-white px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#e6e6e2] bg-[#f7f7f5] text-[#575752]">
        {icon}
      </div>
      <h3 className="mt-3 text-[14px] font-semibold text-[#141413]">{title}</h3>
      <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-[#575752]">{description}</p>
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="divide-y divide-[#efefec] rounded-xl border border-[#e6e6e2] bg-white">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5 animate-pulse">
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-44 rounded bg-[#efefec]" />
            <div className="h-2.5 w-64 rounded bg-[#f5f5f2]" />
          </div>
          <div className="h-6 w-20 rounded-md bg-[#efefec]" />
        </div>
      ))}
    </div>
  );
}

/* ============================================================
   CONFIRMATION DIALOG
   ============================================================ */

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  confirmVariant = "primary",
  busy = false,
  extraContent,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  confirmVariant?: ButtonVariant;
  busy?: boolean;
  extraContent?: React.ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-xl border border-[#e6e6e2] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-semibold text-[#141413]">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md p-1 text-[#8a8a83] hover:bg-[#f2f2ef] hover:text-[#141413]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[#575752]">{description}</p>
        {extraContent && <div className="mt-3">{extraContent}</div>}
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant={confirmVariant} onClick={onConfirm} disabled={busy}>
            {busy ? "Processing..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   TOAST NOTIFICATIONS
   ============================================================ */

export interface ToastItem {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[12.5px] shadow-lg ${
            t.type === "success"
              ? "border-[#a7f3d0] bg-white text-[#141413]"
              : t.type === "error"
              ? "border-[#fecaca] bg-white text-[#141413]"
              : "border-[#e6e6e2] bg-white text-[#141413]"
          }`}
        >
          {t.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]" />
          ) : t.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#b91c1c]" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1d4ed8]" />
          )}
          <span className="flex-1 leading-snug">{t.message}</span>
          <button
            onClick={() => onDismiss(t.id)}
            className="rounded p-0.5 text-[#8a8a83] hover:bg-[#f2f2ef] hover:text-[#141413]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
