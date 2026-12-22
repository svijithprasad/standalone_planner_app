import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIcon,
  BlocksIcon,
  Building2Icon,
  CheckCircle2Icon,
  ChevronRightIcon,
  CloudIcon,
  DatabaseIcon,
  FactoryIcon,
  KeyRoundIcon,
  LayersIcon,
  LockIcon,
  LogOutIcon,
  MoonIcon,
  PackageIcon,
  PlusIcon,
  PlugZapIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
  ShieldCheckIcon,
  SunIcon,
  TruckIcon,
  UnplugIcon,
  UserCheckIcon,
  UserPlusIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { LiquidSegments } from "@/components/liquid-segments";
import { InventoryPlannerView } from "@/plugins/inventory/InventoryPlannerView";
import {
  InexoStreamerClient,
  type ConnectionMode,
  type PacketTelemetryEntry,
  type StreamerSessionInfo,
} from "@/lib/streamer-client";
import type {
  PlannerCompany,
  PlannerJob,
  PlannerModuleDescriptor,
  PlannerScenario,
  RunSolveOverrides,
} from "@/sdk/types";

const DEFAULT_RELAY_URL =
  import.meta.env.VITE_DEFAULT_RELAY_URL || "http://127.0.0.1:8787";

interface SaasUser {
  id: string;
  email: string;
  full_name: string;
  org_id: string;
  org_name: string;
  role: "viewer" | "planner" | "approver" | "admin";
}

interface OrgGateway {
  gateway_uid: string;
  name: string;
  erp_type: string;
  online: boolean;
}

function getModuleIcon(iconName: string) {
  switch (iconName) {
    case "package":
      return <PackageIcon className="size-3.5" />;
    case "factory":
      return <FactoryIcon className="size-3.5" />;
    case "truck":
      return <TruckIcon className="size-3.5" />;
    default:
      return <BlocksIcon className="size-3.5" />;
  }
}

export function App() {
  // Auth / Topology Tab State
  const [authTab, setAuthTab] = useState<"saas" | "direct" | "manual_relay">("saas");
  const [saasMode, setSaasMode] = useState<"login" | "register">("login");
  const [relayBaseUrl, setRelayBaseUrl] = useState<string>(DEFAULT_RELAY_URL);

  // Cloud SaaS Account State
  const [email, setEmail] = useState("admin@inexo.local");
  const [password, setPassword] = useState("inexo123");
  const [orgName, setOrgName] = useState("");
  const [fullName, setFullName] = useState("");
  const [saasJwt, setSaasJwt] = useState<string | null>(null);
  const [saasUser, setSaasUser] = useState<SaasUser | null>(null);
  const [orgGateways, setOrgGateways] = useState<OrgGateway[]>([]);

  // Org Admin Bind Gateway Dialog
  const [bindDialogOpen, setBindDialogOpen] = useState(false);
  const [bindUid, setBindUid] = useState("");
  const [bindName, setBindName] = useState("Client Odoo Streamer");
  const [bindErpType, setBindErpType] = useState("Odoo 20.0");
  const [bindKey, setBindKey] = useState("");

  // Org Admin Invite User Dialog
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invEmail, setInvEmail] = useState("");
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<"viewer" | "planner" | "approver">("planner");
  const [invPassword, setInvPassword] = useState("welcome123");

  // Direct / Manual Pairing State
  const [directUrl, setDirectUrl] = useState("http://localhost:8069");
  const [pairingKey, setPairingKey] = useState("");
  const [manualGatewayUid, setManualGatewayUid] = useState("");

  const [connecting, setConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const clientRef = useRef<InexoStreamerClient | null>(null);
  const [session, setSession] = useState<StreamerSessionInfo | null>(null);
  const [activeMode, setActiveMode] = useState<ConnectionMode>("relay");
  const [packetLogs, setPacketLogs] = useState<PacketTelemetryEntry[]>([]);
  const [securityDialogOpen, setSecurityDialogOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: "info" | "success" | "warning" | "danger" } | null>(null);
  const showToast = useCallback(
    (msg: string, tone: "info" | "success" | "warning" | "danger" = "info") => {
      setToast({ msg, tone });
      window.setTimeout(() => setToast(null), 5000);
    },
    [],
  );

  // Planner Data State
  const [loading, setLoading] = useState(false);
  const [company, setCompany] = useState<PlannerCompany>({
    id: 1,
    name: "Company",
    currency_symbol: "$",
  });
  const [companies, setCompanies] = useState<PlannerCompany[]>([]);
  const [modules, setModules] = useState<PlannerModuleDescriptor[]>([]);
  const [scenarios, setScenarios] = useState<PlannerScenario[]>([]);
  const [activeModuleCode, setActiveModuleCode] = useState("inventory");
  const [activeScenarioId, setActiveScenarioId] = useState<number | null>(null);
  const [activeJob, setActiveJob] = useState<PlannerJob | null>(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [newScenarioName, setNewScenarioName] = useState("");
  const unsubSseRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  const loadBootstrap = useCallback(
    async (client: InexoStreamerClient, targetCompanyId?: number) => {
      setLoading(true);
      try {
        const res = await client.rpc<{
          company: PlannerCompany;
          companies: PlannerCompany[];
          modules: PlannerModuleDescriptor[];
          scenarios: PlannerScenario[];
        }>("bootstrap", targetCompanyId ? { company_id: targetCompanyId } : {});

        setCompany(res.company);
        setCompanies(res.companies || []);
        setModules(res.modules || []);
        setScenarios(res.scenarios || []);

        const firstMod = res.modules?.[0]?.code || "inventory";
        setActiveModuleCode((prev) =>
          res.modules.some((m) => m.code === prev) ? prev : firstMod,
        );
        const matchSc =
          res.scenarios.find((s) => s.module_code === firstMod) || res.scenarios[0];
        setActiveScenarioId((prev) =>
          prev && res.scenarios.some((s) => s.id === prev)
            ? prev
            : (matchSc?.id ?? null),
        );
      } catch (err: any) {
        showToast(err?.message || "Failed to fetch encrypted planner bootstrap.", "danger");
      } finally {
        setLoading(false);
      }
    },
    [showToast],
  );

  // Cloud SaaS Sign In / Register
  const handleSaasAuth = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setConnecting(true);
      setAuthError(null);
      try {
        const cleanRelay = relayBaseUrl.replace(/\/+$/, "");
        const endpoint = saasMode === "login" ? "/auth/login" : "/auth/register";
        const body =
          saasMode === "login"
            ? { email, password }
            : { org_name: orgName || "My Organization", email, full_name: fullName || "Admin", password };
        const resp = await fetch(`${cleanRelay}${endpoint}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.detail || "Authentication failed.");
        }
        setSaasJwt(data.access_token);
        setSaasUser(data.user);
        setOrgGateways(data.gateways || []);
      } catch (err: any) {
        setAuthError(err?.message || "Failed to contact Cloud Control Plane.");
      } finally {
        setConnecting(false);
      }
    },
    [email, fullName, orgName, password, relayBaseUrl, saasMode],
  );

  // Connect to Org Gateway using Signed SaaS Grant (no raw Pairing Key needed!)
  const handleConnectWithGrant = useCallback(
    async (gwUid: string) => {
      if (!saasJwt) return;
      setConnecting(true);
      setAuthError(null);
      try {
        const cleanRelay = relayBaseUrl.replace(/\/+$/, "");
        const gResp = await fetch(`${cleanRelay}/auth/session-grant`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${saasJwt}`,
          },
          body: JSON.stringify({ gateway_uid: gwUid }),
        });
        const gData = await gResp.json();
        if (!gResp.ok) {
          throw new Error(gData.detail || "Failed to obtain SaaS user grant.");
        }

        const client = new InexoStreamerClient({
          mode: "relay",
          baseUrl: cleanRelay,
          gatewayUid: gwUid,
          userGrantToken: gData.user_grant_token,
        });
        client.subscribeLogs(() => setPacketLogs([...client.packetLogs]));
        const sess = await client.connect();
        clientRef.current = client;
        setActiveMode("relay");
        setSession(sess);
        await loadBootstrap(client);
        showToast(
          `Signed in as ${sess.actorEmail} (${sess.actorRole.toUpperCase()}) via E2EE SaaS Grant.`,
          "success",
        );
      } catch (err: any) {
        setAuthError(err?.message || "E2EE Handshake via Cloud Relay failed.");
      } finally {
        setConnecting(false);
      }
    },
    [loadBootstrap, relayBaseUrl, saasJwt, showToast],
  );

  // Connect directly via Pairing Key (Direct LAN or Manual Relay)
  const handleManualConnect = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setConnecting(true);
      setAuthError(null);
      try {
        const m: ConnectionMode = authTab === "direct" ? "direct" : "relay";
        const url = authTab === "direct" ? directUrl.trim() : relayBaseUrl.trim();
        const client = new InexoStreamerClient({
          mode: m,
          baseUrl: url,
          pairingKey: pairingKey.trim(),
          gatewayUid: manualGatewayUid.trim() || undefined,
        });
        client.subscribeLogs(() => setPacketLogs([...client.packetLogs]));
        const sess = await client.connect();
        clientRef.current = client;
        setActiveMode(m);
        setSession(sess);
        await loadBootstrap(client);
        showToast(`ECDH P-256 + AES-256-GCM tunnel established (${sess.gatewayName}).`, "success");
      } catch (err: any) {
        setAuthError(err?.message || "Failed to establish E2EE handshake.");
      } finally {
        setConnecting(false);
      }
    },
    [authTab, directUrl, loadBootstrap, manualGatewayUid, pairingKey, relayBaseUrl, showToast],
  );

  const handleBindGateway = useCallback(async () => {
    if (!saasJwt) return;
    try {
      const cleanRelay = relayBaseUrl.replace(/\/+$/, "");
      const resp = await fetch(`${cleanRelay}/auth/gateways`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${saasJwt}` },
        body: JSON.stringify({
          gateway_uid: bindUid,
          name: bindName,
          erp_type: bindErpType,
          pairing_key: bindKey,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Failed to bind gateway.");
      setOrgGateways((prev) => [data, ...prev.filter((g) => g.gateway_uid !== data.gateway_uid)]);
      setBindDialogOpen(false);
      showToast(`Registered gateway "${data.name}"`, "success");
    } catch (err: any) {
      showToast(err.message, "danger");
    }
  }, [bindErpType, bindKey, bindName, bindUid, relayBaseUrl, saasJwt, showToast]);

  const handleInviteUser = useCallback(async () => {
    if (!saasJwt) return;
    try {
      const cleanRelay = relayBaseUrl.replace(/\/+$/, "");
      const resp = await fetch(`${cleanRelay}/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${saasJwt}` },
        body: JSON.stringify({
          email: invEmail,
          full_name: invName || invEmail,
          role: invRole,
          password: invPassword,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Failed to invite user.");
      setInviteOpen(false);
      setInvEmail("");
      setInvName("");
      showToast(`Invited ${data.email} as ${data.role.toUpperCase()}`, "success");
    } catch (err: any) {
      showToast(err.message, "danger");
    }
  }, [invEmail, invName, invPassword, invRole, relayBaseUrl, saasJwt, showToast]);

  const handleDisconnectStream = useCallback(() => {
    unsubSseRef.current?.();
    clientRef.current = null;
    setSession(null);
    setScenarios([]);
    setModules([]);
    setPacketLogs([]);
  }, []);

  const handleFullSignOut = useCallback(() => {
    handleDisconnectStream();
    setSaasJwt(null);
    setSaasUser(null);
    setOrgGateways([]);
  }, [handleDisconnectStream]);

  const moduleScenarios = useMemo(
    () => scenarios.filter((s) => s.module_code === activeModuleCode),
    [scenarios, activeModuleCode],
  );
  const activeModule = useMemo(
    () => modules.find((m) => m.code === activeModuleCode) || modules[0] || null,
    [modules, activeModuleCode],
  );
  const activeScenario = useMemo(
    () => moduleScenarios.find((s) => s.id === activeScenarioId) || moduleScenarios[0] || null,
    [moduleScenarios, activeScenarioId],
  );

  const handleRunSolve = useCallback(
    async (overrides: RunSolveOverrides) => {
      const client = clientRef.current;
      const targetId = overrides.scenario_id ?? activeScenario?.id;
      if (!client || !targetId) return;
      try {
        const res = await client.rpc<{ job: PlannerJob; scenario: PlannerScenario; error?: string }>(
          "scenarios/run",
          {
            scenario_id: targetId,
            horizon_days: overrides.horizon_days,
            lookback_days: overrides.lookback_days,
            budget_limit: overrides.budget_limit,
            target_roi_pct: overrides.target_roi_pct,
            service_level_pct: overrides.service_level_pct,
            assumptions: overrides.assumptions,
          },
        );
        if (res.error) {
          showToast(res.error, "danger");
          return;
        }
        setActiveJob(res.job);
        setScenarios((prev) =>
          prev.map((s) => (s.id === res.scenario.id ? { ...s, ...res.scenario } : s)),
        );

        // Immediate completion (standalone agent) or SSE live push (Odoo Direct / Cloud Relay SSE)
        if (res.job.state === "done" || res.job.state === "failed") {
          return;
        }
        unsubSseRef.current?.();
        unsubSseRef.current = client.subscribeJobEvents(
          res.job.id,
          (frame) => {
            setActiveJob(frame.job);
            if (frame.job?.state === "done" || frame.job?.state === "failed") {
              if (frame.scenario) {
                setScenarios((prev) =>
                  prev.map((s) => (s.id === frame.scenario.id ? frame.scenario : s)),
                );
              }
              showToast(
                frame.job.state === "done"
                  ? "Forecast & MILP optimization streamed over E2EE SSE."
                  : frame.job.error_message || "Solver failed.",
                frame.job.state === "done" ? "success" : "danger",
              );
            }
          },
          (err) => {
            showToast(err.message, "danger");
            setActiveJob(null);
          },
        );
      } catch (err: any) {
        showToast(err?.message || "Blocked or failed launching scenario.", "danger");
      }
    },
    [activeScenario?.id, showToast],
  );

  const handleCreateScenario = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !activeModule) return;
    const label = newScenarioName.trim() || `${activeModule.name} — Stress Test`;
    try {
      const defaults = activeModule.default_assumptions || {};
      const res = await client.rpc<{ scenario: PlannerScenario }>("scenarios/create", {
        name: label,
        module_code: activeModule.code,
        company_id: company.id,
        horizon_days: activeScenario?.horizon_days ?? defaults.horizon_days ?? 30,
        lookback_days: activeScenario?.lookback_days ?? defaults.lookback_days ?? 90,
        budget_limit: activeScenario?.budget_limit ?? defaults.budget_limit ?? 50000,
        target_roi_pct: activeScenario?.target_roi_pct ?? defaults.target_roi_pct ?? 20,
        service_level_pct: activeScenario?.service_level_pct ?? defaults.service_level_pct ?? 95,
        assumptions: activeScenario?.assumptions ?? defaults,
      });
      setScenarios((prev) => [...prev, res.scenario]);
      setActiveScenarioId(res.scenario.id);
      setNewScenarioName("");
      setNewDialogOpen(false);
      showToast(`Created scenario "${res.scenario.name}"`, "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to create scenario.", "danger");
    }
  }, [activeModule, activeScenario, company.id, newScenarioName, showToast]);

  const handleCreateAndRunPreset = useCallback(
    async (name: string, overrides: Partial<RunSolveOverrides>) => {
      const client = clientRef.current;
      if (!client || !activeModule) return;
      try {
        const defaults = activeModule.default_assumptions || {};
        const payload = {
          name,
          module_code: activeModule.code,
          company_id: company.id,
          horizon_days: Number(overrides.horizon_days ?? activeScenario?.horizon_days ?? 30),
          lookback_days: Number(overrides.lookback_days ?? activeScenario?.lookback_days ?? 90),
          budget_limit: Number(overrides.budget_limit ?? activeScenario?.budget_limit ?? 50000),
          target_roi_pct: Number(overrides.target_roi_pct ?? activeScenario?.target_roi_pct ?? 20),
          service_level_pct: Number(overrides.service_level_pct ?? activeScenario?.service_level_pct ?? 95),
          assumptions: {
            ...(activeScenario?.assumptions ?? defaults),
            ...(overrides.assumptions || {}),
          },
        };
        const created = await client.rpc<{ scenario: PlannerScenario }>("scenarios/create", payload);
        setScenarios((prev) => [...prev, created.scenario]);
        setActiveScenarioId(created.scenario.id);
        await handleRunSolve({ scenario_id: created.scenario.id, ...payload });
      } catch (err: any) {
        showToast(err?.message || "Blocked or failed creating preset scenario.", "danger");
      }
    },
    [activeModule, activeScenario, company.id, handleRunSolve, showToast],
  );

  const handleDeleteScenario = useCallback(
    async (scenarioId: number) => {
      const client = clientRef.current;
      if (!client || moduleScenarios.length <= 1) return;
      try {
        await client.rpc("scenarios/delete", { scenario_id: scenarioId });
        const remaining = scenarios.filter((s) => s.id !== scenarioId);
        setScenarios(remaining);
        const next = remaining.find((s) => s.module_code === activeModuleCode);
        setActiveScenarioId(next?.id ?? null);
      } catch (err: any) {
        showToast(err?.message || "Delete blocked or failed.", "danger");
      }
    },
    [activeModuleCode, moduleScenarios.length, scenarios, showToast],
  );

  const handleApplyRecommendation = useCallback(
    async (recId: number) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        const res = await client.rpc<{
          recommendation: any;
          action_result?: { res_model: string; res_id: number; display_name: string };
          error?: string;
        }>("recommendations/apply", { recommendation_id: recId });
        if (res.error) {
          showToast(res.error, "danger");
          return;
        }
        setScenarios((prev) =>
          prev.map((sc) =>
            sc.id === res.recommendation.scenario_id
              ? {
                  ...sc,
                  recommendations: (sc.recommendations || []).map((r) =>
                    r.id === recId ? res.recommendation : r,
                  ),
                }
              : sc,
          ),
        );
        showToast(
          `Created ${res.action_result?.display_name || "Record"} in source ERP via E2EE Streamer.`,
          "success",
        );
      } catch (err: any) {
        showToast(err?.message || "Blocked by RBAC or ERP error.", "danger");
      }
    },
    [showToast],
  );

  const handleDismissRecommendation = useCallback(
    async (recId: number) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        const res = await client.rpc<{ recommendation: any }>("recommendations/dismiss", {
          recommendation_id: recId,
        });
        setScenarios((prev) =>
          prev.map((sc) =>
            sc.id === res.recommendation.scenario_id
              ? {
                  ...sc,
                  recommendations: (sc.recommendations || []).map((r) =>
                    r.id === recId ? res.recommendation : r,
                  ),
                }
              : sc,
          ),
        );
      } catch (err: any) {
        showToast(err?.message || "Failed to dismiss.", "danger");
      }
    },
    [showToast],
  );

  const handleOpenRecord = useCallback(
    (resModel: string, resId: number) => {
      if (activeMode === "direct" && directUrl) {
        window.open(`${directUrl.replace(/\/+$/, "")}/odoo/action-${resModel}?id=${resId}`, "_blank", "noopener,noreferrer");
      } else {
        showToast(`Created ERP record: ${resModel} #${resId}`, "info");
      }
    },
    [activeMode, directUrl, showToast],
  );

  const isRunning = activeJob?.state === "running" || activeJob?.state === "queued";

  // ── 1. Onboarding / Cloud SaaS Login Screen ──
  if (!session) {
    return (
      <div className="min-h-screen w-full bg-background text-foreground flex flex-col justify-between p-4 md:p-8">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <LayersIcon className="size-4.5" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight">NexPlan Cloud SaaS Shell</div>
              <div className="text-[11px] text-muted-foreground">
                Zero-Knowledge Multi-ERP Forecasting &amp; Optimizer
              </div>
            </div>
          </div>

          <Button size="icon-sm" variant="outline" onClick={() => setDarkMode((v) => !v)}>
            {darkMode ? <SunIcon className="size-4" /> : <MoonIcon className="size-4" />}
          </Button>
        </div>

        <div className="mx-auto my-8 grid w-full max-w-5xl grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <Card className="lg:col-span-7 bg-card p-6 shadow-sm">
            <div className="flex flex-col gap-5">
              <div>
                <Badge variant="outline" className="mb-2 gap-1.5 text-[11px] font-medium">
                  <LockIcon className="size-3 text-emerald-600" />
                  SaaS Grant Auth · Challenge-Response Tunnel · ECDH + AES-256-GCM
                </Badge>
                <h1 className="text-2xl font-semibold tracking-tight">
                  {saasUser ? `Welcome, ${saasUser.full_name}` : "Sign in to NexPlan"}
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {saasUser
                    ? `Organization: ${saasUser.org_name} (${saasUser.role.toUpperCase()} role). Select an online ERP Streamer below to begin.`
                    : "Cloud-hosted web shell storing zero client DB rows. Sign in to connect to your organization's on-premise ERP Streamer."}
                </p>
              </div>

              {!saasUser && (
                <LiquidSegments
                  value={authTab}
                  onValueChange={(v) => {
                    setAuthTab(v as any);
                    setAuthError(null);
                  }}
                  options={[
                    { value: "saas", label: "SaaS Cloud Login" },
                    { value: "direct", label: "Direct LAN Streamer" },
                    { value: "manual_relay", label: "Manual Relay Key" },
                  ]}
                />
              )}

              {/* Mode 1: Signed-in Org Gateway Picker */}
              {saasUser ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <UserCheckIcon className="size-4 text-primary" />
                      <span>
                        <strong>{saasUser.email}</strong> · Role:{" "}
                        <Badge variant="secondary" className="text-[10px] uppercase">
                          {saasUser.role}
                        </Badge>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {saasUser.role === "admin" && (
                        <>
                          <Button size="xs" variant="outline" onClick={() => setInviteOpen(true)}>
                            <UserPlusIcon className="size-3" /> Invite
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setBindDialogOpen(true)}>
                            <PlusIcon className="size-3" /> Add Streamer
                          </Button>
                        </>
                      )}
                      <Button size="xs" variant="ghost" onClick={handleFullSignOut}>
                        <LogOutIcon className="size-3" /> Sign out
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {orgGateways.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                        No on-premise ERP Streamers bound to this organization yet. Click <strong>Add Streamer</strong> above.
                      </div>
                    ) : (
                      orgGateways.map((gw) => (
                        <div
                          key={gw.gateway_uid}
                          className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sm">{gw.name}</span>
                              <Badge variant={gw.online ? "default" : "secondary"} className="text-[10px]">
                                {gw.online ? "Tunnel Online" : "Offline"}
                              </Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                              {gw.erp_type} · {gw.gateway_uid}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            disabled={connecting}
                            onClick={() => handleConnectWithGrant(gw.gateway_uid)}
                            className="gap-1.5"
                          >
                            <PlugZapIcon className="size-3.5" />
                            {connecting ? "Handshaking..." : "Connect E2EE"}
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : authTab === "saas" ? (
                <form onSubmit={handleSaasAuth} className="flex flex-col gap-3.5">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-muted-foreground">Cloud Relay / Control Plane URL</label>
                    <Input value={relayBaseUrl} onChange={(e) => setRelayBaseUrl(e.target.value)} />
                  </div>

                  {saasMode === "register" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">Organization Name</label>
                        <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Acme Manufacturing" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">Your Name</label>
                        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex" />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-medium text-muted-foreground">Work Email</label>
                      <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-medium text-muted-foreground">Password</label>
                      <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    </div>
                  </div>

                  {/* Quick RBAC Demo Presets */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>Demo RBAC accounts:</span>
                    <button
                      type="button"
                      className="rounded border px-2 py-0.5 hover:bg-muted font-medium text-foreground"
                      onClick={() => { setEmail("admin@inexo.local"); setPassword("inexo123"); setSaasMode("login"); }}
                    >
                      Admin (Approver)
                    </button>
                    <button
                      type="button"
                      className="rounded border px-2 py-0.5 hover:bg-muted font-medium text-foreground"
                      onClick={() => { setEmail("planner@inexo.local"); setPassword("planner123"); setSaasMode("login"); }}
                    >
                      Planner (No PO Write)
                    </button>
                    <button
                      type="button"
                      className="rounded border px-2 py-0.5 hover:bg-muted font-medium text-foreground"
                      onClick={() => { setEmail("viewer@inexo.local"); setPassword("viewer123"); setSaasMode("login"); }}
                    >
                      Viewer (Read-Only)
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      className="text-xs font-medium text-primary hover:underline"
                      onClick={() => setSaasMode((m) => (m === "login" ? "register" : "login"))}
                    >
                      {saasMode === "login" ? "New company? Create SaaS Org →" : "← Back to Sign In"}
                    </button>
                    <Button type="submit" disabled={connecting} className="gap-2 px-5">
                      <CloudIcon className="size-4" />
                      {connecting ? "Signing in..." : saasMode === "login" ? "Sign In" : "Create Organization"}
                    </Button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleManualConnect} className="flex flex-col gap-3.5">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      {authTab === "direct" ? "Direct Streamer URL" : "Cloud Relay URL"}
                    </label>
                    <Input
                      value={authTab === "direct" ? directUrl : relayBaseUrl}
                      onChange={(e) =>
                        authTab === "direct" ? setDirectUrl(e.target.value) : setRelayBaseUrl(e.target.value)
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-muted-foreground">Gateway Pairing Key</label>
                    <Input
                      type="password"
                      value={pairingKey}
                      onChange={(e) => setPairingKey(e.target.value)}
                      placeholder="nxp_live_..."
                    />
                  </div>
                  {authTab === "manual_relay" && (
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-medium text-muted-foreground">Gateway UID</label>
                      <Input
                        value={manualGatewayUid}
                        onChange={(e) => setManualGatewayUid(e.target.value)}
                        placeholder="50306eef-..."
                      />
                    </div>
                  )}
                  <Button type="submit" disabled={connecting} className="w-full h-10 gap-2">
                    <PlugZapIcon className="size-4" />
                    {connecting ? "Handshaking..." : "Establish E2EE Stream"}
                  </Button>
                </form>
              )}

              {authError && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {authError}
                </div>
              )}
            </div>
          </Card>

          {/* Right Security Card */}
          <Card className="lg:col-span-5 bg-card p-6 shadow-sm">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheckIcon className="size-4.5 text-emerald-600" />
                Production SaaS Security Architecture
              </div>
              <div className="flex flex-col gap-2.5 text-xs text-muted-foreground leading-relaxed">
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="font-semibold text-foreground mb-1">1. Cloud SaaS Grants + On-Prem RBAC</div>
                  Users log in normally without pairing keys. A signed grant authorizes their exact role (<code>viewer</code>, <code>planner</code>, <code>approver</code>) inside the client&apos;s ERP.
                </div>
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="font-semibold text-foreground mb-1">2. HMAC Challenge-Response Tunnel</div>
                  On-prem Streamers dial out cleanly behind firewalls and prove identity via ephemeral nonce HMAC-SHA256.
                </div>
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="font-semibold text-foreground mb-1">3. End-to-End ECDH + AES-256-GCM + SSE</div>
                  Forecast trajectories &amp; real-time solver SSE progress frames stay AES-256-GCM encrypted all the way to your browser.
                </div>
              </div>
              <Separator />
              <div>
                <div className="text-xs font-semibold mb-2">Pluggable ERP Streamer Targets</div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="default" className="text-[11px]">Odoo 20 (inexo_streamer)</Badge>
                  <Badge variant="outline" className="text-[11px]">Docker Agent (Tally / Zoho / SQL)</Badge>
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Modals for Admin Bind Gateway / Invite */}
        <Dialog open={bindDialogOpen} onOpenChange={setBindDialogOpen}>
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>Register On-Premise Streamer</DialogTitle>
              <DialogDescription>Copy Gateway ID and Pairing Key from Odoo → Planner → Streamer Gateway.</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-3 py-2 text-xs">
                <Input placeholder="Gateway Name" value={bindName} onChange={(e) => setBindName(e.target.value)} />
                <Input placeholder="ERP Type (e.g. Odoo 20.0, Tally)" value={bindErpType} onChange={(e) => setBindErpType(e.target.value)} />
                <Input placeholder="Gateway UID" value={bindUid} onChange={(e) => setBindUid(e.target.value)} />
                <Input type="password" placeholder="Pairing Key (hashed with SHA-256)" value={bindKey} onChange={(e) => setBindKey(e.target.value)} />
              </div>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button variant="outline">Cancel</Button>} />
              <Button onClick={handleBindGateway}>Register Gateway</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>

        <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>Invite Organization Member</DialogTitle>
              <DialogDescription>Assign RBAC role enforced directly inside your client&apos;s on-premise Streamer.</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-3 py-2 text-xs">
                <Input placeholder="Email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} />
                <Input placeholder="Full Name" value={invName} onChange={(e) => setInvName(e.target.value)} />
                <select className="h-9 rounded-lg border bg-background px-2" value={invRole} onChange={(e) => setInvRole(e.target.value as any)}>
                  <option value="viewer">Viewer (Read Dashboards Only)</option>
                  <option value="planner">Planner (Run Forecasts, No PO Approval)</option>
                  <option value="approver">Approver (Can Push POs to ERP)</option>
                </select>
                <Input type="password" placeholder="Temporary Password" value={invPassword} onChange={(e) => setInvPassword(e.target.value)} />
              </div>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button variant="outline">Cancel</Button>} />
              <Button onClick={handleInviteUser}>Create Account</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>

        {toast && (
          <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs font-medium shadow-lg">
            <span>{toast.msg}</span>
          </div>
        )}
      </div>
    );
  }

  // ── 2. Connected Standalone E2EE SaaS Workspace ──
  return (
    <div className="min-h-screen w-full bg-background text-foreground">
      <div className="sticky top-0 z-30 border-b bg-card/85 backdrop-blur-md">
        <div className="flex h-12 w-full items-center justify-between gap-3 px-3 md:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-2 text-sm">
              <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
                <LayersIcon className="size-3.5" />
              </div>
              <span className="hidden font-semibold tracking-tight sm:inline">NexPlan</span>
              <ChevronRightIcon className="hidden size-3.5 text-muted-foreground/60 sm:inline" />
              {modules.length > 1 ? (
                <LiquidSegments
                  size="sm"
                  value={activeModuleCode}
                  onValueChange={(code) => {
                    setActiveModuleCode(code);
                    const first = scenarios.find((s) => s.module_code === code);
                    setActiveScenarioId(first?.id ?? null);
                  }}
                  options={modules.map((m) => ({
                    value: m.code,
                    label: m.name,
                    icon: getModuleIcon(m.icon),
                  }))}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  {activeModule ? getModuleIcon(activeModule.icon) : null}
                  {activeModule?.name || "Inventory & Demand"}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSecurityDialogOpen(true)}
              className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition-colors"
            >
              <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
              E2EE · {session.actorRole.toUpperCase()}
              <span className="font-mono text-[10px] opacity-75">({packetLogs.length} pkts)</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden lg:block w-52">
              <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs bg-muted/50"
                placeholder="Search SKUs, vendors..."
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
              />
            </div>

            {companies.length > 1 && (
              <div className="hidden sm:flex items-center gap-1.5 rounded-lg border bg-background px-2 h-8 text-xs">
                <Building2Icon className="size-3.5 text-muted-foreground" />
                <select
                  className="bg-transparent text-xs font-medium outline-none"
                  value={company.id}
                  onChange={(e) =>
                    clientRef.current && loadBootstrap(clientRef.current, Number(e.target.value))
                  }
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <Button size="icon-sm" variant="outline" onClick={() => setSecurityDialogOpen(true)} title="E2EE Security Inspector">
              <ShieldCheckIcon className="size-3.5 text-emerald-600" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => clientRef.current && loadBootstrap(clientRef.current, company.id)}
              disabled={loading}
            >
              <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Stream Sync</span>
            </Button>
            <Button size="sm" variant="outline" className="h-8" onClick={() => setNewDialogOpen(true)}>
              <PlusIcon className="size-3.5" />
              <span className="hidden sm:inline">New Scenario</span>
            </Button>
            <Button size="icon-sm" variant="outline" onClick={() => setDarkMode((v) => !v)}>
              {darkMode ? <SunIcon className="size-3.5" /> : <MoonIcon className="size-3.5" />}
            </Button>
            <Button size="icon-sm" variant="ghost" title="Switch Gateway / Disconnect" onClick={handleDisconnectStream}>
              <UnplugIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        </div>
      </div>

      <div className="w-full px-3 py-4 md:px-4 md:py-5">
        {loading && !activeScenario ? (
          <Card className="p-10 text-center text-sm text-muted-foreground">
            Decrypting planner stream from {session.gatewayName}...
          </Card>
        ) : !activeModule || !activeScenario ? (
          <Card className="p-10 text-center text-sm text-muted-foreground">
            No active planner modules reported by this Streamer.
          </Card>
        ) : (
          <InventoryPlannerView
            module={activeModule}
            scenario={activeScenario}
            scenarios={moduleScenarios}
            company={company}
            activeJob={activeJob}
            isRunning={isRunning}
            globalSearch={globalSearch}
            onSelectScenario={setActiveScenarioId}
            onOpenNewScenario={() => setNewDialogOpen(true)}
            onCreateAndRunPreset={handleCreateAndRunPreset}
            onDeleteScenario={handleDeleteScenario}
            onRunSolve={handleRunSolve}
            onApplyRecommendation={handleApplyRecommendation}
            onDismissRecommendation={handleDismissRecommendation}
            onOpenRecord={handleOpenRecord}
          />
        )}
      </div>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs font-medium shadow-lg">
          <CheckCircle2Icon className={`size-4 ${toast.tone === "danger" ? "text-destructive" : "text-emerald-500"}`} />
          <span>{toast.msg}</span>
        </div>
      )}

      <Dialog open={newDialogOpen} onOpenChange={setNewDialogOpen}>
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create What-If Scenario</DialogTitle>
            <DialogDescription>Saved directly inside your on-premise ERP via the E2EE tunnel.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-2 py-2">
              <label className="text-xs font-medium text-muted-foreground">Scenario Name</label>
              <Input
                placeholder="e.g. Festival Surge (+40%)"
                value={newScenarioName}
                onChange={(e) => setNewScenarioName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateScenario();
                }}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button onClick={handleCreateScenario}>Create Scenario</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog open={securityDialogOpen} onOpenChange={setSecurityDialogOpen}>
        <DialogPopup className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheckIcon className="size-5 text-emerald-600" />
              E2EE Tunnel, RBAC &amp; Packet Inspector
            </DialogTitle>
            <DialogDescription>
              Zero-Knowledge Cloud Relay topology — cryptographic keys exist only between Browser &amp; Client Premise.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 py-2 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                    <ServerIcon className="size-3.5" /> Streamer
                  </div>
                  <div className="font-semibold text-foreground">{session.gatewayName}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{session.erpType}</div>
                </div>
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                    <UserCheckIcon className="size-3.5" /> Authenticated Actor
                  </div>
                  <div className="font-semibold text-foreground truncate">{session.actorEmail}</div>
                  <div className="text-[11px] text-primary font-semibold uppercase">Role: {session.actorRole}</div>
                </div>
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                    <KeyRoundIcon className="size-3.5" /> ECDH Fingerprint
                  </div>
                  <div className="font-mono font-semibold text-foreground truncate">{session.fingerprintSha256}</div>
                  <div className="text-[10px] text-emerald-600 dark:text-emerald-400">AES-256-GCM + SHA-256</div>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <ActivityIcon className="size-3.5 text-primary" /> Live Encrypted Frames (RPC &amp; SSE Push)
                  </span>
                </div>
                <div className="max-h-60 overflow-y-auto rounded-lg border">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b bg-muted/50 text-muted-foreground">
                      <tr>
                        <th className="p-2">Time</th>
                        <th className="p-2">Type</th>
                        <th className="p-2">Action</th>
                        <th className="p-2">Ciphertext</th>
                        <th className="p-2">Payload SHA-256</th>
                        <th className="p-2">MAC</th>
                      </tr>
                    </thead>
                    <tbody>
                      {packetLogs.map((log) => (
                        <tr key={log.id} className="border-b last:border-b-0">
                          <td className="p-2 tabular-nums text-muted-foreground">{log.ts}</td>
                          <td className="p-2 font-mono text-[10px]">{log.direction}</td>
                          <td className="p-2 font-medium">{log.action}</td>
                          <td className="p-2 font-mono text-muted-foreground">{log.ciphertextBytes} B</td>
                          <td className="p-2 font-mono text-muted-foreground">{log.payloadSha256.slice(0, 14)}…</td>
                          <td className="p-2">
                            <Badge variant="default" className="text-[10px]">SHA-256 OK</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={handleDisconnectStream} className="gap-1.5">
              <DatabaseIcon className="size-3.5" />
              Switch Gateway
            </Button>
            <DialogClose render={<Button>Close</Button>} />
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
