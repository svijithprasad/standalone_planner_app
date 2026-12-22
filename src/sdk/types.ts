import type React from "react";

export interface PlannerCompany {
  id: number;
  name: string;
  currency_symbol: string;
  currency_name?: string;
}

export interface PlannerModuleDescriptor {
  code: string;
  name: string;
  tagline: string;
  icon: string;
  model: string;
  sequence: number;
  engines: string[];
  default_assumptions: Record<string, unknown>;
}

export interface PlannerRecommendation {
  id: number;
  scenario_id: number;
  module_code: string;
  rec_type: string;
  title: string;
  description: string;
  sku: string;
  quantity: number;
  estimated_cost: number;
  estimated_revenue: number;
  projected_roi_pct: number;
  urgency: "critical" | "high" | "medium" | "low";
  priority: number;
  payload: Record<string, unknown>;
  state: "pending" | "approved" | "dismissed";
  created_record_model: string;
  created_record_id: number;
  created_record_name: string;
}

export interface PlannerScenario {
  id: number;
  name: string;
  company_id: number;
  company_name: string;
  currency_symbol: string;
  module_code: string;
  horizon_days: number;
  lookback_days: number;
  budget_limit: number;
  target_roi_pct: number;
  service_level_pct: number;
  assumptions: Record<string, unknown>;
  state: "draft" | "running" | "ready" | "error";
  kpis: Record<string, unknown>;
  diagnostics: string[];
  last_run_at: string | null;
  solve_ms: number;
  results?: Record<string, unknown>;
  recommendations?: PlannerRecommendation[];
}

export interface PlannerJobStep {
  key: string;
  label: string;
  status: "pending" | "active" | "done";
  detail?: string;
}

export interface PlannerJob {
  id: number;
  scenario_id: number;
  state: "queued" | "running" | "done" | "failed";
  progress: number;
  step_label: string;
  steps: PlannerJobStep[];
  error_message: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface OdooHostContext {
  rpc: <T = any>(route: string, params?: Record<string, unknown>) => Promise<T>;
  companyId: number | null;
  openRecord: (resModel: string, resId: number) => void;
  notify: (message: string, type?: "info" | "success" | "warning" | "danger", title?: string) => void;
}

export interface RunSolveOverrides {
  scenario_id?: number;
  horizon_days: number;
  lookback_days: number;
  budget_limit: number;
  target_roi_pct: number;
  service_level_pct: number;
  assumptions: Record<string, unknown>;
}

export interface PlannerPluginProps {
  module: PlannerModuleDescriptor;
  scenario: PlannerScenario;
  scenarios: PlannerScenario[];
  company: PlannerCompany;
  activeJob: PlannerJob | null;
  isRunning: boolean;
  globalSearch: string;
  onSelectScenario: (scenarioId: number) => void;
  onOpenNewScenario: () => void;
  onCreateAndRunPreset: (
    name: string,
    overrides: Partial<RunSolveOverrides>,
  ) => Promise<void>;
  onDeleteScenario: (scenarioId: number) => Promise<void>;
  onRunSolve: (overrides: RunSolveOverrides) => Promise<void>;
  onApplyRecommendation: (recId: number) => Promise<void>;
  onDismissRecommendation: (recId: number) => Promise<void>;
  onOpenRecord: (resModel: string, resId: number) => void;
}

export interface PlannerUIPlugin {
  code: string;
  label?: string;
  render: (props: PlannerPluginProps) => React.ReactNode;
}
