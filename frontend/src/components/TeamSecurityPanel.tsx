"use client";

import { useEffect, useState } from "react";
import {
  Users,
  UserPlus,
  Copy,
  Check,
  KeyRound,
  ShieldCheck,
  RefreshCw,
  UserX,
  UserCheck,
} from "lucide-react";
import { api, AuthUser, SecuritySettings, TeamInvite } from "@/lib/api";

interface Props {
  currentUser: AuthUser;
  onUpdated: () => void;
}

export function TeamSecurityPanel({ currentUser, onUpdated }: Props) {
  const isAdmin = currentUser.role === "admin";

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [secSettings, setSecSettings] = useState<SecuritySettings | null>(null);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "reviewer">("reviewer");
  const [copiedId, setCopiedId] = useState<number | string | null>(null);

  // AI & Webhook Settings
  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "openai" | "local">("auto");
  const [geminiKey, setGeminiKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [brevoKey, setBrevoKey] = useState("");
  const [resendKey, setResendKey] = useState("");
  const [emailFrom, setEmailFrom] = useState("");
  const [slackWebhook, setSlackWebhook] = useState("");

  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function refresh() {
    const uList = await api.listUsers();
    setUsers(uList);
    if (isAdmin) {
      const [invList, sec] = await Promise.all([api.listInvites(), api.getSecuritySettings()]);
      setInvites(invList);
      setSecSettings(sec);
      setLlmProvider((sec.llm_provider as "auto" | "gemini" | "openai" | "local") || "auto");
    }
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  function copyText(text: string, id: number | string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy("invite");
    setFeedback(null);
    try {
      const created = await api.createInvite({ email: inviteEmail, role: inviteRole });
      setInviteEmail("");
      setFeedback({
        type: "success",
        text: `Invite link generated for ${created.email}! Copy and send it privately to your co-founder.`,
      });
      await refresh();
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to create invite" });
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleUser(userId: number) {
    setBusy(`user-${userId}`);
    try {
      await api.toggleUserActive(userId);
      await refresh();
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to update user" });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveAI(e: React.FormEvent, rotateWebhook = false) {
    e.preventDefault();
    setBusy("ai");
    setFeedback(null);
    try {
      const res = await api.updateAISettings({
        llm_provider: llmProvider,
        gemini_api_key: geminiKey || undefined,
        openai_api_key: openaiKey || undefined,
        brevo_api_key: brevoKey || undefined,
        resend_api_key: resendKey || undefined,
        email_from_address: emailFrom || undefined,
        slack_webhook_url: slackWebhook || undefined,
        rotate_webhook_secret: rotateWebhook,
      });
      setGeminiKey("");
      setOpenaiKey("");
      setBrevoKey("");
      setResendKey("");
      setFeedback({ type: "success", text: res.message });
      await refresh();
      onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save settings" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Invite-Only Team Management */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Users className="h-5 w-5 text-indigo-600" />
              Co-Founders &amp; Team Access (Invite-Only)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Public registration is permanently disabled. Only invited team members can view CVs or approve emails.
            </p>
          </div>

          {isAdmin && (
            <form onSubmit={handleInvite} className="flex flex-wrap gap-2 rounded-xl bg-slate-50 p-3 text-xs">
              <input
                required
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="cofounder@yourstartup.com"
                className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "admin" | "reviewer")}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="reviewer">Reviewer (Approve/Reject)</option>
                <option value="admin">Admin (Full Control)</option>
              </select>
              <button
                type="submit"
                disabled={busy === "invite"}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Generate Invite Link
              </button>
            </form>
          )}

          {/* Active Team Members */}
          <div className="space-y-2 text-xs">
            <p className="text-[11px] font-bold uppercase text-slate-500">Team Members ({users.length})</p>
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5"
              >
                <div>
                  <p className="font-bold text-slate-900">
                    {u.full_name}{" "}
                    <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-indigo-700">
                      {u.role}
                    </span>
                    {!u.is_active && (
                      <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700">
                        Revoked
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-500">{u.email}</p>
                </div>
                {isAdmin && u.id !== currentUser.id && (
                  <button
                    onClick={() => handleToggleUser(u.id)}
                    disabled={busy === `user-${u.id}`}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                      u.is_active
                        ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    }`}
                  >
                    {u.is_active ? <UserX className="h-3 w-3" /> : <UserCheck className="h-3 w-3" />}
                    {u.is_active ? "Revoke" : "Restore"}
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Pending Invite Links */}
          {isAdmin && invites.filter((i) => !i.used).length > 0 && (
            <div className="space-y-2 pt-2 text-xs">
              <p className="text-[11px] font-bold uppercase text-slate-500">Active Invite Links</p>
              {invites
                .filter((i) => !i.used)
                .map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 truncate">
                        {inv.email} ({inv.role})
                      </p>
                      <code className="block truncate text-[10px] text-indigo-700">{inv.invite_url}</code>
                    </div>
                    <button
                      onClick={() => copyText(inv.invite_url, inv.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white border border-indigo-200 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      {copiedId === inv.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedId === inv.id ? "Copied" : "Copy Link"}
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>

        {/* Admin-Only AI Key & Webhook Secret Panel */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <KeyRound className="h-5 w-5 text-emerald-600" />
              AI Engine Keys &amp; Webhook Security
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Saved privately into your server&apos;s gitignored <code className="rounded bg-slate-100 px-1">.env</code> — never exposed in GitHub.
            </p>
          </div>

          {!isAdmin ? (
            <p className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
              Only Admin accounts can modify AI API keys and webhook secrets.
            </p>
          ) : (
            <form onSubmit={(e) => handleSaveAI(e, false)} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700">AI Provider Mode</label>
                <select
                  value={llmProvider}
                  onChange={(e) => setLlmProvider(e.target.value as "auto" | "gemini" | "openai" | "local")}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                >
                  <option value="auto">Auto (Gemini → OpenAI → Local fallback)</option>
                  <option value="gemini">Google Gemini (Recommended)</option>
                  <option value="openai">OpenAI (GPT-4o / 4o-mini)</option>
                  <option value="local">Local Deterministic (Free / Offline)</option>
                </select>
              </div>

              <div>
                <label className="flex items-center justify-between font-semibold text-slate-700">
                  <span>Gemini API Key</span>
                  <span className={secSettings?.gemini_configured ? "text-emerald-600" : "text-slate-400"}>
                    {secSettings?.gemini_configured ? "✓ Key Saved" : "Not set"}
                  </span>
                </label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="AIzaSy... (leave blank to keep existing)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="flex items-center justify-between font-semibold text-slate-700">
                  <span>OpenAI API Key (Optional)</span>
                  <span className={secSettings?.openai_configured ? "text-emerald-600" : "text-slate-400"}>
                    {secSettings?.openai_configured ? "✓ Key Saved" : "Not set"}
                  </span>
                </label>
                <input
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  placeholder="sk-... (leave blank to keep existing)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="flex items-center justify-between font-semibold text-slate-700">
                  <span>Brevo API Key (Best for Gmail on Render — 300 free emails/day, no domain needed)</span>
                  <span className={secSettings?.brevo_configured ? "text-emerald-600" : "text-slate-400"}>
                    {secSettings?.brevo_configured ? "✓ Key Saved" : "Not set"}
                  </span>
                </label>
                <input
                  type="password"
                  value={brevoKey}
                  onChange={(e) => setBrevoKey(e.target.value)}
                  placeholder="xkeysib-... (free at brevo.com — sends from your verified Gmail over HTTPS)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="flex items-center justify-between font-semibold text-slate-700">
                  <span>Resend API Key (Optional — best when you have a custom domain)</span>
                  <span className={secSettings?.resend_configured ? "text-emerald-600" : "text-slate-400"}>
                    {secSettings?.resend_configured ? "✓ Key Saved" : "Not set"}
                  </span>
                </label>
                <input
                  type="password"
                  value={resendKey}
                  onChange={(e) => setResendKey(e.target.value)}
                  placeholder="re_... (free 3,000 emails/mo at resend.com)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">
                  Outbound From Email (e.g., onboarding@resend.dev or your verified domain)
                </label>
                <input
                  value={emailFrom}
                  onChange={(e) => setEmailFrom(e.target.value)}
                  placeholder={secSettings?.email_from_address || "onboarding@resend.dev"}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">Slack Incoming Webhook URL (Optional)</label>
                <input
                  value={slackWebhook}
                  onChange={(e) => setSlackWebhook(e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <button
                type="submit"
                disabled={busy === "ai"}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" />
                {busy === "ai" ? "Saving..." : "Save AI & Security Keys"}
              </button>

              {/* Webhook Secret Box */}
              {secSettings && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">Inbound Webhook Secret</span>
                    <button
                      type="button"
                      onClick={(e) => handleSaveAI(e, true)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Rotate Secret
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Include header <code>{secSettings.webhook_header_name}</code> (or <code>?secret=...</code>) when configuring Postmark/Resend webhooks so nobody can spoof inbound emails.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-800">
                      {secSettings.webhook_secret || "(disabled)"}
                    </code>
                    {secSettings.webhook_secret && (
                      <button
                        type="button"
                        onClick={() => copyText(secSettings.webhook_secret, "whsec")}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {copiedId === "whsec" ? "Copied" : "Copy"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
