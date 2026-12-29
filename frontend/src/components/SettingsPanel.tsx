"use client";

import { useEffect, useState } from "react";
import { Ban, Check, Copy, KeyRound, Plus, RefreshCw, Server, ShieldCheck, Trash2 } from "lucide-react";
import { api, AuthUser, BlockedRule, SecuritySettings, SystemStatus } from "@/lib/api";
import { Button, FieldLabel, Input, PageHeader, Select, Surface } from "./ui/Primitives";

interface Props {
  currentUser: AuthUser;
  systemStatus: SystemStatus | null;
  onUpdated: () => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
}

export function SettingsPanel({ currentUser, systemStatus, onUpdated, onToast }: Props) {
  const isAdmin = currentUser.role === "admin";
  const [sec, setSec] = useState<SecuritySettings | null>(null);

  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "openai" | "local">("auto");
  const [geminiKey, setGeminiKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [brevoKey, setBrevoKey] = useState("");
  const [resendKey, setResendKey] = useState("");
  const [emailFrom, setEmailFrom] = useState("");
  const [slackWebhook, setSlackWebhook] = useState("");

  const [dailyReqLimit, setDailyReqLimit] = useState("200");
  const [dailyTokLimit, setDailyTokLimit] = useState("500000");
  const [monthlyBudgetCents, setMonthlyBudgetCents] = useState("1000");
  const [rejectThreshold, setRejectThreshold] = useState("-15");
  const [acceptThreshold, setAcceptThreshold] = useState("35");

  const [blockedRules, setBlockedRules] = useState<BlockedRule[]>([]);
  const [newRuleType, setNewRuleType] = useState<"domain" | "sender">("domain");
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleReason, setNewRuleReason] = useState("");

  const [busy, setBusy] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  async function refresh() {
    if (!isAdmin) return;
    const [s, rules] = await Promise.all([api.getSecuritySettings(), api.listBlockedRules()]);
    setSec(s);
    setBlockedRules(rules);
    setLlmProvider((s.llm_provider as "auto" | "gemini" | "openai" | "local") || "auto");
    if (s.ai_daily_request_limit !== undefined) setDailyReqLimit(String(s.ai_daily_request_limit));
    if (s.ai_daily_token_limit !== undefined) setDailyTokLimit(String(s.ai_daily_token_limit));
    if (s.ai_monthly_budget_cents !== undefined) setMonthlyBudgetCents(String(s.ai_monthly_budget_cents));
    if (s.filter_reject_threshold !== undefined) setRejectThreshold(String(s.filter_reject_threshold));
    if (s.filter_auto_accept_threshold !== undefined) setAcceptThreshold(String(s.filter_auto_accept_threshold));
  }

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    Promise.all([api.getSecuritySettings(), api.listBlockedRules()])
      .then(([s, rules]) => {
        if (!active) return;
        setSec(s);
        setBlockedRules(rules);
        setLlmProvider((s.llm_provider as "auto" | "gemini" | "openai" | "local") || "auto");
        if (s.ai_daily_request_limit !== undefined) setDailyReqLimit(String(s.ai_daily_request_limit));
        if (s.ai_daily_token_limit !== undefined) setDailyTokLimit(String(s.ai_daily_token_limit));
        if (s.ai_monthly_budget_cents !== undefined) setMonthlyBudgetCents(String(s.ai_monthly_budget_cents));
        if (s.filter_reject_threshold !== undefined) setRejectThreshold(String(s.filter_reject_threshold));
        if (s.filter_auto_accept_threshold !== undefined) setAcceptThreshold(String(s.filter_auto_accept_threshold));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin]);

  async function handleSave(e: React.FormEvent, rotateWebhook = false) {
    e.preventDefault();
    setBusy(true);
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
        ai_daily_request_limit: Number(dailyReqLimit) || 200,
        ai_daily_token_limit: Number(dailyTokLimit) || 500000,
        ai_monthly_budget_cents: Number(monthlyBudgetCents) || 1000,
        filter_reject_threshold: Number(rejectThreshold),
        filter_auto_accept_threshold: Number(acceptThreshold),
      });
      setGeminiKey("");
      setOpenaiKey("");
      setBrevoKey("");
      setResendKey("");
      onToast("success", res.message);
      await refresh();
      onUpdated();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddBlockedRule(e: React.FormEvent) {
    e.preventDefault();
    if (!newRulePattern.trim()) return;
    setBusy(true);
    try {
      await api.createBlockedRule({
        rule_type: newRuleType,
        pattern: newRulePattern.trim(),
        reason: newRuleReason.trim() || undefined,
      });
      setNewRulePattern("");
      setNewRuleReason("");
      onToast("success", "Blocked rule added (zero-AI early rejection active)");
      await refresh();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to add blocked rule");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteBlockedRule(id: number) {
    setBusy(true);
    try {
      await api.deleteBlockedRule(id);
      onToast("info", "Blocked rule removed");
      await refresh();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to remove rule");
    } finally {
      setBusy(false);
    }
  }

  function copyWebhookSecret() {
    if (!sec?.webhook_secret) return;
    navigator.clipboard.writeText(sec.webhook_secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure AI model providers, HTTPS outbound mail transports (Brevo / Resend), Slack alerts, and webhook security."
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 8 cols: Integrations & Secrets Form */}
        <div className="lg:col-span-8">
          <Surface className="p-5">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
              <KeyRound className="h-4 w-4 text-[#575752]" />
              AI Models &amp; Outbound Email Keys
            </h2>
            <p className="mt-0.5 text-[12px] text-[#7a7a73]">
              All keys are encrypted at rest in PostgreSQL using authenticated encryption and persist across cloud restarts.
            </p>

            {!isAdmin ? (
              <div className="mt-4 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] p-6 text-center text-[12.5px] text-[#7a7a73]">
                Administrator role required to edit AI engine keys and outbound mail credentials.
              </div>
            ) : (
              <form onSubmit={(e) => handleSave(e, false)} className="mt-5 space-y-4">
                <div>
                  <FieldLabel>AI Screening Mode</FieldLabel>
                  <Select
                    value={llmProvider}
                    onChange={(e) =>
                      setLlmProvider(e.target.value as "auto" | "gemini" | "openai" | "local")
                    }
                  >
                    <option value="auto">Auto (Gemini → OpenAI → Local fallback)</option>
                    <option value="gemini">Google Gemini (Tiered Flash + Pro + Vision OCR)</option>
                    <option value="openai">OpenAI (GPT-4o-mini + GPT-4o)</option>
                    <option value="local">Local Deterministic Engine (Offline / Free)</option>
                  </Select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <FieldLabel
                      hint={
                        <span className={sec?.gemini_configured ? "font-medium text-[#047857]" : ""}>
                          {sec?.gemini_configured ? "✓ Configured" : "Not set"}
                        </span>
                      }
                    >
                      Gemini API Key
                    </FieldLabel>
                    <Input
                      type="password"
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder="AIzaSy... (leave blank to keep)"
                    />
                  </div>
                  <div>
                    <FieldLabel
                      hint={
                        <span className={sec?.openai_configured ? "font-medium text-[#047857]" : ""}>
                          {sec?.openai_configured ? "✓ Configured" : "Not set"}
                        </span>
                      }
                    >
                      OpenAI API Key (Optional)
                    </FieldLabel>
                    <Input
                      type="password"
                      value={openaiKey}
                      onChange={(e) => setOpenaiKey(e.target.value)}
                      placeholder="sk-... (leave blank to keep)"
                    />
                  </div>
                </div>

                <div className="border-t border-[#efefec] pt-4 space-y-4">
                  <div className="text-[12px] font-semibold text-[#141413]">
                    Outbound HTTPS Email Delivery (Works on Render Free Tier)
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel
                        hint={
                          <span className={sec?.brevo_configured ? "font-medium text-[#047857]" : ""}>
                            {sec?.brevo_configured ? "✓ Configured" : "Not set"}
                          </span>
                        }
                      >
                        Brevo API Key (300/day free, Gmail OK)
                      </FieldLabel>
                      <Input
                        type="password"
                        value={brevoKey}
                        onChange={(e) => setBrevoKey(e.target.value)}
                        placeholder="xkeysib-... (leave blank to keep)"
                      />
                    </div>
                    <div>
                      <FieldLabel
                        hint={
                          <span className={sec?.resend_configured ? "font-medium text-[#047857]" : ""}>
                            {sec?.resend_configured ? "✓ Configured" : "Not set"}
                          </span>
                        }
                      >
                        Resend API Key (Custom Domain)
                      </FieldLabel>
                      <Input
                        type="password"
                        value={resendKey}
                        onChange={(e) => setResendKey(e.target.value)}
                        placeholder="re_... (leave blank to keep)"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel>Outbound From Email</FieldLabel>
                      <Input
                        value={emailFrom}
                        onChange={(e) => setEmailFrom(e.target.value)}
                        placeholder={sec?.email_from_address || "careers@company.com"}
                      />
                    </div>
                    <div>
                      <FieldLabel>Slack Webhook URL (Optional)</FieldLabel>
                      <Input
                        value={slackWebhook}
                        onChange={(e) => setSlackWebhook(e.target.value)}
                        placeholder="https://hooks.slack.com/services/..."
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#efefec] pt-4 space-y-4">
                  <div className="text-[12px] font-semibold text-[#141413]">
                    AI API Budget Limits &amp; Local Pre-Filter Thresholds
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <FieldLabel>Daily AI Requests Cap</FieldLabel>
                      <Input
                        type="number"
                        min={0}
                        value={dailyReqLimit}
                        onChange={(e) => setDailyReqLimit(e.target.value)}
                      />
                    </div>
                    <div>
                      <FieldLabel>Daily Token Cap</FieldLabel>
                      <Input
                        type="number"
                        min={0}
                        value={dailyTokLimit}
                        onChange={(e) => setDailyTokLimit(e.target.value)}
                      />
                    </div>
                    <div>
                      <FieldLabel>Monthly Spend Cap (cents)</FieldLabel>
                      <Input
                        type="number"
                        min={0}
                        value={monthlyBudgetCents}
                        onChange={(e) => setMonthlyBudgetCents(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel hint="Default -15">Deterministic Reject Score (&le;)</FieldLabel>
                      <Input
                        type="number"
                        max={0}
                        value={rejectThreshold}
                        onChange={(e) => setRejectThreshold(e.target.value)}
                      />
                    </div>
                    <div>
                      <FieldLabel hint="Default 35">Auto-Accept No-AI Score (&ge;)</FieldLabel>
                      <Input
                        type="number"
                        min={10}
                        value={acceptThreshold}
                        onChange={(e) => setAcceptThreshold(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-1">
                  <Button type="submit" variant="primary" size="md" disabled={busy}>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {busy ? "Saving..." : "Save Configuration"}
                  </Button>
                </div>
              </form>
            )}
          </Surface>

          {isAdmin && (
            <Surface className="mt-6 p-5 space-y-4">
              <div>
                <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
                  <Ban className="h-4 w-4 text-[#575752]" />
                  Deterministic Blocklist (0 AI Cost)
                </h2>
                <p className="mt-0.5 text-[12px] text-[#7a7a73]">
                  Emails from these senders or domains are immediately rejected before any LLM or parser runs.
                </p>
              </div>
              <form onSubmit={handleAddBlockedRule} className="grid gap-2.5 sm:grid-cols-12">
                <div className="sm:col-span-3">
                  <Select
                    value={newRuleType}
                    onChange={(e) => setNewRuleType(e.target.value as "domain" | "sender")}
                  >
                    <option value="domain">Domain</option>
                    <option value="sender">Sender Email</option>
                  </Select>
                </div>
                <div className="sm:col-span-4">
                  <Input
                    value={newRulePattern}
                    onChange={(e) => setNewRulePattern(e.target.value)}
                    placeholder={newRuleType === "domain" ? "spamdomain.com" : "promo@spam.com"}
                    required
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    value={newRuleReason}
                    onChange={(e) => setNewRuleReason(e.target.value)}
                    placeholder="Reason (optional)"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="secondary" size="md" className="w-full" disabled={busy}>
                    <Plus className="h-3.5 w-3.5" />
                    Block
                  </Button>
                </div>
              </form>

              {blockedRules.length > 0 && (
                <div className="divide-y divide-[#efefec] rounded-lg border border-[#e6e6e2]">
                  {blockedRules.map((rule) => (
                    <div key={rule.id} className="flex items-center justify-between gap-3 px-3.5 py-2 text-[12px]">
                      <div className="min-w-0 flex-1">
                        <span className="mr-2 rounded bg-[#f2f2ef] px-1.5 py-0.5 font-mono text-[10.5px] uppercase text-[#575752]">
                          {rule.rule_type}
                        </span>
                        <span className="font-mono font-medium text-[#141413]">{rule.pattern}</span>
                        {rule.reason && (
                          <span className="ml-2 text-[#8a8a83]">· {rule.reason}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteBlockedRule(rule.id)}
                        className="rounded p-1 text-[#8a8a83] hover:bg-[#fef2f2] hover:text-[#b91c1c]"
                        title="Remove rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Surface>
          )}
        </div>

        {/* Right 4 cols: Runtime Diagnostics + Webhook Secret */}
        <div className="space-y-6 lg:col-span-4">
          {systemStatus && (
            <Surface className="p-5">
              <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#141413]">
                <Server className="h-4 w-4 text-[#575752]" />
                Runtime Diagnostics
              </h3>
              <dl className="mt-3.5 divide-y divide-[#efefec] text-[12px]">
                {[
                  ["Active AI", systemStatus.llm_provider.toUpperCase()],
                  ["Tier 1 (B1/B2)", systemStatus.llm_fast_model],
                  ["Tier 2 (B3 Q&A)", systemStatus.llm_reasoning_model],
                  ["Email Transport", systemStatus.email_provider.toUpperCase()],
                  ["Loop Guard", `Max ${systemStatus.max_ai_outbound_per_thread} AI replies/thread`],
                  ["Inbound Domain", systemStatus.inbound_domain],
                ].map(([label, val]) => (
                  <div key={label} className="flex items-center justify-between gap-2 py-2.5">
                    <dt className="text-[#7a7a73]">{label}</dt>
                    <dd className="truncate font-mono text-[11.5px] font-medium text-[#141413]">
                      {val}
                    </dd>
                  </div>
                ))}
              </dl>
            </Surface>
          )}

          {isAdmin && sec && (
            <Surface className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-semibold text-[#141413]">Inbound Webhook Secret</h3>
                <button
                  type="button"
                  onClick={(e) => handleSave(e, true)}
                  disabled={busy}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1d4ed8] hover:underline"
                >
                  <RefreshCw className="h-3 w-3" /> Rotate
                </button>
              </div>
              <p className="text-[11.5px] text-[#7a7a73]">
                Required in <code className="rounded bg-[#f2f2ef] px-1">{sec.webhook_header_name}</code> on external Postmark/Resend webhook requests.
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] px-2.5 py-1.5 font-mono text-[11px] text-[#141413]">
                  {sec.webhook_secret || "(disabled)"}
                </code>
                {sec.webhook_secret && (
                  <Button variant="secondary" size="xs" onClick={copyWebhookSecret}>
                    {copiedSecret ? <Check className="h-3 w-3 text-[#047857]" /> : <Copy className="h-3 w-3" />}
                    {copiedSecret ? "Copied" : "Copy"}
                  </Button>
                )}
              </div>
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}
