"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, Mail, Send, ArrowLeft } from "lucide-react";
import { api, Block3Question } from "@/lib/api";

function PublicQAFormInner() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pipelineName, setPipelineName] = useState("");
  const [senderName, setSenderName] = useState<string | null>(null);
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
    <div className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-slate-900">Agentic Mail — 60-Second Screening Q&amp;A</h1>
              <p className="text-xs text-slate-500">Direct structured follow-up (keeps your email thread clean)</p>
            </div>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Dashboard
          </Link>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? (
            <p className="py-12 text-center text-sm text-slate-500">Loading your screening questions...</p>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
          ) : alreadySubmitted ? (
            <div className="py-8 text-center space-y-3">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
              <h2 className="text-xl font-bold text-slate-900">Responses Submitted!</h2>
              <p className="text-sm text-slate-600">
                Thank you{senderName ? `, ${senderName}` : ""}! Your answers for <strong>{pipelineName}</strong> have been evaluated and linked directly to your thread.
              </p>
              {resultState && (
                <p className="text-xs font-semibold text-indigo-700">
                  Pipeline State Updated: <code className="rounded bg-indigo-50 px-2 py-0.5">{resultState}</code>
                </p>
              )}
              <div className="pt-3">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  View in Manager Approval Queue
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                  {pipelineName}
                </span>
                <h2 className="mt-3 text-xl font-extrabold text-slate-900">
                  Hi {senderName || "there"} — just {questions.length} quick questions
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Your initial profile cleared our criteria review. Answer below and a human manager will review your complete profile shortly.
                </p>
              </div>

              {questions.map((q, idx) => (
                <div key={q.id} className="space-y-1.5">
                  <label className="block text-sm font-semibold text-slate-800">
                    {idx + 1}. {q.question}
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={answers[q.id] || ""}
                    onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                    placeholder="Write a clear, specific answer..."
                    className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              ))}

              <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                <p className="text-[11px] text-slate-400">
                  AI-assisted screening • Final decisions are always reviewed by a human.
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {submitting ? "Evaluating..." : "Submit Responses"}
                </button>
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
        <div className="min-h-screen bg-slate-50 px-4 py-20 text-center text-sm text-slate-500">
          Loading screening Q&amp;A form...
        </div>
      }
    >
      <PublicQAFormInner />
    </Suspense>
  );
}
