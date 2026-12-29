"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Lock, LogIn, ShieldCheck, UserPlus } from "lucide-react";
import { api, AuthUser, setAuthToken } from "@/lib/api";
import { Button, FieldLabel, Input } from "./ui/Primitives";

interface Props {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthGate({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"loading" | "setup" | "login" | "invite">("loading");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("reviewer");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get("invite");

    if (inv) {
      api
        .verifyInvite(inv)
        .then((info) => {
          setInviteToken(inv);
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
      .then((st) => setMode(st.initialized ? "login" : "setup"))
      .catch((e) => {
        setError(e.message || "Cannot reach backend API");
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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f7f7f5] px-4 py-12">
      <div className="w-full max-w-[400px] rounded-xl border border-[#e6e6e2] bg-white p-7 shadow-[0_4px_20px_rgba(20,20,19,0.05)]">
        {/* Monogram Header */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#141413] text-white">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1">
              <path d="M4 7.5 12 13l8-5.5" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
            </svg>
          </div>
          <div>
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-[#141413]">
              Agentic Mail
            </h1>
            <p className="text-[11.5px] text-[#7a7a73]">
              AI Screens &amp; Chases · Human Approves · AI Auto-Sends
            </p>
          </div>
        </div>

        {mode === "loading" ? (
          <div className="py-12 text-center text-[13px] text-[#8a8a83]">
            Verifying workspace status...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[#141413]">
                {mode === "setup"
                  ? "Initialize Founder Workspace"
                  : mode === "invite"
                  ? "Accept Team Invitation"
                  : "Sign in to your workspace"}
              </h2>
              <p className="mt-1 text-[12.5px] text-[#575752]">
                {mode === "setup"
                  ? "Create the first Admin account. Public registration locks permanently afterward."
                  : mode === "invite"
                  ? `Invited as ${inviteRole} for ${inviteEmail}.`
                  : "Invite-only workspace. Enter your team credentials."}
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2.5 text-[12px] text-[#991b1b]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {(mode === "setup" || mode === "invite") && (
              <div>
                <FieldLabel>Full Name</FieldLabel>
                <Input
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Morgan"
                />
              </div>
            )}

            {mode !== "invite" && (
              <div>
                <FieldLabel>Work Email</FieldLabel>
                <Input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@company.com"
                />
              </div>
            )}

            <div>
              <FieldLabel hint={mode !== "login" ? "Min 8 characters" : undefined}>
                Password
              </FieldLabel>
              <Input
                required
                type="password"
                minLength={mode === "login" ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            <Button type="submit" variant="primary" size="md" disabled={busy} className="w-full">
              {mode === "setup" ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  {busy ? "Initializing..." : "Create Founder Admin"}
                </>
              ) : mode === "invite" ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  {busy ? "Joining..." : "Join Workspace"}
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  {busy ? "Signing in..." : "Sign In"}
                </>
              )}
            </Button>

            <div className="flex items-center justify-center gap-1.5 border-t border-[#efefec] pt-3.5 text-[11px] text-[#8a8a83]">
              <Lock className="h-3 w-3" />
              <span>PBKDF2-SHA256 · Signed HS256 Sessions · Private CVs</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
