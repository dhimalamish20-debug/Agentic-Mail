"use client";

import { useCallback, useEffect, useState } from "react";
import {
  api,
  AnalyticsSummary,
  ApplicationSummary,
  ApprovalLog,
  AuthUser,
  GateTemplate,
  getAuthToken,
  Pipeline,
  setAuthToken,
  SystemStatus,
} from "@/lib/api";
import { AppShell, NavSection } from "@/components/AppShell";
import { OverviewDashboard } from "@/components/OverviewDashboard";
import { ApprovalWorkspace } from "@/components/ApprovalWorkspace";
import { PipelineBuilder } from "@/components/PipelineBuilder";
import { EmailConnectPanel } from "@/components/EmailConnectPanel";
import { EmailSimulator } from "@/components/EmailSimulator";
import { AuditAndCompliance } from "@/components/AuditAndCompliance";
import { TeamSecurityPanel } from "@/components/TeamSecurityPanel";
import { SettingsPanel } from "@/components/SettingsPanel";
import { AuthGate } from "@/components/AuthGate";
import { ToastItem, ToastStack } from "@/components/ui/Primitives";

export default function DashboardPage() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [section, setSection] = useState<NavSection>("overview");
  const [focusedAppId, setFocusedAppId] = useState<number | null>(null);

  const [applications, setApplications] = useState<ApplicationSummary[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [templates, setTemplates] = useState<GateTemplate[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<ApprovalLog[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback((type: ToastItem["type"], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Verify existing session token on mount + check deep-linked applicationId
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const appParam = params.get("applicationId");
    const parsedAppId = appParam && !Number.isNaN(Number(appParam)) ? Number(appParam) : null;

    const token = getAuthToken();
    if (!token) {
      Promise.resolve().then(() => setAuthChecked(true));
      return;
    }
    api
      .getMe()
      .then((u) => {
        setCurrentUser(u);
        if (parsedAppId) {
          setFocusedAppId(parsedAppId);
          setSection("queue");
        }
      })
      .catch(() => setAuthToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [allApps, pList, tList, stats, sys, logs] = await Promise.all([
        api.listApplications(),
        api.listPipelines(),
        api.getTemplates(),
        api.getAnalytics(),
        api.getSystemStatus(),
        api.getAuditLogs(),
      ]);
      setApplications(allApps);
      setPipelines(pList);
      setTemplates(tList);
      setAnalytics(stats);
      setSystemStatus(sys);
      setAuditLogs(logs);
    } catch (e: unknown) {
      addToast(
        "error",
        e instanceof Error ? e.message : "Could not load workspace data from backend"
      );
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    Promise.all([
      api.listApplications(),
      api.listPipelines(),
      api.getTemplates(),
      api.getAnalytics(),
      api.getSystemStatus(),
      api.getAuditLogs(),
    ])
      .then(([allApps, pList, tList, stats, sys, logs]) => {
        if (!active) return;
        setApplications(allApps);
        setPipelines(pList);
        setTemplates(tList);
        setAnalytics(stats);
        setSystemStatus(sys);
        setAuditLogs(logs);
      })
      .catch((e: unknown) => {
        if (!active) return;
        addToast(
          "error",
          e instanceof Error ? e.message : "Could not load workspace data from backend"
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUser, addToast]);

  // Keep live workspace fresh every 15s when IMAP inbox sync is active
  useEffect(() => {
    if (!currentUser || !systemStatus?.mailbox?.running) return;
    const timer = setInterval(() => {
      loadAll();
    }, 15000);
    return () => clearInterval(timer);
  }, [currentUser, systemStatus?.mailbox?.running, loadAll]);

  function handleLogout() {
    setAuthToken(null);
    setCurrentUser(null);
  }

  async function handleSeedDemo() {
    setSeeding(true);
    try {
      const res = await api.seedDemo();
      addToast("success", res.message);
      await loadAll();
    } catch (e: unknown) {
      addToast("error", e instanceof Error ? e.message : "Failed to load sample data");
    } finally {
      setSeeding(false);
    }
  }

  function openApplicationInQueue(appId: number) {
    setFocusedAppId(appId);
    setSection("queue");
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f7f5] text-[13px] text-[#8a8a83]">
        Verifying secure session...
      </div>
    );
  }

  if (!currentUser) {
    return <AuthGate onAuthenticated={(user) => setCurrentUser(user)} />;
  }

  const awaitingCount = applications.filter(
    (a) => a.current_state === "AWAITING_HUMAN_APPROVAL"
  ).length;

  return (
    <>
      <AppShell
        activeSection={section}
        onNavigate={setSection}
        currentUser={currentUser}
        onLogout={handleLogout}
        onRefresh={loadAll}
        refreshing={loading}
        systemStatus={systemStatus}
        awaitingCount={awaitingCount}
        pipelineCount={pipelines.length}
      >
        {section === "overview" && (
          <OverviewDashboard
            analytics={analytics}
            applications={applications}
            pipelines={pipelines}
            auditLogs={auditLogs}
            systemStatus={systemStatus}
            onNavigate={setSection}
            onSelectApplication={openApplicationInQueue}
            onSeedDemo={handleSeedDemo}
            onRefresh={loadAll}
            onToast={addToast}
            seeding={seeding}
          />
        )}

        {section === "queue" && (
          <ApprovalWorkspace
            key={focusedAppId ?? "default"}
            applications={applications}
            pipelines={pipelines}
            loading={loading}
            initialSelectedId={focusedAppId}
            onUpdated={loadAll}
            onToast={addToast}
            onOpenSimulator={() => setSection("simulator")}
          />
        )}

        {section === "pipelines" && (
          <PipelineBuilder
            pipelines={pipelines}
            templates={templates}
            onChanged={loadAll}
            onToast={addToast}
          />
        )}

        {section === "connect" && (
          <EmailConnectPanel
            mailbox={systemStatus?.mailbox ?? null}
            onUpdated={loadAll}
            onOpenApplication={openApplicationInQueue}
            onToast={addToast}
          />
        )}

        {section === "simulator" && (
          <EmailSimulator
            pipelines={pipelines}
            systemStatus={systemStatus}
            onProcessed={(appId) => {
              loadAll();
              if (appId) openApplicationInQueue(appId);
            }}
            onToast={addToast}
          />
        )}

        {section === "compliance" && (
          <AuditAndCompliance onChanged={loadAll} onToast={addToast} />
        )}

        {section === "team" && (
          <TeamSecurityPanel currentUser={currentUser} onToast={addToast} />
        )}

        {section === "settings" && (
          <SettingsPanel
            currentUser={currentUser}
            systemStatus={systemStatus}
            onUpdated={loadAll}
            onToast={addToast}
          />
        )}
      </AppShell>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
