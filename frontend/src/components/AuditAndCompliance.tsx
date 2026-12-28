"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, Trash2, MailCheck, ClipboardCheck, ExternalLink } from "lucide-react";
import { api, ApprovalLog, DigestPreview } from "@/lib/api";

interface Props {
  onChanged: () => void;
}

export function AuditAndCompliance({ onChanged }: Props) {
  const [logs, setLogs] = useState<ApprovalLog[]>([]);
  const [digest, setDigest] = useState<DigestPreview | null>(null);
  const [gdprResult, setGdprResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const [l, d] = await Promise.all([api.getAuditLogs(), api.getDigestPreview()]);
    setLogs(l);
    setDigest(d);
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function runCleanup(forceAllRejected: boolean) {
    setBusy(true);
    setGdprResult(null);
    try {
      const res = await api.runGdprCleanup(forceAllRejected);
      setGdprResult(
        `GDPR Cleanup complete: ${res.records_anonymized} rejected record(s) anonymized, ${res.files_deleted} stored CV file(s) deleted.`
      );
      await refresh();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Grid: Daily Digest + GDPR Retention */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Value Add #2: Daily Email Digest Preview */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <MailCheck className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">1-Click Approval Email Digest Preview</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Busy founders can approve or reject qualified candidates directly from Slack or this daily digest without opening the dashboard.
          </p>

          {digest && digest.items.length > 0 ? (
            <div className="mt-4 space-y-3">
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                Subject: {digest.subject}
              </p>
              {digest.items.map((item) => (
                <div key={item.application_id} className="rounded-xl border border-slate-200 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <strong>
                      {item.sender_name} ({item.overall_score ?? "-"}/100)
                    </strong>
                    <span className="text-slate-500">{item.pipeline_name}</span>
                  </div>
                  <ul className="mt-2 space-y-1 text-slate-600">
                    {item.evidence_highlights.map((h, i) => (
                      <li key={i}>• &ldquo;{h}&rdquo;</li>
                    ))}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <a
                      href={item.approve_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve &amp; Send <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={item.reject_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Reject
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-6 rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
              No candidates currently waiting for approval — your inbox is clean!
            </p>
          )}
        </section>

        {/* Setback #7: GDPR Retention & Privacy */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h2 className="text-base font-bold text-slate-900">Data Privacy &amp; GDPR Retention Controls</h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Enforces automatic data retention for rejected CVs, strips PII during Blind Screening, discloses AI-assisted screening politely in automated replies, and keeps immutable human-approval audit logs.
            </p>

            <ul className="mt-4 space-y-2 text-xs text-slate-700">
              <li className="rounded-lg bg-emerald-50/70 px-3 py-2">
                ✓ AI-assisted screening disclosure appended automatically to automated replies
              </li>
              <li className="rounded-lg bg-emerald-50/70 px-3 py-2">
                ✓ LLM has zero email-sending tools — backend state machine &amp; human click control every send
              </li>
              <li className="rounded-lg bg-emerald-50/70 px-3 py-2">
                ✓ Hard loop guard caps automated AI outbound replies per thread to prevent OOO storms
              </li>
            </ul>
          </div>

          <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runCleanup(false)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Purge Expired Rejected CVs
              </button>
              <button
                onClick={() => runCleanup(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                Anonymize All Rejected Now
              </button>
            </div>
            {gdprResult && (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">{gdprResult}</p>
            )}
          </div>
        </section>
      </div>

      {/* Immutable Human Approval Audit Trail */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-5 w-5 text-slate-700" />
          <h2 className="text-base font-bold text-slate-900">Human Approval Audit Log ({logs.length})</h2>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="py-2.5 pr-4">Timestamp</th>
                <th className="py-2.5 pr-4">App ID</th>
                <th className="py-2.5 pr-4">Action</th>
                <th className="py-2.5 pr-4">Approver</th>
                <th className="py-2.5 pr-4">Channel</th>
                <th className="py-2.5 pr-4">Edited?</th>
                <th className="py-2.5">Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No approval decisions logged yet. Approve or reject a candidate in the Approval Queue to see the immutable audit trail.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 text-slate-600">{new Date(log.created_at).toLocaleString()}</td>
                    <td className="py-2.5 pr-4 font-mono">#{log.application_id}</td>
                    <td className="py-2.5 pr-4 font-semibold text-slate-900">{log.action.replace(/_/g, " ")}</td>
                    <td className="py-2.5 pr-4 text-slate-700">{log.approver_name}</td>
                    <td className="py-2.5 pr-4 text-slate-500">{log.approver_channel}</td>
                    <td className="py-2.5 pr-4">{log.draft_edited ? "Yes" : "No"}</td>
                    <td className="py-2.5">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                        {log.delivery_status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
