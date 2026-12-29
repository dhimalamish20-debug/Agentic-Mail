"use client";

import React, { useState } from "react";
import {
  LayoutDashboard,
  Inbox,
  GitBranch,
  Mail,
  FlaskConical,
  ShieldCheck,
  Users,
  Settings,
  LogOut,
  RefreshCw,
  Menu,
  X,
  ChevronRight,
} from "lucide-react";
import { AuthUser, SystemStatus } from "@/lib/api";

export type NavSection =
  | "overview"
  | "queue"
  | "pipelines"
  | "connect"
  | "simulator"
  | "compliance"
  | "team"
  | "settings";

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  highlightBadge?: boolean;
  liveDot?: boolean;
}

interface Props {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  currentUser: AuthUser;
  onLogout: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  systemStatus: SystemStatus | null;
  awaitingCount: number;
  pipelineCount: number;
  children: React.ReactNode;
}

const SECTION_LABELS: Record<NavSection, string> = {
  overview: "Overview",
  queue: "Approval Queue",
  pipelines: "Pipelines",
  connect: "Connect Email",
  simulator: "Simulator",
  compliance: "Audit & GDPR",
  team: "Team & Security",
  settings: "Settings",
};

export function AppShell({
  activeSection,
  onNavigate,
  currentUser,
  onLogout,
  onRefresh,
  refreshing,
  systemStatus,
  awaitingCount,
  pipelineCount,
  children,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navGroups: Array<{ label: string; items: NavItem[] }> = [
    {
      label: "Workspace",
      items: [
        { id: "overview", label: "Overview", icon: LayoutDashboard },
        {
          id: "queue",
          label: "Approval Queue",
          icon: Inbox,
          badge: awaitingCount,
          highlightBadge: awaitingCount > 0,
        },
        {
          id: "pipelines",
          label: "Pipelines",
          icon: GitBranch,
          badge: pipelineCount,
        },
      ],
    },
    {
      label: "Automation",
      items: [
        {
          id: "connect",
          label: "Connect Email",
          icon: Mail,
          liveDot: Boolean(systemStatus?.mailbox?.running),
        },
        { id: "simulator", label: "Simulator", icon: FlaskConical },
      ],
    },
    {
      label: "Governance",
      items: [
        { id: "compliance", label: "Audit & GDPR", icon: ShieldCheck },
        { id: "team", label: "Team & Security", icon: Users },
        { id: "settings", label: "Settings", icon: Settings },
      ],
    },
  ];

  const initials = currentUser.full_name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  function selectNav(id: NavSection) {
    onNavigate(id);
    setMobileOpen(false);
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#fbfbfa]">
      {/* Brand mark */}
      <div className="flex h-13 items-center justify-between border-b border-[#e6e6e2] px-4">
        <button
          onClick={() => selectNav("overview")}
          className="flex items-center gap-2.5 text-left focus:outline-none"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#141413] text-white">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1">
              <path d="M4 7.5 12 13l8-5.5" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
            </svg>
          </div>
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold tracking-[-0.015em] text-[#141413]">
              Agentic Mail
            </div>
            <div className="text-[10.5px] text-[#8a8a83]">AI Screening · Human Gate</div>
          </div>
        </button>
        <button
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-[#8a8a83] hover:bg-[#efefec] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8a8a83]">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => selectNav(item.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                      active
                        ? "bg-[#ecece7] font-semibold text-[#141413]"
                        : "font-medium text-[#575752] hover:bg-[#f2f2ef] hover:text-[#141413]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#141413]" : "text-[#7a7a73]"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      {item.liveDot && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#059669]"
                          title="Live IMAP auto-sync running"
                        />
                      )}
                      {item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
                            item.highlightBadge
                              ? "bg-[#fef3c7] text-[#92400e]"
                              : "bg-[#e6e6e2] text-[#575752]"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom System Health + Account */}
      <div className="border-t border-[#e6e6e2] p-3 space-y-2.5">
        {systemStatus && (
          <div className="rounded-lg border border-[#e6e6e2] bg-white px-2.5 py-2 text-[11px] space-y-1">
            <div className="flex items-center justify-between text-[#575752]">
              <span>AI Engine</span>
              <span className="font-mono font-medium uppercase text-[#141413]">
                {systemStatus.llm_provider}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#575752]">
              <span>Outbound Mail</span>
              <span className="font-mono font-medium uppercase text-[#141413]">
                {systemStatus.email_provider}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#575752]">
              <span>Inbox Listener</span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  systemStatus.mailbox?.running ? "text-[#047857]" : "text-[#8a8a83]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    systemStatus.mailbox?.running ? "bg-[#059669]" : "bg-[#a8a8a0]"
                  }`}
                />
                {systemStatus.mailbox?.running ? "Live" : "Paused"}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#d4d4ce] bg-white text-[11px] font-semibold text-[#141413]">
              {initials}
            </div>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[12px] font-semibold text-[#141413]">
                {currentUser.full_name}
              </p>
              <p className="truncate text-[10.5px] capitalize text-[#8a8a83]">{currentUser.role}</p>
            </div>
          </div>
          <button
            onClick={onLogout}
            title="Sign out"
            className="rounded-md p-1.5 text-[#7a7a73] transition-colors hover:bg-[#fef2f2] hover:text-[#b91c1c]"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f7f7f5] text-[#141413]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[236px] shrink-0 border-r border-[#e6e6e2] lg:fixed lg:inset-y-0 lg:left-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#141413]/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[260px] max-w-[82vw] border-r border-[#e6e6e2] shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[236px]">
        {/* Refined Topbar */}
        <header className="sticky top-0 z-30 flex h-13 items-center justify-between border-b border-[#e6e6e2] bg-[#fbfbfa]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2 text-[12.5px]">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-[#575752] hover:bg-[#efefec] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="hidden text-[#8a8a83] sm:inline">Agentic Mail</span>
            <ChevronRight className="hidden h-3.5 w-3.5 text-[#b8b8b0] sm:inline" />
            <span className="font-semibold text-[#141413]">{SECTION_LABELS[activeSection]}</span>
          </div>

          <div className="flex items-center gap-2">
            {awaitingCount > 0 && activeSection !== "queue" && (
              <button
                onClick={() => onNavigate("queue")}
                className="hidden items-center gap-1.5 rounded-md border border-[#fde68a] bg-[#fffbeb] px-2.5 py-1 text-[11.5px] font-medium text-[#92400e] transition-colors hover:bg-[#fef3c7] sm:inline-flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#d97706]" />
                {awaitingCount} awaiting approval
              </button>
            )}
            <button
              onClick={onRefresh}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4ce] bg-white px-2.5 text-[12px] font-medium text-[#575752] transition-colors hover:bg-[#f2f2ef] hover:text-[#141413]"
              title="Refresh workspace data"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </header>

        {/* Page Container */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
