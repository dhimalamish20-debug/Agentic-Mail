"use client";

import { useState } from "react";
import {
  Plus,
  Sparkles,
  EyeOff,
  Eye,
  Trash2,
  Calendar,
  Shield,
  Check,
  Edit3,
  X,
} from "lucide-react";
import { api, GateTemplate, Pipeline } from "@/lib/api";

interface Props {
  pipelines: Pipeline[];
  templates: GateTemplate[];
  onChanged: () => void;
}

const EMPTY_FORM = {
  name: "",
  category: "hiring" as Pipeline["category"],
  description: "",
  intake_email: "apply@agenticmail.local",
  trigger_keywords: "engineer, developer, resume, cv",
  require_document: true,
  required_doc_type: "CV / Resume (PDF or DOCX)",
  allow_portfolio_link: true,
  must_haves: "React, TypeScript",
  nice_to_haves: "Next.js, Startup experience",
  deal_breakers: "No relevant experience",
  minimum_experience_years: 2,
  education_requirements: "",
  pass_threshold: 75,
  borderline_threshold: 60,
  blind_screening: false,
  questionsText:
    "What is your earliest start date? | Available within 30 days\nWhat is your target salary/rate? | Within budget\nDescribe a tough technical problem you solved. | Concrete ownership and measurable result",
  qa_pass_threshold: 65,
  approval_email_subject: "Next steps — {pipeline_name}",
  approval_email_template:
    "Hi {sender_name},\n\nThanks for applying to {pipeline_name}. We loved reviewing your profile and would like to move forward.\n\n{calendar_section}Best regards,\nThe Team",
  rejection_email_template:
    "Hi {sender_name},\n\nThank you for your interest in {pipeline_name}. We won't be moving forward at this stage.\n\nBest regards,\nThe Team",
  calendar_booking_link: "https://cal.com/company/30min",
  shadow_mode: false,
  auto_reject_fails: false,
  data_retention_days: 90,
  slack_webhook_url: "",
};

export function PipelineBuilder({ pipelines, templates, onChanged }: Props) {
  const [busyId, setBusyId] = useState<string | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  function openNew() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowEditor(true);
  }

  function openEdit(p: Pipeline) {
    setEditingId(p.id);
    setForm({
      name: p.name,
      category: p.category,
      description: p.description || "",
      intake_email: p.intake_email,
      trigger_keywords: (p.trigger_keywords || []).join(", "),
      require_document: p.require_document,
      required_doc_type: p.required_doc_type,
      allow_portfolio_link: p.allow_portfolio_link,
      must_haves: (p.block2_criteria?.must_haves || []).join(", "),
      nice_to_haves: (p.block2_criteria?.nice_to_haves || []).join(", "),
      deal_breakers: (p.block2_criteria?.deal_breakers || []).join(", "),
      minimum_experience_years: p.block2_criteria?.minimum_experience_years || 0,
      education_requirements: p.block2_criteria?.education_requirements || "",
      pass_threshold: p.block2_criteria?.pass_threshold ?? 75,
      borderline_threshold: p.block2_criteria?.borderline_threshold ?? 60,
      blind_screening: Boolean(p.block2_criteria?.blind_screening),
      questionsText: (p.block3_questions || [])
        .map((q) => `${q.question} | ${q.expected_criteria || ""}`)
        .join("\n"),
      qa_pass_threshold: p.qa_pass_threshold,
      approval_email_subject: p.approval_email_subject,
      approval_email_template: p.approval_email_template,
      rejection_email_template: p.rejection_email_template,
      calendar_booking_link: p.calendar_booking_link || "",
      shadow_mode: p.shadow_mode,
      auto_reject_fails: p.auto_reject_fails,
      data_retention_days: p.data_retention_days,
      slack_webhook_url: p.slack_webhook_url || "",
    });
    setShowEditor(true);
  }

  async function handleInstantiateTemplate(templateId: string) {
    setBusyId(templateId);
    setError(null);
    try {
      await api.instantiateTemplate(templateId);
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to create from template");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleShadowMode(p: Pipeline) {
    setBusyId(p.id);
    try {
      await api.updatePipeline(p.id, { shadow_mode: !p.shadow_mode });
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to toggle shadow mode");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm("Delete this pipeline and its applications?")) return;
    setBusyId(id);
    try {
      await api.deletePipeline(id);
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to delete pipeline");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("save");
    setError(null);
    try {
      const splitCsv = (s: string) =>
        s
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);

      const block3_questions = form.questionsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const [question, expected] = line.split("|").map((s) => s.trim());
          return {
            id: `q${idx + 1}`,
            question,
            expected_criteria: expected || "Clear, concrete, relevant answer",
          };
        });

      const payload = {
        name: form.name,
        category: form.category,
        description: form.description || null,
        intake_email: form.intake_email,
        trigger_keywords: splitCsv(form.trigger_keywords),
        require_document: form.require_document,
        required_doc_type: form.required_doc_type,
        allow_portfolio_link: form.allow_portfolio_link,
        block2_criteria: {
          must_haves: splitCsv(form.must_haves),
          nice_to_haves: splitCsv(form.nice_to_haves),
          deal_breakers: splitCsv(form.deal_breakers),
          minimum_experience_years: Number(form.minimum_experience_years) || 0,
          education_requirements: form.education_requirements || null,
          pass_threshold: Number(form.pass_threshold) || 75,
          borderline_threshold: Number(form.borderline_threshold) || 60,
          blind_screening: form.blind_screening,
        },
        block3_questions,
        qa_pass_threshold: Number(form.qa_pass_threshold) || 65,
        approval_email_subject: form.approval_email_subject,
        approval_email_template: form.approval_email_template,
        rejection_email_template: form.rejection_email_template,
        calendar_booking_link: form.calendar_booking_link || null,
        shadow_mode: form.shadow_mode,
        auto_reject_fails: form.auto_reject_fails,
        data_retention_days: Number(form.data_retention_days) || 90,
        slack_webhook_url: form.slack_webhook_url || null,
      };

      if (editingId) {
        await api.updatePipeline(editingId, payload);
      } else {
        await api.createPipeline(payload);
      }
      setShowEditor(false);
      onChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save pipeline");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      {/* Value Add #1: Ready-Made Gate Templates */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-indigo-600" />
              1-Click Ready-Made Gate Templates
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pre-fills Block 1 (Doc check), Block 2 (Criteria), and Block 3 (Q&amp;A) so you go live in 3 minutes.
            </p>
          </div>
          <button
            onClick={openNew}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            Custom Pipeline
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {templates.map((tpl) => (
            <div
              key={tpl.template_id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-indigo-300 hover:bg-white"
            >
              <div>
                <span className="inline-block rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                  {tpl.category}
                </span>
                <h3 className="mt-2 text-sm font-bold text-slate-900">{tpl.label}</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{tpl.tagline}</p>
              </div>
              <button
                onClick={() => handleInstantiateTemplate(tpl.template_id)}
                disabled={busyId === tpl.template_id}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-600 hover:text-white disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {busyId === tpl.template_id ? "Creating..." : "Use Template"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Active Pipelines List */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
          Your Active Pipelines ({pipelines.length})
        </h2>

        {pipelines.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            No pipelines configured yet. Click any 1-click template above to get started instantly!
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {pipelines.map((p) => (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{p.name}</h3>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {p.category}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Intake Address: <code className="rounded bg-slate-100 px-1.5 py-0.5">{p.intake_email}</code>
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(p)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="Edit rules"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(p.id)}
                        disabled={busyId === p.id}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete pipeline"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* 3-Block Summary */}
                  <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-blue-50/70 p-2.5">
                      <p className="font-bold text-blue-900">Block 1</p>
                      <p className="mt-0.5 text-[11px] text-blue-700 truncate">
                        {p.require_document ? p.required_doc_type : "Optional doc"}
                      </p>
                    </div>
                    <div className="rounded-lg bg-indigo-50/70 p-2.5">
                      <p className="font-bold text-indigo-900">Block 2</p>
                      <p className="mt-0.5 text-[11px] text-indigo-700">
                        {p.block2_criteria?.must_haves?.length || 0} must-haves • ≥{p.block2_criteria?.pass_threshold ?? 75}
                      </p>
                    </div>
                    <div className="rounded-lg bg-emerald-50/70 p-2.5">
                      <p className="font-bold text-emerald-900">Block 3</p>
                      <p className="mt-0.5 text-[11px] text-emerald-700">
                        {p.block3_questions?.length || 0} Q&amp;A questions
                      </p>
                    </div>
                  </div>

                  {/* Badges */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    {p.calendar_booking_link && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5">
                        <Calendar className="h-3 w-3 text-emerald-600" /> Auto Calendar Handoff
                      </span>
                    )}
                    {p.block2_criteria?.blind_screening && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-violet-700">
                        <Shield className="h-3 w-3" /> Blind Screening
                      </span>
                    )}
                    <span className="rounded-md bg-slate-100 px-2 py-0.5">
                      GDPR: {p.data_retention_days}d retention
                    </span>
                  </div>
                </div>

                {/* Shadow Mode Toggle Footer */}
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <div className="text-xs text-slate-500">
                    <strong className="text-slate-900">{p.application_count}</strong> total •{" "}
                    <strong className="text-amber-700">{p.awaiting_approval_count}</strong> awaiting approval
                  </div>
                  <button
                    onClick={() => toggleShadowMode(p)}
                    disabled={busyId === p.id}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      p.shadow_mode
                        ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {p.shadow_mode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {p.shadow_mode ? "Shadow Mode ON" : "Live Auto-Screen"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Pipeline Editor Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSave}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-bold text-slate-900">
                {editingId ? "Edit Pipeline Rules (Blocks 1–3)" : "Create New Screening Pipeline"}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold text-slate-700">Pipeline Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g., Senior Backend Engineer"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as Pipeline["category"] })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  >
                    <option value="hiring">Hiring / Jobs</option>
                    <option value="client">Client / Sales Leads</option>
                    <option value="vendor">Vendor Pitches</option>
                    <option value="partnership">Partnerships</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Dedicated Intake Email *</label>
                  <input
                    required
                    value={form.intake_email}
                    onChange={(e) => setForm({ ...form, intake_email: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Routing Keywords (comma-separated)</label>
                  <input
                    value={form.trigger_keywords}
                    onChange={(e) => setForm({ ...form, trigger_keywords: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              {/* Block 1 */}
              <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5 space-y-2">
                <p className="font-bold text-blue-900">Block 1 — CV / Document Gate</p>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={form.require_document}
                      onChange={(e) => setForm({ ...form, require_document: e.target.checked })}
                    />
                    Require attachment (auto-chase once if missing)
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={form.allow_portfolio_link}
                      onChange={(e) => setForm({ ...form, allow_portfolio_link: e.target.checked })}
                    />
                    Accept readable portfolio link
                  </label>
                </div>
                <input
                  value={form.required_doc_type}
                  onChange={(e) => setForm({ ...form, required_doc_type: e.target.value })}
                  placeholder="Required document label (e.g., CV / Resume)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                />
              </div>

              {/* Block 2 */}
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5 space-y-2.5">
                <p className="font-bold text-indigo-900">Block 2 — Company Criteria Gate</p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="font-semibold text-slate-700">Must-Haves (comma-separated)</label>
                    <input
                      value={form.must_haves}
                      onChange={(e) => setForm({ ...form, must_haves: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">Nice-to-Haves (bonus score)</label>
                    <input
                      value={form.nice_to_haves}
                      onChange={(e) => setForm({ ...form, nice_to_haves: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">Deal-Breakers (instant disqualify)</label>
                    <input
                      value={form.deal_breakers}
                      onChange={(e) => setForm({ ...form, deal_breakers: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="font-semibold text-slate-700">Min Yrs</label>
                      <input
                        type="number"
                        step="0.5"
                        value={form.minimum_experience_years}
                        onChange={(e) => setForm({ ...form, minimum_experience_years: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700">Pass ≥</label>
                      <input
                        type="number"
                        value={form.pass_threshold}
                        onChange={(e) => setForm({ ...form, pass_threshold: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700">Maybe ≥</label>
                      <input
                        type="number"
                        value={form.borderline_threshold}
                        onChange={(e) => setForm({ ...form, borderline_threshold: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                      />
                    </div>
                  </div>
                </div>
                <label className="flex items-center gap-2 pt-1 font-medium text-indigo-900">
                  <input
                    type="checkbox"
                    checked={form.blind_screening}
                    onChange={(e) => setForm({ ...form, blind_screening: e.target.checked })}
                  />
                  Enable Blind Screening (strip name, email, phone &amp; location during Block 2 scoring)
                </label>
              </div>

              {/* Block 3 */}
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-3.5 space-y-2">
                <p className="font-bold text-emerald-900">
                  Block 3 — Automated Q&amp;A Questions (one per line: Question | Expected Criteria)
                </p>
                <textarea
                  rows={4}
                  value={form.questionsText}
                  onChange={(e) => setForm({ ...form, questionsText: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-[11px]"
                />
              </div>

              {/* Final Stage & Safety */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold text-slate-700">Calendar Booking Link (Auto-Handoff)</label>
                  <input
                    value={form.calendar_booking_link}
                    onChange={(e) => setForm({ ...form, calendar_booking_link: e.target.value })}
                    placeholder="https://cal.com/company/30min"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">GDPR Data Retention (Days)</label>
                  <input
                    type="number"
                    value={form.data_retention_days}
                    onChange={(e) => setForm({ ...form, data_retention_days: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Approval Email Template</label>
                  <textarea
                    rows={4}
                    value={form.approval_email_template}
                    onChange={(e) => setForm({ ...form, approval_email_template: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px]"
                  />
                </div>
                <div className="sm:col-span-2 flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 font-medium text-indigo-800">
                    <input
                      type="checkbox"
                      checked={form.shadow_mode}
                      onChange={(e) => setForm({ ...form, shadow_mode: e.target.checked })}
                    />
                    Shadow Mode (Safe Test Week — never email externally)
                  </label>
                  <label className="flex items-center gap-2 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.auto_reject_fails}
                      onChange={(e) => setForm({ ...form, auto_reject_fails: e.target.checked })}
                    />
                    Auto-send polite rejection to clear Block 2 fails
                  </label>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-3">
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === "save"}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {busyId === "save" ? "Saving..." : editingId ? "Update Pipeline" : "Create Pipeline"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
