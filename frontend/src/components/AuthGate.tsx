"use client";

import { useEffect, useState } from "react";
import { Lock, Mail, ShieldCheck, UserPlus, LogIn, AlertCircle } from "lucide-react";
import { api, AuthUser, setAuthToken } from "@/lib/api";

interface Props {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthGate({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"loading" | "setup" | "login" | "invite">("loading");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState<string>("");
  const [inviteRole, setInviteRole] = useState<string>("reviewer");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get("invite");

    if (inv) {
      setInviteToken(inv);
      api
        .verifyInvite(inv)
        .then((info) => {
          setInviteEmail(info.email);
          setInviteRole(info.role);
          setMode("invite");
        })
        .catch((e) => {
          setError(e.message || "Invite link is invalid or expired");
          setMode("login");
        });
      return;
    }

    api
      .getAuthStatus()
      .then((st) => {
        setMode(st.initialized ? "login" : "setup");
      })
      .catch((e) => {
        setError(`Cannot reach backend API: ${e.message}`);
        setMode("login");
      });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "setup") {
        const res = await api.setupFounder({ full_name: fullName, email, password });
        setAuthToken(res.access_token);
        onAuthenticated(res.user);
      } else if (mode === "invite" && inviteToken) {
        const res = await api.acceptInvite({ token: inviteToken, full_name: fullName, password });
        setAuthToken(res.access_token);
        window.history.replaceState({}, "", "/");
        onAuthenticated(res.user);
      } else {
        const res = await api.login({ email, password });
        setAuthToken(res.access_token);
        onAuthenticated(res.user);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-blue-50/40 to-indigo-100/50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-sm">
            <Mail className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">Agentic Mail</h1>
            <p className="text-xs font-medium text-slate-500">Invite-Only Private Team Workspace</p>
          </div>
        </div>

        {mode === "loading" ? (
          <div className="py-12 text-center text-sm text-slate-500">Checking workspace security...</div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "setup" && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs text-indigo-900">
                <p className="font-bold">First-Time Founder Setup</p>
                <p className="mt-1 leading-relaxed">
                  Create your Admin account below. Once created, public sign-ups are permanently locked — co-founders can only join via invite links you create.
                </p>
              </div>
            )}

            {mode === "invite" && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900">
                <p className="font-bold">You&apos;ve Been Invited ({inviteRole})</p>
                <p className="mt-1">
                  Creating team account for <strong>{inviteEmail}</strong>.
                </p>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {(mode === "setup" || mode === "invite") && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">Your Full Name</label>
                <input
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g., Amish Dhimal"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            {mode !== "invite" && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">Work Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@yourstartup.com"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Password {mode !== "login" && "(min 8 characters)"}
              </label>
              <input
                required
                type="password"
                minLength={mode === "login" ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {mode === "setup" ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  {busy ? "Locking Workspace..." : "Create Founder Admin Account"}
                </>
              ) : mode === "invite" ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  {busy ? "Joining Team..." : "Accept Invite & Join Workspace"}
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  {busy ? "Signing In..." : "Sign In"}
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-1.5 pt-2 text-[11px] text-slate-400">
              <Lock className="h-3.5 w-3.5" />
              <span>Protected by PBKDF2-SHA256 &amp; Signed Session Tokens</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
