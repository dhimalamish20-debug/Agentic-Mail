"use client";

import { useEffect, useState } from "react";
import { Check, Copy, UserCheck, UserPlus, Users, UserX } from "lucide-react";
import { api, AuthUser, TeamInvite } from "@/lib/api";
import { Button, FieldLabel, Input, PageHeader, Select, Surface } from "./ui/Primitives";

interface Props {
  currentUser: AuthUser;
  onToast: (type: "success" | "error" | "info", message: string) => void;
}

export function TeamSecurityPanel({ currentUser, onToast }: Props) {
  const isAdmin = currentUser.role === "admin";

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "reviewer">("reviewer");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function refresh() {
    const uList = await api.listUsers();
    setUsers(uList);
    if (isAdmin) {
      const invList = await api.listInvites();
      setInvites(invList);
    }
  }

  useEffect(() => {
    let active = true;
    api
      .listUsers()
      .then((uList) => {
        if (active) setUsers(uList);
      })
      .catch(() => {});
    if (isAdmin) {
      api
        .listInvites()
        .then((invList) => {
          if (active) setInvites(invList);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [isAdmin]);

  function copyLink(url: string, id: number) {
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy("invite");
    try {
      const created = await api.createInvite({ email: inviteEmail, role: inviteRole });
      setInviteEmail("");
      onToast("success", `Single-use invite link created for ${created.email}.`);
      await refresh();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to create invite");
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleUser(u: AuthUser) {
    setBusy(`user-${u.id}`);
    try {
      await api.toggleUserActive(u.id);
      onToast("info", `${u.full_name} access ${u.is_active ? "revoked" : "restored"}.`);
      await refresh();
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setBusy(null);
    }
  }

  const pendingInvites = invites.filter((i) => !i.used);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team & Security"
        description="Invite-only workspace access control. Public registration is permanently disabled."
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 7 cols: Team Member Directory */}
        <div className="lg:col-span-7">
          <Surface className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#efefec] px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[#141413]">
                <Users className="h-4 w-4 text-[#575752]" />
                Workspace Members ({users.length})
              </h2>
              <span className="rounded-md border border-[#a7f3d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#065f46]">
                Invite-Only Active
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-[#efefec] bg-[#fbfbfa] text-[11px] font-medium uppercase tracking-[0.04em] text-[#8a8a83]">
                  <tr>
                    <th className="px-5 py-2.5">Member</th>
                    <th className="px-3 py-2.5">Role</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-5 py-2.5 text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efefec]">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#fbfbfa]">
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#141413]">
                          {u.full_name}{" "}
                          {u.id === currentUser.id && (
                            <span className="text-[11px] text-[#8a8a83]">(You)</span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#7a7a73]">{u.email}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span className="rounded border border-[#e6e6e2] bg-[#f7f7f5] px-2 py-0.5 text-[11px] font-medium capitalize text-[#3f3f3a]">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        {u.is_active ? (
                          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#047857]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" /> Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#b91c1c]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626]" /> Revoked
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {isAdmin && u.id !== currentUser.id ? (
                          <Button
                            variant={u.is_active ? "danger" : "secondary"}
                            size="xs"
                            disabled={busy === `user-${u.id}`}
                            onClick={() => handleToggleUser(u)}
                          >
                            {u.is_active ? (
                              <>
                                <UserX className="h-3 w-3" /> Revoke
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3 w-3" /> Restore
                              </>
                            )}
                          </Button>
                        ) : (
                          <span className="text-[11px] text-[#8a8a83]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Surface>
        </div>

        {/* Right 5 cols: Invite Generator + Active Invite Links */}
        <div className="space-y-6 lg:col-span-5">
          <Surface className="p-5">
            <h2 className="text-[14px] font-semibold text-[#141413]">Invite Co-Founder or Reviewer</h2>
            <p className="mt-0.5 text-[12px] text-[#7a7a73]">
              Generates a single-use, 7-day expiring link scoped to the invited email address.
            </p>

            {!isAdmin ? (
              <p className="mt-4 rounded-lg border border-[#e6e6e2] bg-[#fbfbfa] p-4 text-[12px] text-[#7a7a73]">
                Only Admin accounts can generate team invitations.
              </p>
            ) : (
              <form onSubmit={handleInvite} className="mt-4 space-y-3.5">
                <div>
                  <FieldLabel>Work Email *</FieldLabel>
                  <Input
                    required
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="cofounder@company.com"
                  />
                </div>
                <div>
                  <FieldLabel>Workspace Role</FieldLabel>
                  <Select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as "admin" | "reviewer")}
                  >
                    <option value="reviewer">Reviewer (Approve, Edit &amp; Reject candidates)</option>
                    <option value="admin">Admin (Full settings, billing, team &amp; GDPR control)</option>
                  </Select>
                </div>
                <Button type="submit" variant="primary" size="md" disabled={busy === "invite"}>
                  <UserPlus className="h-3.5 w-3.5" />
                  {busy === "invite" ? "Generating..." : "Create Invite Link"}
                </Button>
              </form>
            )}
          </Surface>

          {isAdmin && (
            <Surface className="overflow-hidden">
              <div className="border-b border-[#efefec] px-5 py-3.5">
                <h3 className="text-[13.5px] font-semibold text-[#141413]">
                  Pending Invitations ({pendingInvites.length})
                </h3>
              </div>
              {pendingInvites.length === 0 ? (
                <div className="px-5 py-8 text-center text-[12px] text-[#8a8a83]">
                  No unused invite links right now.
                </div>
              ) : (
                <div className="divide-y divide-[#efefec]">
                  {pendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 px-5 py-3 text-[12px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#141413]">
                          {inv.email}{" "}
                          <span className="capitalize text-[#7a7a73]">({inv.role})</span>
                        </p>
                        <code className="block truncate font-mono text-[10.5px] text-[#7a7a73]">
                          {inv.invite_url}
                        </code>
                      </div>
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => copyLink(inv.invite_url, inv.id)}
                      >
                        {copiedId === inv.id ? (
                          <>
                            <Check className="h-3 w-3 text-[#047857]" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Copy
                          </>
                        )}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}
