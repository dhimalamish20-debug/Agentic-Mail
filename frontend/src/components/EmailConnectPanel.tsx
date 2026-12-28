"use client";

import { useState } from "react";
import {
  Mail,
  CheckCircle2,
  RefreshCw,
  PauseCircle,
  ShieldCheck,
  AlertCircle,
  Zap,
  Lock,
} from "lucide-react";
import { api, MailboxStatus } from "@/lib/api";

interface Props {
  mailbox: MailboxStatus | null;
  onUpdated: () => void;
  onOpenApplication: (id: number) => void;
}

export function EmailConnectPanel({ mailbox, onUpdated, onOpenApplication }: Props) {
  const [provider, setProvider] = useState<"gmail" | "outlook" | "custom">("gmail");
  const [emailUser, setEmailUser] = useState(mailbox?.email_user || "");
  const [appPassword, setAppPassword] = useState("");
  const [imapHost, setImapHost] = useState(mailbox?.imap_host || "imap.gmail.com");
  const [imapPort, setImapPort] = useState(mailbox?.imap_port || 993);
  const [smtpHost, setSmtpHost] = useState(mailbox?.smtp_host || "smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState(mailbox?.smtp_port || 587);
  const [pollSeconds, setPollSeconds] = useState(mailbox?.poll_seconds || 15);
  const [fromName, setFromName] = useState("Company Hiring Team");
  const [onlyNewFromNow, setOnlyNewFromNow] = useState(true);
  const [updatePipelines, setUpdatePipelines] = useState(true);

  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setBusy("connect");
    setFeedback(null);
    try {
      const res = await api.configureMailbox({
        provider,
        email_user: emailUser.trim(),
        app_password: appPassword.trim(),
        imap_host: provider === "custom" ? imapHost : undefined,
        imap_port: provider === "custom" ? Number(imapPort) : 993,
        smtp_host: provider === "custom" ? smtpHost : undefined,
        smtp_port: provider === "custom" ? Number(smtpPort) : 587,
        poll_seconds: Number(pollSeconds) || 15,
        only_new_from_now: onlyNewFromNow,
        update_pipelines_intake_email: updatePipelines,
        from_name: fromName.trim() || "Agentic Mail Assistant",
      });
      setAppPassword("");
      setFeedback({
        type: "success",
        text: `${res.message}${res.updated_pipelines > 0 ? ` Updated ${res.updated_pipelines} pipeline intake address(es).` : ""}`,
      });
      onUpdated();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to connect mailbox",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncNow() {
    setBusy("sync");
    setFeedback(null);
    try {
      const res = await api.syncMailboxNow(true);
      if (res.status === "error") {
        setFeedback({ type: "error", text: res.error || "Sync error" });
      } else {
        setFeedback({
          type: "success",
          text: `Inbox checked! Processed ${res.processed} new email(s), ignored ${res.ignored} spam/auto/self email(s).`,
        });
      }
      onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Sync failed" });
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    setBusy("disconnect");
    setFeedback(null);
    try {
      const res = await api.disconnectMailbox();
      setFeedback({ type: "success", text: res.message });
      onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Disconnect failed" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Left 2 cols: Connection Setup Form */}
      <div className="lg:col-span-2 space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Zap className="h-5 w-5 text-emerald-600" />
                Connect Real Company Mailbox (Automatic IMAP + SMTP Sync)
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Once connected, anyone who sends a CV/email to your company inbox is automatically screened through Block 1 → Block 2 → Block 3, receives real Q&amp;A follow-up emails, and lands in your Approval Queue — right from localhost!
              </p>
            </div>
            {mailbox?.running && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                Auto-Sync Live
              </span>
            )}
          </div>

          {feedback && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${
                feedback.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {feedback.type === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <form onSubmit={handleConnect} className="mt-5 space-y-4 text-xs">
            {/* Provider Selector */}
            <div>
              <label className="font-semibold text-slate-700">Email Provider</label>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    ["gmail", "Gmail / Google Workspace", "imap.gmail.com"],
                    ["outlook", "Outlook / Microsoft 365", "outlook.office365.com"],
                    ["custom", "Custom Company IMAP", "Your own mail host"],
                  ] as const
                ).map(([key, title, sub]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProvider(key)}
                    className={`rounded-xl border p-3 text-left transition ${
                      provider === key
                        ? "border-indigo-500 bg-indigo-50/70 text-indigo-950"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                    }`}
                  >
                    <div className="font-bold">{title}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{sub}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="font-semibold text-slate-700">Company Intake Email Address *</label>
                <input
                  required
                  type="email"
                  value={emailUser}
                  onChange={(e) => setEmailUser(e.target.value)}
                  placeholder="yourcompany.hiring@gmail.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 font-semibold text-slate-700">
                  <Lock className="h-3 w-3 text-slate-400" />
                  16-Character App Password *
                </label>
                <input
                  required
                  type="password"
                  value={appPassword}
                  onChange={(e) => setAppPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            {provider === "custom" && (
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">IMAP Host *</label>
                  <input
                    required
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">IMAP Port</label>
                  <input
                    type="number"
                    value={imapPort}
                    onChange={(e) => setImapPort(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">SMTP Host *</label>
                  <input
                    required
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">SMTP Port</label>
                  <input
                    type="number"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="font-semibold text-slate-700">Sender Display Name</label>
                <input
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="Acme Hiring Team"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Auto-Check Interval (seconds)</label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={pollSeconds}
                  onChange={(e) => setPollSeconds(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <label className="flex items-center gap-2 font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={onlyNewFromNow}
                  onChange={(e) => setOnlyNewFromNow(e.target.checked)}
                />
                Safety Guard: Only process brand-new emails arriving from now on (never touch old unread emails)
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={updatePipelines}
                  onChange={(e) => setUpdatePipelines(e.target.checked)}
                />
                Automatically update `.local` pipeline intake addresses to this company email
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={busy !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                <Mail className="h-4 w-4" />
                {busy === "connect" ? "Testing IMAP & SMTP..." : "Test & Activate Live Auto-Sync"}
              </button>

              {mailbox?.email_user && (
                <button
                  type="button"
                  onClick={handleSyncNow}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy === "sync" ? "animate-spin" : ""}`} />
                  {busy === "sync" ? "Checking Inbox..." : "Sync Today's Unread Now"}
                </button>
              )}

              {mailbox?.running && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  Pause Auto-Sync
                </button>
              )}
            </div>
          </form>
        </div>

        {/* Live Sync Activity Feed */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="text-sm font-bold text-slate-900">Live Incoming Email Activity</h3>
          {!mailbox?.recent_events?.length ? (
            <p className="mt-3 rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
              No live emails ingested yet. Connect your company email above, then send a test email with a PDF/DOCX CV from another account!
            </p>
          ) : (
            <div className="mt-3 space-y-2 text-xs">
              {mailbox.recent_events.map((ev, i) => (
                <div
                  key={i}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {ev.sender_email} — {ev.subject || "(No subject)"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {ev.attachments} attachment(s) • {ev.current_state || ev.status}
                      {ev.reason ? ` (${ev.reason})` : ""} • {new Date(ev.timestamp).toLocaleTimeString()}
                    </p>
                  </div>
                  {ev.application_id && (
                    <button
                      onClick={() => onOpenApplication(ev.application_id!)}
                      className="rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                    >
                      Open Dossier
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right col: Gmail App Password 30-second guide & Live Status */}
      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-xs">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Live Sync Status
          </h3>
          <div className="flex justify-between">
            <span className="text-slate-500">Auto-Sync</span>
            <strong className={mailbox?.running ? "text-emerald-700" : "text-slate-600"}>
              {mailbox?.running ? "RUNNING" : "PAUSED / NOT CONNECTED"}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Connected Inbox</span>
            <strong className="truncate max-w-[170px] text-slate-900">
              {mailbox?.email_user || "None"}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Last Checked</span>
            <span className="text-slate-700">
              {mailbox?.last_poll_at ? new Date(mailbox.last_poll_at).toLocaleTimeString() : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Processed / Ignored</span>
            <strong>
              {mailbox?.processed_count ?? 0} / {mailbox?.ignored_count ?? 0}
            </strong>
          </div>
          {mailbox?.last_error && (
            <p className="rounded-lg bg-rose-50 p-2 text-[11px] text-rose-700">{mailbox.last_error}</p>
          )}
        </div>

        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-5 text-xs space-y-2.5">
          <h3 className="text-sm font-bold text-blue-950">How to Get a Gmail App Password (30 sec)</h3>
          <ol className="list-decimal space-y-1.5 pl-4 text-blue-900 leading-relaxed">
            <li>
              Sign in to the Gmail account you want to use as your company intake inbox (e.g.,{" "}
              <code className="rounded bg-white px-1">myhiring@gmail.com</code>).
            </li>
            <li>
              Go to <strong>Google Account → Security → 2-Step Verification</strong> (turn it ON if off).
            </li>
            <li>
              Search <strong>&ldquo;App passwords&rdquo;</strong> at the top of Google Account, type{" "}
              <strong>Agentic Mail</strong>, and click <strong>Create</strong>.
            </li>
            <li>
              Copy the 16-letter password and paste it into the form on the left, then click{" "}
              <strong>Test &amp; Activate Live Auto-Sync</strong>.
            </li>
            <li>
              Now send an email with your PDF/DOCX CV from another email address to your connected Gmail — watch it screen and reply automatically!
            </li>
          </ol>
          <p className="pt-1 text-[11px] text-blue-800">
            <strong>Tip:</strong> Turn on <strong>Shadow Mode</strong> on your pipeline first if you want to verify what AI would reply before letting it email real senders.
          </p>
        </div>
      </div>
    </div>
  );
}
