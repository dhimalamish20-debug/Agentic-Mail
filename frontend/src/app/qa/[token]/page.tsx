"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Send } from "lucide-react";
import { api, Block3Question } from "@/lib/api";
import { Button, Textarea } from "@/components/ui/Primitives";

function PublicQAFormInner() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pipelineName, setPipelineName] = useState("");
  const [senderName, setSenderName] = useState<string | null>(null);
  const [variantLabel, setVariantLabel] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Block3Question[]>([]);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [resultState, setResultState] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    api
      .getPublicQA(token)
      .then((data) => {
        setPipelineName(data.pipeline_name);
        setSenderName(data.sender_name || null);
        setVariantLabel(data.qa_variant_label || null);
        setQuestions(data.questions || []);
        setAlreadySubmitted(data.already_submitted);
        const init: Record<string, string> = {};
        (data.questions || []).forEach((q) => {
          init[q.id] = "";
        });
        setAnswers(init);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.submitPublicQA(token, answers);
      setResultState(res.current_state);
      setAlreadySubmitted(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to submit responses");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f7f7f5] px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#141413] text-white">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1">
                <path d="M4 7.5 12 13l8-5.5" strokeLinecap="round" strokeLinejoin="round" />
                <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
              </svg>
            </div>
            <div>
              <h1 className="text-[14px] font-semibold text-[#141413]">Agentic Mail · Follow-Up Q&amp;A</h1>
              <p className="text-[11.5px] text-[#7a7a73]">60-second structured response linked to your email thread</p>
            </div>
          </div>
          <Link
            href="/"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#d4d4ce] bg-white px-3 text-[12px] font-medium text-[#575752] hover:bg-[#f2f2ef]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Workspace
          </Link>
        </div>

        <div className="rounded-xl border border-[#e6e6e2] bg-white p-6 shadow-[0_1px_3px_rgba(20,20,19,0.04)] sm:p-8">
          {loading ? (
            <p className="py-12 text-center text-[13px] text-[#8a8a83]">Loading screening questions...</p>
          ) : error ? (
            <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] p-4 text-[13px] text-[#991b1b]">
              {error}
            </div>
          ) : alreadySubmitted ? (
            <div className="space-y-3 py-8 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#047857]" />
              <h2 className="text-[18px] font-semibold text-[#141413]">Responses Received</h2>
              <p className="text-[13px] text-[#575752]">
                Thank you{senderName ? `, ${senderName}` : ""}. Your answers for{" "}
                <strong className="text-[#141413]">{pipelineName}</strong> have been evaluated and attached to your thread.
              </p>
              {resultState && (
                <p className="font-mono text-[11.5px] text-[#575752]">
                  Status: <span className="rounded bg-[#f2f2ef] px-2 py-0.5">{resultState}</span>
                </p>
              )}
              <div className="pt-3">
                <Link
                  href="/"
                  className="inline-flex h-9 items-center rounded-lg bg-[#18181b] px-4 text-[12.5px] font-medium text-white hover:bg-[#27272a]"
                >
                  Open Manager Dashboard
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-[#e6e6e2] bg-[#f7f7f5] px-2.5 py-1 text-[11px] font-semibold text-[#3f3f3a]">
                    {pipelineName}
                  </span>
                  {variantLabel && (
                    <span className="rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1 text-[11px] font-medium text-[#1e40af]">
                      {variantLabel}
                    </span>
                  )}
                </div>
                <h2 className="mt-3 text-[19px] font-semibold tracking-[-0.02em] text-[#141413]">
                  Hi {senderName || "there"} — {questions.length} domain screening questions
                </h2>
                <p className="mt-1 text-[12.5px] text-[#575752]">
                  Each applicant receives a uniquely assigned question set. Give concrete, specific technical or commercial answers — vague or generic responses will not pass review.
                </p>
              </div>

              {questions.map((q, idx) => (
                <div key={q.id} className="space-y-1.5">
                  <label className="block text-[13px] font-medium leading-snug text-[#141413]">
                    {idx + 1}. {q.question}
                  </label>
                  <Textarea
                    required
                    rows={4}
                    value={answers[q.id] || ""}
                    onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                    placeholder="Explain the root cause, concrete mechanism, or exact specifics..."
                  />
                </div>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efefec] pt-4">
                <p className="text-[11px] text-[#8a8a83]">
                  AI-assisted screening · Every final decision is reviewed by a human team member.
                </p>
                <Button type="submit" variant="primary" size="md" disabled={submitting}>
                  <Send className="h-3.5 w-3.5" />
                  {submitting ? "Evaluating..." : "Submit Responses"}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PublicQAFormPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f7f7f5] px-4 py-20 text-center text-[13px] text-[#8a8a83]">
          Loading screening Q&amp;A form...
        </div>
      }
    >
      <PublicQAFormInner />
    </Suspense>
  );
}
