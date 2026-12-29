"use client";

import { useState } from "react";
import { Lock, Mail, PauseCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { api, MailboxStatus } from "@/lib/api";
import { Button, FieldLabel, Input, PageHeader, Surface } from "./ui/Primitives";

interface Props {
  mailbox: MailboxStatus | null;
  onUpdated: () => void;
  onOpenApplication: (id: number) => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
}

export function EmailConnectPanel({ mailbox, onUpdated, onOpenApplication, onToast }: Props) {
  const [provider, setProvider] = useState<"gmail" | "outlook" | "custom">("gmail");
  const [emailUser, setEmailUser] = useState(mailbox?.email_user || "");
  const [appPassword, setAppPassword] = useState("");
  const [imapHost, setImapHost] = useState(mailbox?.imap_host || "imap.gmail.com");
  const [imapPort, setImapPort] = useState(mailbox?.imap_port || 993);
  const [smtpHost, setSmtpHost] = useState(mailbox?.smtp_host || "smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState(mailbox?.smtp_port || 587);
  const [pollSeconds, setPollSeconds] = useState(mailbox?.poll_seconds || 15);
  const [fromName, setFromName] = useState("Hiring Team");
  const [onlyNewFromNow, setOnlyNewFromNow] = useState(true);
  const [updatePipelines, setUpdatePipelines] = useState(true);

  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setBusy("connect");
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
      onToast(
        "success",
        `${res.message}${
          res.updated_pipelines > 0 ? ` Updated ${res.updated_pipelines} pipeline(s).` : ""
        }`
      );
      onUpdated();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to connect mailbox");
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncNow() {
    setBusy("sync");
    try {
      const res = await api.syncMailboxNow(true);
      if (res.status === "error") {
        onToast("error", res.error || "Sync failed");
      } else {
        onToast(
          "success",
          `Inbox synced: ${res.processed} new email(s) processed, ${res.ignored} filtered.`
        );
      }
      onUpdated();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Sync failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    setBusy("disconnect");
    try {
      const res = await api.disconnectMailbox();
      onToast("info", res.message);
      onUpdated();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Could not pause auto-sync");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connect Email"
        description="Link a company inbox via IMAP/SMTP for continuous incoming email ingestion and automated screening."
        actions={
          <>
            {mailbox?.email_user && (
              <Button variant="secondary" onClick={handleSyncNow} disabled={busy !== null}>
                <RefreshCw className={`h-3.5 w-3.5 ${busy === "sync" ? "animate-spin" : ""}`} />
                {busy === "sync" ? "Checking Inbox..." : "Sync Unread Now"}
              </Button>
            )}
            {mailbox?.running && (
              <Button variant="danger" onClick={handleDisconnect} disabled={busy !== null}>
                <PauseCircle className="h-3.5 w-3.5" />
                Pause Sync
              </Button>
            )}
          </>
        }
      />

      {/* Compact Connection Status Bar */}
      <Surface className="overflow-hidden">
        <div className="grid grid-cols-2 divide-y divide-[#efefec] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-3">
            <div className="text-[11px] font-medium text-[#7a7a73]">Listener Status</div>
            <div className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold">
              <span
                className={`h-2 w-2 rounded-full ${
                  mailbox?.running ? "bg-[#059669]" : "bg-[#a8a8a0]"
                }`}
              />
              <span className={mailbox?.running ? "text-[#047857]" : "text-[#575752]"}>
                {mailbox?.running ? "Live Auto-Sync" : "Disconnected / Paused"}
              </span>
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-medium text-[#7a7a73]">Connected Mailbox</div>
            <div className="mt-1 truncate font-mono text-[12.5px] font-medium text-[#141413]">
              {mailbox?.email_user || "Not configured"}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-medium text-[#7a7a73]">Last Polled</div>
            <div className="mt-1 font-mono text-[12.5px] text-[#3f3f3a] tabular-nums">
              {mailbox?.last_poll_at
                ? new Date(mailbox.last_poll_at).toLocaleTimeString()
                : "Never"}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-medium text-[#7a7a73]">Session Volume</div>
            <div className="mt-1 font-mono text-[12.5px] text-[#141413] tabular-nums">
              {mailbox?.processed_count ?? 0} processed · {mailbox?.ignored_count ?? 0} filtered
            </div>
          </div>
        </div>
      </Surface>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 7 cols: Configuration Form */}
        <div className="space-y-6 lg:col-span-7">
          <Surface className="p-5">
            <h2 className="text-[14px] font-semibold text-[#141413]">Mailbox Connection Settings</h2>
            <p className="mt-0.5 text-[12px] text-[#7a7a73]">
              Credentials are encrypted at rest in PostgreSQL so auto-sync resumes automatically after server restarts.
            </p>

            {mailbox?.last_error && (
              <div className="mt-3 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[12px] text-[#991b1b]">
                Last sync error: {mailbox.last_error}
              </div>
            )}

            <form onSubmit={handleConnect} className="mt-5 space-y-4">
              <div>
                <FieldLabel>Provider</FieldLabel>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["gmail", "Gmail / Workspace", "imap.gmail.com"],
                      ["outlook", "Outlook / 365", "outlook.office365.com"],
                      ["custom", "Custom IMAP", "Any mail server"],
                    ] as const
                  ).map(([key, title, sub]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setProvider(key)}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        provider === key
                          ? "border-[#141413] bg-[#f7f7f5] text-[#141413]"
                          : "border-[#e6e6e2] bg-white text-[#575752] hover:bg-[#fbfbfa]"
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold">{title}</div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#8a8a83]">{sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <FieldLabel>Company Intake Email *</FieldLabel>
                  <Input
                    required
                    type="email"
                    value={emailUser}
                    onChange={(e) => setEmailUser(e.target.value)}
                    placeholder="careers@company.com"
                  />
                </div>
                <div>
                  <FieldLabel
                    hint={
                      <span className="inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" /> Encrypted
                      </span>
                    }
                  >
                    App Password *
                  </FieldLabel>
                  <Input
                    required
                    type="password"
                    value={appPassword}
                    onChange={(e) => setAppPassword(e.target.value)}
                    placeholder="16-character App Password"
                  />
                </div>
              </div>

              {provider === "custom" && (
                <div className="grid gap-3.5 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <FieldLabel>IMAP Host *</FieldLabel>
                    <Input
                      required
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>IMAP Port</FieldLabel>
                    <Input
                      type="number"
                      value={imapPort}
                      onChange={(e) => setImapPort(Number(e.target.value))}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>SMTP Host *</FieldLabel>
                    <Input
                      required
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>SMTP Port</FieldLabel>
                    <Input
                      type="number"
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <FieldLabel>Sender Display Name</FieldLabel>
                  <Input
                    value={fromName}
                    onChange={(e) => setFromName(e.target.value)}
                    placeholder="Acme Hiring Team"
                  />
                </div>
                <div>
                  <FieldLabel>Polling Cadence (seconds)</FieldLabel>
                  <Input
                    type="number"
                    min={5}
                    max={300}
                    value={pollSeconds}
                    onChange={(e) => setPollSeconds(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] p-3.5 text-[12px] text-[#3f3f3a]">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={onlyNewFromNow}
                    onChange={(e) => setOnlyNewFromNow(e.target.checked)}
                  />
                  Only process newly arriving emails from now onward (never touch historical unread mail)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={updatePipelines}
                    onChange={(e) => setUpdatePipelines(e.target.checked)}
                  />
                  Update `.local` pipeline intake addresses to match this mailbox
                </label>
              </div>

              <div className="pt-1">
                <Button type="submit" variant="primary" size="md" disabled={busy !== null}>
                  <Mail className="h-3.5 w-3.5" />
                  {busy === "connect" ? "Verifying Credentials..." : "Test & Activate Live Sync"}
                </Button>
              </div>
            </form>
          </Surface>
        </div>

        {/* Right 5 cols: Live Event Stream + Setup Reference */}
        <div className="space-y-6 lg:col-span-5">
          <Surface className="overflow-hidden">
            <div className="border-b border-[#efefec] px-5 py-3.5">
              <h3 className="text-[13.5px] font-semibold text-[#141413]">Live Ingestion Log</h3>
              <p className="text-[11.5px] text-[#7a7a73]">Recent incoming messages detected by IMAP.</p>
            </div>
            {!mailbox?.recent_events?.length ? (
              <div className="px-5 py-10 text-center text-[12.5px] text-[#8a8a83]">
                No live emails ingested during this server session yet.
              </div>
            ) : (
              <div className="divide-y divide-[#efefec]">
                {mailbox.recent_events.map((ev, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 px-5 py-3 text-[12px]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#141413]">
                        {ev.sender_email} · {ev.subject || "(No subject)"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#7a7a73]">
                        {ev.attachments} file(s) · {ev.current_state || ev.status} ·{" "}
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                    {ev.application_id && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => onOpenApplication(ev.application_id!)}
                      >
                        Open
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Surface>

          <Surface className="p-5 text-[12px] space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#141413]">
              <ShieldCheck className="h-4 w-4 text-[#047857]" />
              Gmail App Password Setup
            </h3>
            <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed text-[#575752]">
              <li>Enable 2-Step Verification on your Google Account.</li>
              <li>
                Open <span className="font-mono text-[11px] text-[#141413]">myaccount.google.com/apppasswords</span> and generate a 16-character App Password.
              </li>
              <li>Paste it here. If hosted on Render Free Tier (which blocks outbound SMTP ports), configure a free Brevo or Resend HTTPS key under <strong>Settings</strong> for outbound replies.</li>
            </ol>
          </Surface>
        </div>
      </div>
    </div>
  );
}
