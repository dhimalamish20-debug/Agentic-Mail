"use client";

import { useEffect, useState } from "react";
import { ClipboardCheck, ExternalLink, MailCheck, ShieldCheck, Trash2 } from "lucide-react";
import { api, ApprovalLog, DigestPreview } from "@/lib/api";
import { Button, ConfirmDialog, PageHeader, Surface } from "./ui/Primitives";

interface Props {
  onChanged: () => void;
  onToast: (type: "success" | "error" | "info", message: string) => void;
}

export function AuditAndCompliance({ onChanged, onToast }: Props) {
  const [logs, setLogs] = useState<ApprovalLog[]>([]);
  const [digest, setDigest] = useState<DigestPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmForce, setConfirmForce] = useState(false);

  async function refresh() {
    const [l, d] = await Promise.all([api.getAuditLogs(), api.getDigestPreview()]);
    setLogs(l);
    setDigest(d);
  }

  useEffect(() => {
    let active = true;
    Promise.all([api.getAuditLogs(), api.getDigestPreview()])
      .then(([l, d]) => {
        if (!active) return;
        setLogs(l);
        setDigest(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function runCleanup(forceAllRejected: boolean) {
    setBusy(true);
    try {
      const res = await api.runGdprCleanup(forceAllRejected);
      setConfirmForce(false);
      onToast(
        "success",
        `GDPR cleanup complete: ${res.records_anonymized} record(s) anonymized, ${res.files_deleted} CV file(s) deleted.`
      );
      await refresh();
      onChanged();
    } catch (e: unknown) {
      onToast("error", e instanceof Error ? e.message : "GDPR cleanup failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit & GDPR"
        description="Immutable human-approval audit trail, 1-click daily approval digest, and automated data retention controls."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Daily Email Digest Preview */}
        <Surface className="flex flex-col overflow-hidden">
          <div className="border-b border-[#efefec] px-5 py-4">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
              <MailCheck className="h-4 w-4 text-[#575752]" />
              1-Click Approval Digest Preview
            </h2>
            <p className="mt-0.5 text-[12px] text-[#7a7a73]">
              Signed links allow executives to approve or reject qualified candidates directly from Slack or email.
            </p>
          </div>
          <div className="flex-1 p-5">
            {digest && digest.items.length > 0 ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] px-3 py-2 text-[12px] font-medium text-[#3f3f3a]">
                  {digest.subject}
                </div>
                {digest.items.map((item) => (
                  <div
                    key={item.application_id}
                    className="rounded-lg border border-[#e6e6e2] p-3.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-[#141413]">
                        {item.sender_name} ({item.overall_score ?? "—"}/100)
                      </strong>
                      <span className="text-[#7a7a73]">{item.pipeline_name}</span>
                    </div>
                    <ul className="mt-2 space-y-1 text-[#575752]">
                      {item.evidence_highlights.map((h, i) => (
                        <li key={i}>• &ldquo;{h}&rdquo;</li>
                      ))}
                    </ul>
                    <div className="mt-3 flex items-center gap-2">
                      <a
                        href={item.approve_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-[#047857] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#065f46]"
                      >
                        Approve &amp; Send <ExternalLink className="h-3 w-3" />
                      </a>
                      <a
                        href={item.reject_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#fecaca] bg-white px-2.5 text-[11.5px] font-medium text-[#b91c1c] hover:bg-[#fef2f2]"
                      >
                        Reject
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-[#e6e6e2] bg-[#fbfbfa] px-4 py-10 text-center text-[12.5px] text-[#8a8a83]">
                No candidates waiting for approval right now.
              </div>
            )}
          </div>
        </Surface>

        {/* GDPR Retention Controls */}
        <Surface className="flex flex-col justify-between overflow-hidden">
          <div>
            <div className="border-b border-[#efefec] px-5 py-4">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
                <ShieldCheck className="h-4 w-4 text-[#047857]" />
                Privacy &amp; GDPR Retention
              </h2>
              <p className="mt-0.5 text-[12px] text-[#7a7a73]">
                Automated safeguards protecting candidate personal data and compliance posture.
              </p>
            </div>
            <ul className="divide-y divide-[#efefec] px-5 text-[12.5px] text-[#3f3f3a]">
              <li className="py-3">
                ✓ Polite AI-assisted screening disclosure appended to automated outbound emails
              </li>
              <li className="py-3">
                ✓ AI has zero email-sending tools — backend state machine &amp; human click control final sends
              </li>
              <li className="py-3">
                ✓ Hard loop cap (max 2 automated AI replies per thread) prevents OOO reply wars
              </li>
              <li className="py-3">
                ✓ CVs stored privately behind signed 5-minute download tokens and purged on GDPR cleanup
              </li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[#efefec] bg-[#fbfbfa] px-5 py-4">
            <Button variant="primary" onClick={() => runCleanup(false)} disabled={busy}>
              <Trash2 className="h-3.5 w-3.5" />
              Purge Expired Rejected CVs
            </Button>
            <Button variant="danger" onClick={() => setConfirmForce(true)} disabled={busy}>
              Anonymize All Rejected Now
            </Button>
          </div>
        </Surface>
      </div>

      {/* Immutable Audit Trail Table */}
      <Surface className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
            <ClipboardCheck className="h-4 w-4 text-[#575752]" />
            Human Approval Audit Log
          </h2>
          <span className="font-mono text-[11.5px] text-[#8a8a83] tabular-nums">
            {logs.length} entries
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-[#efefec] bg-[#fbfbfa] text-[11px] font-medium uppercase tracking-[0.04em] text-[#8a8a83]">
              <tr>
                <th className="px-5 py-2.5">Timestamp</th>
                <th className="px-3 py-2.5">Application</th>
                <th className="px-3 py-2.5">Action</th>
                <th className="px-3 py-2.5">Approver</th>
                <th className="px-3 py-2.5">Channel</th>
                <th className="px-3 py-2.5">Edited</th>
                <th className="px-5 py-2.5">Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efefec]">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-[12.5px] text-[#8a8a83]">
                    No human decisions logged yet. Approve or reject a candidate to see the audit trail.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#fbfbfa]">
                    <td className="px-5 py-2.5 font-mono text-[11.5px] text-[#575752] tabular-nums">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-[#141413]">
                      #{log.application_id}
                    </td>
                    <td className="px-3 py-2.5 font-medium capitalize text-[#141413]">
                      {log.action.replace(/_/g, " ")}
                    </td>
                    <td className="px-3 py-2.5 text-[#3f3f3a]">{log.approver_name}</td>
                    <td className="px-3 py-2.5 text-[#7a7a73]">{log.approver_channel}</td>
                    <td className="px-3 py-2.5 text-[#575752]">{log.draft_edited ? "Yes" : "No"}</td>
                    <td className="px-5 py-2.5">
                      <span className="rounded-md border border-[#e6e6e2] bg-[#f7f7f5] px-2 py-0.5 font-mono text-[11px] text-[#3f3f3a]">
                        {log.delivery_status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Surface>

      <ConfirmDialog
        open={confirmForce}
        title="Anonymize all rejected applications now?"
        description="This immediately deletes stored CV binaries and redacts personal identifiers for all rejected applications, preserving aggregate metrics and audit history."
        confirmLabel="Anonymize Rejected"
        confirmVariant="danger"
        busy={busy}
        onCancel={() => setConfirmForce(false)}
        onConfirm={() => runCleanup(true)}
      />
    </div>
  );
}
