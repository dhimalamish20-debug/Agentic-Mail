"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar,
  Edit3,
  Eye,
  EyeOff,
  GitBranch,
  Plus,
  Search,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { api, GateTemplate, Pipeline } from "@/lib/api";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  Input,
  PageHeader,
  Select,
  Surface,
  Textarea,
} from "./ui/Primitives";

interface Props {
  pipelines: Pipeline[];
  templates: GateTemplate[];
  onChanged: () => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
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

type ModalTab = "routing" | "criteria" | "qa" | "approval";

export function PipelineBuilder({ pipelines, templates, onChanged, onToast }: Props) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [modeFilter, setModeFilter] = useState<"all" | "live" | "shadow">("all");

  const [busyId, setBusyId] = useState<string | number | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [modalTab, setModalTab] = useState<ModalTab>("routing");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<Pipeline | null>(null);

  const filteredPipelines = useMemo(() => {
    return pipelines.filter((p) => {
      if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
      if (modeFilter === "live" && p.shadow_mode) return false;
      if (modeFilter === "shadow" && !p.shadow_mode) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (
          !p.name.toLowerCase().includes(q) &&
          !p.intake_email.toLowerCase().includes(q) &&
          !(p.description || "").toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [pipelines, search, categoryFilter, modeFilter]);

  function openNew() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalTab("routing");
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
    setModalTab("routing");
    setShowEditor(true);
  }

  async function handleInstantiateTemplate(tpl: GateTemplate) {
    setBusyId(tpl.template_id);
    try {
      await api.instantiateTemplate(tpl.template_id);
      onToast("success", `Created workflow "${tpl.payload.name}" from preset.`);
      onChanged();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Failed to create pipeline from preset");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleShadowMode(p: Pipeline) {
    setBusyId(p.id);
    try {
      await api.updatePipeline(p.id, { shadow_mode: !p.shadow_mode });
      onToast(
        "success",
        `${p.name} switched to ${!p.shadow_mode ? "Shadow Mode (dry run)" : "Live Auto-Screen"}.`
      );
      onChanged();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Failed to toggle pipeline mode");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await api.deletePipeline(deleteTarget.id);
      onToast("success", `Deleted pipeline "${deleteTarget.name}".`);
      setDeleteTarget(null);
      onChanged();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "Failed to delete pipeline");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("save");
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
        onToast("success", `Updated pipeline "${form.name}".`);
      } else {
        await api.createPipeline(payload);
        onToast("success", `Created pipeline "${form.name}".`);
      }
      setShowEditor(false);
      onChanged();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to save pipeline");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pipelines"
        description="Configure multi-stage AI screening workflows, routing rules, Q&A follow-ups, and human approval gates."
        actions={
          <Button variant="primary" onClick={openNew}>
            <Plus className="h-3.5 w-3.5" />
            New Pipeline
          </Button>
        }
      />

      {/* ACTIVE PIPELINES WORKSPACE */}
      <Surface className="overflow-hidden">
        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efefec] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All (${pipelines.length})`],
                ["hiring", "Hiring"],
                ["client", "Client"],
                ["vendor", "Vendor"],
                ["partnership", "Partnership"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setCategoryFilter(k)}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  categoryFilter === k
                    ? "bg-[#141413] text-white"
                    : "text-[#575752] hover:bg-[#f2f2ef] hover:text-[#141413]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8a8a83]" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter pipelines..."
                className="h-8 pl-8 text-[12px]"
              />
            </div>
            <Select
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as "all" | "live" | "shadow")}
              className="h-8 w-auto text-[12px]"
            >
              <option value="all">All Modes</option>
              <option value="live">Live Only</option>
              <option value="shadow">Shadow Only</option>
            </Select>
          </div>
        </div>

        {/* Pipelines Table */}
        {filteredPipelines.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<GitBranch className="h-5 w-5" />}
              title={pipelines.length === 0 ? "No pipelines configured" : "No pipelines match your filter"}
              description={
                pipelines.length === 0
                  ? "Deploy a workflow preset below or create a custom pipeline to start screening incoming mail."
                  : "Try clearing your search or category filter."
              }
              action={
                <Button variant="primary" onClick={openNew}>
                  <Plus className="h-3.5 w-3.5" />
                  Create Custom Pipeline
                </Button>
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-[#efefec]">
            {filteredPipelines.map((p) => (
              <div
                key={p.id}
                className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-[#fbfbfa] lg:flex-row lg:items-center lg:justify-between"
              >
                {/* Left: Name, Category, Intake Email */}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14px] font-semibold text-[#141413]">{p.name}</h3>
                    <span className="rounded border border-[#e6e6e2] bg-[#f7f7f5] px-1.5 py-0.5 text-[10.5px] font-medium capitalize text-[#575752]">
                      {p.category}
                    </span>
                    {p.block2_criteria?.blind_screening && (
                      <span className="inline-flex items-center gap-1 rounded border border-[#ddd6fe] bg-[#f5f3ff] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5b21b6]">
                        <Shield className="h-2.5 w-2.5" /> Blind
                      </span>
                    )}
                    {p.calendar_booking_link && (
                      <span className="inline-flex items-center gap-1 rounded border border-[#e6e6e2] bg-white px-1.5 py-0.5 text-[10.5px] text-[#575752]">
                        <Calendar className="h-2.5 w-2.5 text-[#047857]" /> Calendar
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#7a7a73]">
                    <span className="font-mono text-[11.5px] text-[#3f3f3a]">{p.intake_email}</span>
                    <span>·</span>
                    <span>GDPR {p.data_retention_days}d</span>
                    <span>·</span>
                    <span className="font-mono text-[11px] tabular-nums">
                      Updated {new Date(p.updated_at || p.created_at).toLocaleDateString()}
                    </span>
                  </div>

                  {/* Compact Visual 3-Stage Workflow Bar */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 text-[11px] text-[#575752]">
                    <span className="rounded border border-[#e6e6e2] bg-white px-2 py-0.5">
                      <strong className="text-[#141413]">B1</strong>{" "}
                      {p.require_document ? p.required_doc_type : "Optional doc"}
                    </span>
                    <ArrowRight className="h-3 w-3 text-[#b8b8b0]" />
                    <span className="rounded border border-[#e6e6e2] bg-white px-2 py-0.5">
                      <strong className="text-[#141413]">B2</strong>{" "}
                      {p.block2_criteria?.must_haves?.length || 0} must-haves (≥
                      {p.block2_criteria?.pass_threshold ?? 75})
                    </span>
                    <ArrowRight className="h-3 w-3 text-[#b8b8b0]" />
                    <span className="rounded border border-[#e6e6e2] bg-white px-2 py-0.5">
                      <strong className="text-[#141413]">B3</strong>{" "}
                      {p.block3_questions?.length || 0} Q&amp;A
                    </span>
                    <ArrowRight className="h-3 w-3 text-[#b8b8b0]" />
                    <span className="rounded border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 font-medium text-[#92400e]">
                      Human Gate
                    </span>
                  </div>
                </div>

                {/* Right: Volume + Mode Toggle + Actions */}
                <div className="flex flex-wrap items-center gap-4 lg:shrink-0">
                  <div className="flex items-center gap-4 border-r border-[#efefec] pr-4 text-right font-mono tabular-nums">
                    <div>
                      <div className="text-[14px] font-semibold text-[#141413]">
                        {p.application_count}
                      </div>
                      <div className="text-[10.5px] font-sans text-[#8a8a83]">Received</div>
                    </div>
                    <div>
                      <div
                        className={`text-[14px] font-semibold ${
                          p.awaiting_approval_count > 0 ? "text-[#b45309]" : "text-[#8a8a83]"
                        }`}
                      >
                        {p.awaiting_approval_count}
                      </div>
                      <div className="text-[10.5px] font-sans text-[#8a8a83]">Pending</div>
                    </div>
                  </div>

                  <button
                    onClick={() => toggleShadowMode(p)}
                    disabled={busyId === p.id}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                      p.shadow_mode
                        ? "border-[#ddd6fe] bg-[#f5f3ff] text-[#5b21b6] hover:bg-[#ede9fe]"
                        : "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46] hover:bg-[#d1fae5]"
                    }`}
                    title={
                      p.shadow_mode
                        ? "Shadow Mode: logs drafts without emailing applicants. Click to go live."
                        : "Live Auto-Screen: sends real automated follow-ups. Click to switch to Shadow Mode."
                    }
                  >
                    {p.shadow_mode ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" /> Shadow Mode
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" /> Live Auto-Screen
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="xs" onClick={() => openEdit(p)} title="Edit workflow">
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <button
                      onClick={() => setDeleteTarget(p)}
                      disabled={busyId === p.id}
                      className="rounded-md p-1.5 text-[#8a8a83] transition-colors hover:bg-[#fef2f2] hover:text-[#b91c1c]"
                      title="Delete pipeline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Surface>

      {/* WORKFLOW PRESETS (READY-MADE TEMPLATES — REDESIGNED AS ENTERPRISE CATALOG) */}
      <Surface className="overflow-hidden">
        <div className="border-b border-[#efefec] px-5 py-4">
          <h2 className="text-[14px] font-semibold text-[#141413]">Workflow Presets</h2>
          <p className="mt-0.5 text-[12px] text-[#7a7a73]">
            Production-ready 3-gate configurations. Each preset pre-populates document checks, scoring rubrics, Q&amp;A prompts, and approval templates.
          </p>
        </div>

        <div className="divide-y divide-[#efefec]">
          {templates.map((tpl) => {
            const mustCount = tpl.payload.block2_criteria?.must_haves?.length || 0;
            const qaCount = tpl.payload.block3_questions?.length || 0;
            return (
              <div
                key={tpl.template_id}
                className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#fbfbfa] md:flex-row md:items-center md:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13.5px] font-semibold text-[#141413]">{tpl.label}</h3>
                    <span className="rounded border border-[#e6e6e2] bg-[#f7f7f5] px-1.5 py-0.5 text-[10.5px] font-medium capitalize text-[#575752]">
                      {tpl.category}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#575752]">{tpl.tagline}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11.5px] text-[#7a7a73]">
                    <span>
                      <strong className="text-[#3f3f3a]">Stages:</strong> 3 AI Gates + Human Approval
                    </span>
                    <span>
                      <strong className="text-[#3f3f3a]">AI Evaluates:</strong>{" "}
                      {tpl.payload.required_doc_type}, {mustCount} must-haves, {qaCount} Q&amp;A questions
                    </span>
                    <span>
                      <strong className="text-[#3f3f3a]">Human Gate:</strong> Final reply &amp; calendar invite
                    </span>
                  </div>
                </div>

                <div className="shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleInstantiateTemplate(tpl)}
                    disabled={busyId === tpl.template_id}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {busyId === tpl.template_id ? "Deploying..." : "Deploy Preset"}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Surface>

      {/* TABBED PIPELINE CONFIGURATION MODAL */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/45 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleSave}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[#e6e6e2] bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#e6e6e2] px-6 py-4">
              <div>
                <h3 className="text-[15px] font-semibold text-[#141413]">
                  {editingId ? "Configure Pipeline Workflow" : "Create Screening Pipeline"}
                </h3>
                <p className="text-[12px] text-[#7a7a73]">
                  Define routing, document checks, scoring criteria, Q&amp;A prompts, and approval handoff.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-md p-1 text-[#8a8a83] hover:bg-[#f2f2ef] hover:text-[#141413]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Step Tabs */}
            <div className="flex gap-1 border-b border-[#efefec] bg-[#fbfbfa] px-6 pt-2">
              {(
                [
                  ["routing", "1. Routing & Doc"],
                  ["criteria", "2. Criteria (B2)"],
                  ["qa", "3. Q&A (B3)"],
                  ["approval", "4. Approval & Safety"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setModalTab(key)}
                  className={`border-b-2 px-3 py-2 text-[12px] font-medium transition-colors ${
                    modalTab === key
                      ? "border-[#141413] text-[#141413]"
                      : "border-transparent text-[#7a7a73] hover:text-[#141413]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Modal Form Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {modalTab === "routing" && (
                <div className="space-y-4">
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div>
                      <FieldLabel>Pipeline Name *</FieldLabel>
                      <Input
                        required
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="e.g., Senior Backend Engineer"
                      />
                    </div>
                    <div>
                      <FieldLabel>Category</FieldLabel>
                      <Select
                        value={form.category}
                        onChange={(e) =>
                          setForm({ ...form, category: e.target.value as Pipeline["category"] })
                        }
                      >
                        <option value="hiring">Hiring / Jobs</option>
                        <option value="client">Client / Sales Inquiries</option>
                        <option value="vendor">Vendor Pitches</option>
                        <option value="partnership">Partnerships</option>
                        <option value="custom">Custom</option>
                      </Select>
                    </div>
                    <div>
                      <FieldLabel>Intake Email Address *</FieldLabel>
                      <Input
                        required
                        value={form.intake_email}
                        onChange={(e) => setForm({ ...form, intake_email: e.target.value })}
                      />
                    </div>
                    <div>
                      <FieldLabel>Routing Keywords (comma-separated)</FieldLabel>
                      <Input
                        value={form.trigger_keywords}
                        onChange={(e) => setForm({ ...form, trigger_keywords: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] p-4 space-y-3">
                    <div className="text-[12px] font-semibold text-[#141413]">
                      Block 1 · Document Verification Gate
                    </div>
                    <div className="space-y-2 text-[12.5px] text-[#3f3f3a]">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={form.require_document}
                          onChange={(e) => setForm({ ...form, require_document: e.target.checked })}
                        />
                        Require attachment (sends 1 polite reminder if missing)
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={form.allow_portfolio_link}
                          onChange={(e) =>
                            setForm({ ...form, allow_portfolio_link: e.target.checked })
                          }
                        />
                        Accept readable portfolio / GitHub / LinkedIn link
                      </label>
                    </div>
                    <div>
                      <FieldLabel>Required Document Label</FieldLabel>
                      <Input
                        value={form.required_doc_type}
                        onChange={(e) => setForm({ ...form, required_doc_type: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              )}

              {modalTab === "criteria" && (
                <div className="space-y-4">
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div>
                      <FieldLabel hint="Hard requirement">Must-Haves (comma-separated)</FieldLabel>
                      <Input
                        value={form.must_haves}
                        onChange={(e) => setForm({ ...form, must_haves: e.target.value })}
                      />
                    </div>
                    <div>
                      <FieldLabel hint="Bonus points">Nice-to-Haves (comma-separated)</FieldLabel>
                      <Input
                        value={form.nice_to_haves}
                        onChange={(e) => setForm({ ...form, nice_to_haves: e.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <FieldLabel hint="Instant disqualify">Deal-Breakers (comma-separated)</FieldLabel>
                      <Input
                        value={form.deal_breakers}
                        onChange={(e) => setForm({ ...form, deal_breakers: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>Min Experience (Yrs)</FieldLabel>
                      <Input
                        type="number"
                        step="0.5"
                        value={form.minimum_experience_years}
                        onChange={(e) =>
                          setForm({ ...form, minimum_experience_years: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <FieldLabel>Pass Threshold (≥)</FieldLabel>
                      <Input
                        type="number"
                        value={form.pass_threshold}
                        onChange={(e) => setForm({ ...form, pass_threshold: Number(e.target.value) })}
                      />
                    </div>
                    <div>
                      <FieldLabel>Borderline (≥)</FieldLabel>
                      <Input
                        type="number"
                        value={form.borderline_threshold}
                        onChange={(e) =>
                          setForm({ ...form, borderline_threshold: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] px-3.5 py-2.5 text-[12.5px] font-medium text-[#141413]">
                    <input
                      type="checkbox"
                      checked={form.blind_screening}
                      onChange={(e) => setForm({ ...form, blind_screening: e.target.checked })}
                    />
                    Enable Blind Screening (redact name, email, phone &amp; location before Block 2 scoring)
                  </label>
                </div>
              )}

              {modalTab === "qa" && (
                <div className="space-y-4">
                  <div>
                    <FieldLabel hint="Format: Question | Expected criteria (1 per line)">
                      Block 3 Screening Questions
                    </FieldLabel>
                    <Textarea
                      rows={6}
                      value={form.questionsText}
                      onChange={(e) => setForm({ ...form, questionsText: e.target.value })}
                      className="font-mono text-[12px]"
                    />
                  </div>
                  <div className="w-44">
                    <FieldLabel>Q&amp;A Pass Score (0–100)</FieldLabel>
                    <Input
                      type="number"
                      value={form.qa_pass_threshold}
                      onChange={(e) =>
                        setForm({ ...form, qa_pass_threshold: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              )}

              {modalTab === "approval" && (
                <div className="space-y-4">
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div>
                      <FieldLabel>Calendar Booking Link</FieldLabel>
                      <Input
                        value={form.calendar_booking_link}
                        onChange={(e) =>
                          setForm({ ...form, calendar_booking_link: e.target.value })
                        }
                        placeholder="https://cal.com/company/30min"
                      />
                    </div>
                    <div>
                      <FieldLabel>GDPR Retention (Days)</FieldLabel>
                      <Input
                        type="number"
                        value={form.data_retention_days}
                        onChange={(e) =>
                          setForm({ ...form, data_retention_days: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel>Approval Email Subject</FieldLabel>
                    <Input
                      value={form.approval_email_subject}
                      onChange={(e) =>
                        setForm({ ...form, approval_email_subject: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <FieldLabel hint="Supports {sender_name}, {pipeline_name}, {calendar_section}">
                      Approval Email Template
                    </FieldLabel>
                    <Textarea
                      rows={5}
                      value={form.approval_email_template}
                      onChange={(e) =>
                        setForm({ ...form, approval_email_template: e.target.value })
                      }
                      className="font-mono text-[12px]"
                    />
                  </div>
                  <div className="space-y-2 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] p-3.5 text-[12.5px] text-[#3f3f3a]">
                    <label className="flex items-center gap-2 font-medium text-[#141413]">
                      <input
                        type="checkbox"
                        checked={form.shadow_mode}
                        onChange={(e) => setForm({ ...form, shadow_mode: e.target.checked })}
                      />
                      Shadow Mode (dry run — log AI replies in dashboard without emailing externally)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.auto_reject_fails}
                        onChange={(e) => setForm({ ...form, auto_reject_fails: e.target.checked })}
                      />
                      Auto-send polite decline email to clear Block 2 fails
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#e6e6e2] bg-[#fbfbfa] px-6 py-3.5">
              <span className="text-[11.5px] text-[#8a8a83]">
                Changes take effect immediately for new incoming emails.
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowEditor(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={busyId === "save"}>
                  {busyId === "save"
                    ? "Saving..."
                    : editingId
                    ? "Save Changes"
                    : "Create Pipeline"}
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.name}"?`}
        description="This permanently deletes the pipeline configuration and all applications associated with it. This action cannot be undone."
        confirmLabel="Delete Pipeline"
        confirmVariant="danger"
        busy={busyId === deleteTarget?.id}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
