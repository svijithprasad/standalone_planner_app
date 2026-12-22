import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  BoxIcon,
  CalculatorIcon,
  CalendarClockIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Layers3Icon,
  LineChartIcon,
  PlayIcon,
  PlusIcon,
  ScaleIcon,
  ShieldCheckIcon,
  ShoppingCartIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  TrendingUpIcon,
  XIcon,
} from "lucide-react";
import type { PlannerPluginProps } from "@/sdk/types";

interface ChartPoint {
  date: string;
  demand: number;
  demand_lower: number;
  demand_upper: number;
  stock_without_plan: number;
  stock_with_plan: number;
}

interface SkuRow {
  product_id: number;
  name: string;
  sku: string;
  category: string;
  uom: string;
  vendor_name: string;
  on_hand: number;
  incoming_qty: number;
  avg_daily_demand: number;
  predicted_demand: number;
  safety_stock: number;
  reorder_point: number;
  days_of_cover: number;
  stockout_date: string | null;
  lead_time_days: number;
  unit_cost: number;
  unit_price: number;
  recommended_qty: number;
  needed_qty: number;
  shortfall_qty: number;
  investment_cost: number;
  expected_profit: number;
  roi_pct: number;
  status: string;
  forecast_method: string;
  history_source: string;
  confidence_note: string;
  sparkline_history: number[];
  sparkline_forecast: number[];
}

function formatCompactMoney(sym: string, val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${sym}${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${sym}${(val / 100_000).toFixed(2)}L`;
  return `${sym}${Math.round(val).toLocaleString()}`;
}

export function InventoryPlannerView({
  scenario,
  scenarios,
  company,
  activeJob,
  isRunning,
  globalSearch,
  onSelectScenario,
  onOpenNewScenario,
  onCreateAndRunPreset,
  onDeleteScenario,
  onRunSolve,
  onApplyRecommendation,
  onDismissRecommendation,
  onOpenRecord,
}: PlannerPluginProps) {
  const UI = (window as any).__InexoPlannerUIKit;
  const {
    MetricCard,
    SplitCard,
    SparklineTable,
    LiquidSlider,
    LiquidSegments,
    LiquidSwitch,
    LiquidProgress,
    StatusPill,
    MiniSparkline,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Badge,
    Button,
    Separator,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab,
    Input,
  } = UI;

  // Editable What-If controls synced to selected scenario
  const [horizonDays, setHorizonDays] = useState<number>(scenario.horizon_days || 30);
  const [budgetLimit, setBudgetLimit] = useState<number>(scenario.budget_limit || 50000);
  const [targetRoi, setTargetRoi] = useState<number>(scenario.target_roi_pct || 20);
  const [serviceLevel, setServiceLevel] = useState<number>(scenario.service_level_pct || 95);
  const [demandMult, setDemandMult] = useState<number>(
    Number(scenario.assumptions?.demand_multiplier ?? 1.0),
  );
  const [forecastMethod, setForecastMethod] = useState<string>(
    String(scenario.assumptions?.forecast_method ?? "auto"),
  );
  const [simulateEmpty, setSimulateEmpty] = useState<boolean>(
    Boolean(scenario.assumptions?.simulate_if_no_history ?? true),
  );
  const [whatIfOpen, setWhatIfOpen] = useState<boolean>(scenario.state !== "ready");
  const [localSearch, setLocalSearch] = useState("");
  const [activeBottomTab, setActiveBottomTab] = useState<string>("recommendations");
  const [applyingId, setApplyingId] = useState<number | null>(null);

  useEffect(() => {
    setHorizonDays(scenario.horizon_days || 30);
    setBudgetLimit(scenario.budget_limit ?? 50000);
    setTargetRoi(scenario.target_roi_pct ?? 20);
    setServiceLevel(scenario.service_level_pct ?? 95);
    setDemandMult(Number(scenario.assumptions?.demand_multiplier ?? 1.0));
    setForecastMethod(String(scenario.assumptions?.forecast_method ?? "auto"));
    setSimulateEmpty(Boolean(scenario.assumptions?.simulate_if_no_history ?? true));
    if (scenario.state !== "ready") {
      setWhatIfOpen(true);
    }
  }, [scenario.id, scenario.state]);

  const kpis = (scenario.kpis || {}) as Record<string, any>;
  const results = (scenario.results || {}) as {
    chart_series?: ChartPoint[];
    sku_rows?: SkuRow[];
  };
  const chartSeries = results.chart_series || [];
  const skuRows = results.sku_rows || [];
  const recommendations = scenario.recommendations || [];
  const diagnostics = scenario.diagnostics || [];
  const hasSolved = scenario.state === "ready" && chartSeries.length > 0;
  const sym = company.currency_symbol || "$";
  const effectiveSearch = (localSearch || globalSearch).trim().toLowerCase();

  // Compute aggregate headline metrics for the 4 KPI cards
  const totalInvestment = Number(kpis.total_investment || 0);
  const totalProfit = Math.max(0, Number(kpis.total_expected_profit || 0));
  const projectedOrderValue = totalInvestment + totalProfit;
  const totalPredictedDemand = Number(kpis.total_predicted_demand || 0);
  const achievedRoi = Number(kpis.achieved_roi_pct || 0);
  const stockoutRiskCount = Number(kpis.stockout_risk_count || 0);
  const totalSkus = Number(kpis.total_skus || skuRows.length || 0);
  const avgDaysCover = useMemo(() => {
    if (!skuRows.length) return 0;
    const finite = skuRows.map((r) => Math.min(r.days_of_cover || 0, horizonDays * 2));
    return Math.round(finite.reduce((a, b) => a + b, 0) / finite.length);
  }, [skuRows, horizonDays]);

  // Extract sparkline vectors from daily chart series
  const demandSpark = useMemo(() => {
    if (!chartSeries.length) return [12, 14, 13, 15, 16, 18, 17, 20];
    const step = Math.max(1, Math.floor(chartSeries.length / 10));
    return chartSeries.filter((_, i) => i % step === 0).map((p) => p.demand || 0);
  }, [chartSeries]);

  const stockPlanSpark = useMemo(() => {
    if (!chartSeries.length) return [40, 44, 42, 47, 50, 52, 55, 58];
    const step = Math.max(1, Math.floor(chartSeries.length / 10));
    return chartSeries.filter((_, i) => i % step === 0).map((p) => p.stock_with_plan || 0);
  }, [chartSeries]);

  // Build devl.dev MetricCard ranges from solver daily projection
  const metricRanges = useMemo(() => {
    if (!chartSeries.length) return [];
    const buildPoints = (slice: ChartPoint[]) =>
      slice.map((pt) => ({
        label: pt.date.slice(5),
        values: [
          Math.round(pt.stock_with_plan),
          Math.round(pt.stock_without_plan),
          Math.round(pt.demand),
        ],
      }));

    return [
      {
        id: "horizon",
        label: `${chartSeries.length}D Full`,
        caption: `Forecast horizon · ${horizonDays} days`,
        points: buildPoints(chartSeries),
      },
      {
        id: "14d",
        label: "14D Near",
        caption: "Immediate 2-week stockout & replenishment window",
        points: buildPoints(chartSeries.slice(0, 14)),
      },
      {
        id: "7d",
        label: "7D Urgent",
        caption: "Next 7 days operational view",
        points: buildPoints(chartSeries.slice(0, 7)),
      },
    ];
  }, [chartSeries, horizonDays]);

  // Build devl.dev SplitCard periods for Projection Summary (matching Image 3 right card)
  const splitPeriods = useMemo(() => {
    const remainingBudget = Math.max(0, Number(budgetLimit || 0) - totalInvestment);

    const topItemParts = skuRows
      .filter((r) => r.investment_cost > 0)
      .sort((a, b) => b.investment_cost - a.investment_cost)
      .slice(0, 4)
      .map((r) => ({
        id: String(r.product_id),
        label: r.name.length > 22 ? `${r.name.slice(0, 22)}…` : r.name,
        value: Math.round(r.investment_cost),
      }));

    return [
      {
        id: "summary",
        label: "Capital & ROI",
        previousTotal: Math.max(1, Math.round(totalInvestment)),
        parts: [
          { id: "invested", label: "PO Investment", value: Math.round(totalInvestment) },
          { id: "profit", label: "Gross Profit", value: Math.round(totalProfit) },
          { id: "reserve", label: "Budget Reserve", value: Math.round(remainingBudget) },
        ],
      },
      {
        id: "skus",
        label: "Top SKUs",
        previousTotal: Math.round(budgetLimit),
        parts:
          topItemParts.length > 0
            ? topItemParts
            : [{ id: "none", label: "No replenishment spend", value: 0 }],
      },
    ];
  }, [totalInvestment, totalProfit, budgetLimit, skuRows]);

  // Build devl.dev SparklineTable rows
  const sparklineRows = useMemo(() => {
    return skuRows.map((row) => {
      const series = [...(row.sparkline_history || []), ...(row.sparkline_forecast || [])];
      const prevSum = (row.sparkline_history || []).reduce((a, b) => a + b, 0);
      const status =
        row.stockout_date !== null && row.days_of_cover <= row.lead_time_days
          ? "failing"
          : row.stockout_date !== null || row.status === "budget_constrained"
            ? "slow"
            : "healthy";

      return {
        id: String(row.product_id),
        name: row.name,
        tag: row.sku,
        series: series.length >= 2 ? series : [row.avg_daily_demand, row.avg_daily_demand],
        previous: Math.max(
          0.1,
          Number((prevSum / Math.max((row.sparkline_history || []).length, 1)).toFixed(2)),
        ),
        status,
      };
    });
  }, [skuRows]);

  const filteredSkus = useMemo(() => {
    if (!effectiveSearch) return skuRows;
    return skuRows.filter(
      (r) =>
        r.name.toLowerCase().includes(effectiveSearch) ||
        r.sku.toLowerCase().includes(effectiveSearch) ||
        r.vendor_name.toLowerCase().includes(effectiveSearch),
    );
  }, [skuRows, effectiveSearch]);

  const filteredRecs = useMemo(() => {
    if (!effectiveSearch) return recommendations;
    return recommendations.filter(
      (r) =>
        r.title.toLowerCase().includes(effectiveSearch) ||
        r.sku.toLowerCase().includes(effectiveSearch) ||
        r.description.toLowerCase().includes(effectiveSearch),
    );
  }, [recommendations, effectiveSearch]);

  const triggerSolve = (customHorizon?: number) => {
    const h = customHorizon ?? horizonDays;
    onRunSolve({
      horizon_days: h,
      lookback_days: scenario.lookback_days || 90,
      budget_limit: budgetLimit,
      target_roi_pct: targetRoi,
      service_level_pct: serviceLevel,
      assumptions: {
        ...(scenario.assumptions || {}),
        demand_multiplier: demandMult,
        forecast_method: forecastMethod,
        simulate_if_no_history: simulateEmpty,
      },
    });
  };

  // Preset What-If cards to fill up the 4-column Forecast Scenarios strip when <4 saved scenarios exist
  const presetTemplates = useMemo(() => {
    const existingNames = new Set(scenarios.map((s) => s.name.toLowerCase()));
    const candidates = [
      {
        key: "high",
        name: "High demand (+30%)",
        badge: "Optimistic",
        badgeClass: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
        color: "#3b82f6",
        mult: 1.3,
        budgetFactor: 1.25,
        roi: targetRoi,
        estVal: projectedOrderValue * 1.3,
        estUnits: Math.round(totalPredictedDemand * 1.3),
        deltaText: "+30.0% demand",
      },
      {
        key: "conservative",
        name: "Conservative (-20%)",
        badge: "Conservative",
        badgeClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
        color: "#f59e0b",
        mult: 0.8,
        budgetFactor: 0.75,
        roi: Math.max(10, targetRoi),
        estVal: projectedOrderValue * 0.8,
        estUnits: Math.round(totalPredictedDemand * 0.8),
        deltaText: "-20.0% demand",
      },
      {
        key: "strict_roi",
        name: "High ROI (35% target)",
        badge: "Margin focus",
        badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
        color: "#10b981",
        mult: 1.0,
        budgetFactor: 1.0,
        roi: 35,
        estVal: projectedOrderValue * 1.08,
        estUnits: Math.round(totalPredictedDemand * 0.92),
        deltaText: "35% ROI hurdle",
      },
    ];
    return candidates.filter((c) => !existingNames.has(c.name.toLowerCase()));
  }, [scenarios, targetRoi, projectedOrderValue, totalPredictedDemand]);

  const dateWindowLabel = useMemo(() => {
    if (!chartSeries.length) return `Next ${horizonDays} days`;
    const first = chartSeries[0]?.date;
    const last = chartSeries[chartSeries.length - 1]?.date;
    return first && last ? `${first} – ${last}` : `Next ${horizonDays} days`;
  }, [chartSeries, horizonDays]);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Hero Title & Controls Bar (Direct on canvas — matching Image 3) */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Planner &amp; prediction
            </h1>
            <StatusPill
              size="sm"
              done={!isRunning}
              doneLabel={hasSolved ? "Model up to date" : "Ready to solve"}
              phases={
                activeJob?.steps?.length
                  ? activeJob.steps.map((s) => s.label)
                  : ["Extracting Odoo stock", "Forecasting signals", "Solving HiGHS MILP"]
              }
            />
          </div>
          <p className="text-sm text-muted-foreground">
            Review demand signals, optimize working-capital ROI, and model projected performance.
          </p>
        </div>

        {/* Right Controls Cluster */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Date / Active Scenario Selector */}
          <div className="inline-flex h-9 items-center gap-2 rounded-lg border bg-card px-3 text-xs font-medium shadow-xs/5">
            <CalendarIcon className="size-3.5 text-muted-foreground" />
            <span className="tabular-nums">{dateWindowLabel}</span>
          </div>

          {/* Horizon Selector Pill (matching "Last 30 days" in Image 3) */}
          <div className="inline-flex h-9 items-center rounded-lg border bg-card px-2 text-xs font-medium shadow-xs/5">
            <select
              aria-label="Planning Horizon"
              className="bg-transparent px-1.5 py-1 text-xs font-medium text-foreground outline-none"
              value={horizonDays}
              onChange={(e) => {
                const nextH = Number(e.target.value);
                setHorizonDays(nextH);
                if (hasSolved) {
                  triggerSolve(nextH);
                }
              }}
            >
              <option value={7}>Next 7 days</option>
              <option value={14}>Next 14 days</option>
              <option value={30}>Next 30 days</option>
              <option value={60}>Next 60 days</option>
              <option value={90}>Next 90 days</option>
            </select>
          </div>

          {/* What-If Drawer Toggle */}
          <Button
            variant={whatIfOpen ? "secondary" : "outline"}
            className="h-9 gap-1.5 text-xs font-medium"
            onClick={() => setWhatIfOpen((v) => !v)}
          >
            <SlidersHorizontalIcon className="size-3.5" />
            What-If Controls
          </Button>

          {/* Primary Run Forecast CTA */}
          <Button
            className="h-9 gap-2 px-4 text-xs font-semibold shadow-xs"
            onClick={() => triggerSolve()}
            disabled={isRunning}
          >
            <PlayIcon className="size-3.5 fill-current" />
            {isRunning ? "Solving..." : "Run forecast"}
          </Button>
        </div>
      </div>

      {/* Live Async Solver Progress Strip */}
      {isRunning && activeJob && (
        <div className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 shadow-xs/5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 text-xs">
            <SparklesIcon className="size-4 text-primary animate-pulse" />
            <span className="font-medium text-foreground">{activeJob.step_label || "Running optimization..."}</span>
          </div>
          <div className="w-full sm:w-64">
            <LiquidProgress value={activeJob.progress} size="sm" showValue />
          </div>
        </div>
      )}

      {/* 2. Collapsible What-If Parameters & MILP Studio (devl.dev LiquidSlider / LiquidSegments / LiquidSwitch) */}
      {whatIfOpen && (
        <Card className="border bg-card shadow-xs/5">
          <div className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  What-If Constraints &amp; Statistical Model Studio
                </h2>
                <p className="text-xs text-muted-foreground">
                  Adjust capital budget, hurdle ROI, service level, and forecasting algorithm — then click Run forecast.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setWhatIfOpen(false)}>
                  Collapse
                </Button>
                <Button size="sm" onClick={() => triggerSolve()} disabled={isRunning}>
                  <PlayIcon className="size-3.5 fill-current" />
                  Apply &amp; Run
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-5">
              <LiquidSlider
                label="Working Capital"
                min={1000}
                max={200000}
                step={1000}
                value={budgetLimit}
                onValueChange={setBudgetLimit}
                formatValue={(v: number) => formatCompactMoney(sym, v)}
              />
              <LiquidSlider
                label="Target ROI"
                min={0}
                max={100}
                step={1}
                tone="success"
                value={targetRoi}
                onValueChange={setTargetRoi}
                formatValue={(v: number) => `${v}%`}
              />
              <LiquidSlider
                label="Horizon"
                min={7}
                max={180}
                step={1}
                tone="info"
                value={horizonDays}
                onValueChange={setHorizonDays}
                formatValue={(v: number) => `${v}d`}
              />
              <LiquidSlider
                label="Demand Surge"
                min={0.5}
                max={3.0}
                step={0.1}
                value={demandMult}
                onValueChange={setDemandMult}
                formatValue={(v: number) => `${v.toFixed(1)}x`}
              />
              <LiquidSlider
                label="Service Level"
                min={80}
                max={99}
                step={1}
                value={serviceLevel}
                onValueChange={setServiceLevel}
                formatValue={(v: number) => `${v}%`}
              />
            </div>

            <Separator />

            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-medium text-muted-foreground">Forecasting Model:</span>
                <LiquidSegments
                  size="sm"
                  value={forecastMethod}
                  onValueChange={setForecastMethod}
                  options={[
                    { value: "auto", label: "Auto (Best Fit)" },
                    { value: "seasonal", label: "Holt-Winters Seasonal" },
                    { value: "trend", label: "Damped Trend" },
                    { value: "intermittent", label: "Croston Intermittent" },
                  ]}
                />
              </div>

              <LiquidSwitch
                checked={simulateEmpty}
                onCheckedChange={setSimulateEmpty}
                size="sm"
                label="Simulate zero-history SKUs"
                description="Synthesize baseline velocity when DB lacks historical stock moves"
              />
            </div>
          </div>
        </Card>
      )}

      {/* Initial Empty State Before First Run */}
      {!hasSolved ? (
        <Card className="border-dashed bg-card p-12 text-center">
          <div className="mx-auto flex max-w-md flex-col items-center gap-3">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <TrendingUpIcon className="size-6" />
            </div>
            <h3 className="text-base font-semibold">Ready to Predict &amp; Optimize</h3>
            <p className="text-sm text-muted-foreground">
              Click <strong>Run forecast</strong> to extract live Odoo inventory, fit{" "}
              <code>statsmodels</code> time-series projections, and solve optimal PO quantities via HiGHS MILP.
            </p>
            <Button onClick={() => triggerSolve()} disabled={isRunning} className="mt-2 gap-2">
              <PlayIcon className="size-4 fill-current" />
              Run First Forecast Now
            </Button>
          </div>
        </Card>
      ) : (
        <>
          {/* 3. Top 4 KPI Cards Row (Exact Image 3 styling: Icon + Label + Bold Value + Mini Area Sparkline) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* KPI 1: Forecast Value / Capital */}
            <Card className="bg-card shadow-xs/5">
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <LineChartIcon className="size-4" />
                    </div>
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      Forecast revenue
                    </span>
                  </div>
                  <div className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                    {formatCompactMoney(sym, projectedOrderValue)}
                  </div>
                  <div className="flex items-center gap-1 text-[11px]">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                      <ArrowUpRightIcon className="size-3" />+{achievedRoi.toFixed(1)}%
                    </span>
                    <span className="text-muted-foreground truncate">
                      ({formatCompactMoney(sym, totalProfit)} profit)
                    </span>
                  </div>
                </div>
                <MiniSparkline color="#4f46e5" values={stockPlanSpark} className="shrink-0 self-center" />
              </div>
            </Card>

            {/* KPI 2: Predicted Demand */}
            <Card className="bg-card shadow-xs/5">
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      <ShoppingCartIcon className="size-4" />
                    </div>
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      Predicted demand
                    </span>
                  </div>
                  <div className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                    {Math.round(totalPredictedDemand).toLocaleString()}{" "}
                    <span className="text-base font-semibold">units</span>
                  </div>
                  <div className="flex items-center gap-1 text-[11px]">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                      <ArrowUpRightIcon className="size-3" />
                      {demandMult.toFixed(1)}x
                    </span>
                    <span className="text-muted-foreground truncate">over {horizonDays}d horizon</span>
                  </div>
                </div>
                <MiniSparkline color="#3b82f6" values={demandSpark} className="shrink-0 self-center" />
              </div>
            </Card>

            {/* KPI 3: Achieved ROI / Target Health */}
            <Card className="bg-card shadow-xs/5">
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      <ShieldCheckIcon className="size-4" />
                    </div>
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      Portfolio ROI
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                      {achievedRoi.toFixed(1)}%
                    </span>
                    <span
                      className={`size-2 rounded-full ${
                        kpis.feasible ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground truncate">
                    Target {targetRoi}% · Cap {Number(kpis.budget_utilization_pct || 0).toFixed(0)}% used
                  </div>
                </div>
                <MiniSparkline color="#10b981" values={[18, 22, 24, 29, 31, Math.max(10, achievedRoi)]} className="shrink-0 self-center" />
              </div>
            </Card>

            {/* KPI 4: Stock-out Risk */}
            <Card className="bg-card shadow-xs/5">
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400">
                      <ScaleIcon className="size-4" />
                    </div>
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      Stock-out risk
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 text-2xl font-bold tracking-tight tabular-nums text-foreground">
                    <span>{stockoutRiskCount}</span>
                    <span className="text-sm font-medium text-muted-foreground">/ {totalSkus} SKUs</span>
                  </div>
                  <div className="flex items-center gap-1 text-[11px]">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-amber-600 dark:text-amber-400">
                      <ArrowDownRightIcon className="size-3" />
                      {avgDaysCover}d
                    </span>
                    <span className="text-muted-foreground truncate">avg stock cover</span>
                  </div>
                </div>
                <MiniSparkline color="#14b8a6" values={demandSpark.slice().reverse()} className="shrink-0 self-center" />
              </div>
            </Card>
          </div>

          {/* 4. Asymmetric 12-Col Bento Row (Left 8 cols devl.dev MetricCard | Right 4 cols devl.dev SplitCard) */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-8 flex flex-col">
              <MetricCard
                title="Demand & inventory trajectory"
                className="max-w-none w-full flex-1"
                series={[
                  { name: "Stock With PO Plan", color: "var(--color-chart-1)" },
                  { name: "Stock Without Reorder", color: "var(--color-chart-2)" },
                  { name: "Daily Demand", color: "var(--color-chart-3)" },
                ]}
                ranges={metricRanges}
                defaultRange="horizon"
                format={{ maximumFractionDigits: 0 }}
              />
            </div>

            <div className="min-w-0 lg:col-span-4 flex flex-col">
              <SplitCard
                title="Projection summary"
                className="max-w-none w-full flex-1"
                periods={splitPeriods}
                defaultPeriod="summary"
                format={(v: number) => `${sym}${Math.round(v).toLocaleString()}`}
              />
            </div>
          </div>

          {/* 5. Forecast Scenarios Strip (Exact Image 3 bottom section) */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Layers3Icon className="size-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Forecast scenarios</h2>
                  <p className="text-xs text-muted-foreground">
                    Compare model outcomes and take action.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenNewScenario}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                New What-If scenario
                <ChevronRightIcon className="size-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {/* Real Odoo Saved Scenarios */}
              {scenarios.slice(0, 4).map((sc) => {
                const isActive = sc.id === scenario.id;
                const scKpis = (sc.kpis || {}) as Record<string, any>;
                const scInv = Number(scKpis.total_investment || 0);
                const scProf = Math.max(0, Number(scKpis.total_expected_profit || 0));
                const scVal = scInv + scProf;
                const scUnits = Number(scKpis.total_predicted_demand || 0);
                const scRoi = Number(scKpis.achieved_roi_pct || 0);
                const isReady = sc.state === "ready";

                return (
                  <Card
                    key={sc.id}
                    className={`bg-card transition-colors ${
                      isActive ? "ring-1 ring-primary/40 border-primary/40" : ""
                    }`}
                  >
                    <div className="flex flex-col gap-3 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                              isActive
                                ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                                : "bg-primary/10 text-primary"
                            }`}
                          >
                            <CalculatorIcon className="size-3.5" />
                          </div>
                          <span className="truncate text-sm font-semibold text-foreground">
                            {sc.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Badge
                            variant={isActive ? "default" : "secondary"}
                            className="text-[10px] font-medium"
                          >
                            {isActive ? "Active" : isReady ? "Ready" : "Draft"}
                          </Badge>
                          {scenarios.length > 1 && (
                            <button
                              type="button"
                              title="Delete scenario"
                              onClick={() => onDeleteScenario(sc.id)}
                              className="p-1 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2Icon className="size-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xl font-bold tracking-tight tabular-nums text-foreground">
                            {isReady ? formatCompactMoney(sym, scVal) : formatCompactMoney(sym, sc.budget_limit)}
                          </div>
                          <div className="mt-1 flex items-center gap-2.5 text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <BoxIcon className="size-3" />
                              {isReady ? `${Math.round(scUnits).toLocaleString()} units` : `${sc.horizon_days}d plan`}
                            </span>
                            <span className="inline-flex items-center gap-0.5 font-medium text-emerald-600 dark:text-emerald-400">
                              <TrendingUpIcon className="size-3" />
                              {isReady ? `+${scRoi.toFixed(1)}% ROI` : `Target ${sc.target_roi_pct}%`}
                            </span>
                          </div>
                        </div>
                        <MiniSparkline
                          color={isActive ? "#4f46e5" : "#64748b"}
                          width={72}
                          height={28}
                          values={isActive ? stockPlanSpark : demandSpark}
                        />
                      </div>

                      <Button
                        size="sm"
                        variant={isActive ? "secondary" : "outline"}
                        className="w-full h-8 text-xs font-medium"
                        onClick={() => onSelectScenario(sc.id)}
                      >
                        {isActive ? "Viewing Details" : "Switch to Scenario"}
                      </Button>
                    </div>
                  </Card>
                );
              })}

              {/* Quick What-If Presets filling remaining slots up to 4 */}
              {scenarios.length < 4 &&
                presetTemplates.slice(0, 4 - scenarios.length).map((tpl) => (
                  <Card key={tpl.key} className="bg-card shadow-xs/5">
                    <div className="flex flex-col gap-3 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                            <TrendingUpIcon className="size-3.5" />
                          </div>
                          <span className="truncate text-sm font-semibold text-foreground">
                            {tpl.name}
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${tpl.badgeClass}`}
                        >
                          {tpl.badge}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xl font-bold tracking-tight tabular-nums text-foreground">
                            {formatCompactMoney(sym, tpl.estVal)}
                          </div>
                          <div className="mt-1 flex items-center gap-2.5 text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <BoxIcon className="size-3" />
                              ~{tpl.estUnits.toLocaleString()} units
                            </span>
                            <span className="font-medium text-foreground/80">{tpl.deltaText}</span>
                          </div>
                        </div>
                        <MiniSparkline
                          color={tpl.color}
                          width={72}
                          height={28}
                          values={demandSpark}
                        />
                      </div>

                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full h-8 text-xs font-medium"
                        disabled={isRunning}
                        onClick={() =>
                          onCreateAndRunPreset(tpl.name, {
                            horizon_days: horizonDays,
                            budget_limit: Math.round(budgetLimit * tpl.budgetFactor),
                            target_roi_pct: tpl.roi,
                            service_level_pct: serviceLevel,
                            assumptions: {
                              demand_multiplier: tpl.mult,
                              forecast_method: forecastMethod,
                              simulate_if_no_history: simulateEmpty,
                            },
                          })
                        }
                      >
                        <PlusIcon className="size-3.5" />
                        Apply scenario
                      </Button>
                    </div>
                  </Card>
                ))}
            </div>
          </div>

          {/* Solver Diagnostics Alert Strip (compact) */}
          {diagnostics.length > 0 && (
            <div className="flex flex-col gap-1 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                <AlertTriangleIcon className="size-3.5" />
                Solver Diagnostics &amp; Explainability
              </div>
              {diagnostics.map((d, i) => (
                <div key={i} className="text-muted-foreground">
                  • {d}
                </div>
              ))}
            </div>
          )}

          {/* 6. Tabbed Operational Workspace (Purchase Proposals / Velocity Sparklines / Full SKU Matrix) */}
          <Tabs value={activeBottomTab} onValueChange={(v: any) => setActiveBottomTab(String(v))} className="w-full">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <TabsList>
                <TabsTab value="recommendations">
                  Purchase Proposals ({filteredRecs.filter((r) => r.state === "pending").length})
                </TabsTab>
                <TabsTab value="sparklines">Velocity Sparklines</TabsTab>
                <TabsTab value="matrix">Full SKU Forecast Matrix ({filteredSkus.length})</TabsTab>
              </TabsList>

              <div className="w-full sm:w-64">
                <Input
                  placeholder="Filter SKUs or vendors..."
                  className="h-8 text-xs bg-card"
                  value={localSearch}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLocalSearch(e.target.value)}
                />
              </div>
            </div>

            {/* Tab 1: Purchase Proposals (Clean 3-col Grid, min-w-0 prevents horizontal overflow) */}
            <TabsPanel value="recommendations">
              {filteredRecs.length === 0 ? (
                <Card className="p-8 text-center text-sm text-muted-foreground">
                  No purchase or reordering proposals required for the selected filter and horizon.
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredRecs.map((rec) => {
                    const isPending = rec.state === "pending";
                    const isApplied = rec.state === "approved";
                    const badgeTone =
                      rec.urgency === "critical"
                        ? "destructive"
                        : rec.urgency === "high"
                          ? "secondary"
                          : "outline";

                    return (
                      <Card key={rec.id} className="min-w-0 bg-card shadow-xs/5">
                        <div className="flex h-full flex-col justify-between gap-3 p-4">
                          <div className="flex flex-col gap-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                  <ShoppingCartIcon className="size-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-semibold text-foreground">
                                    {rec.title}
                                  </div>
                                  <div className="truncate text-xs text-muted-foreground">
                                    SKU: {rec.sku}
                                  </div>
                                </div>
                              </div>
                              <Badge variant={badgeTone} className="shrink-0 uppercase text-[10px]">
                                {rec.urgency}
                              </Badge>
                            </div>

                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {rec.description}
                            </p>
                          </div>

                          <div className="flex flex-col gap-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs">
                              <span>
                                Cost: <strong>{sym}{rec.estimated_cost.toLocaleString()}</strong>
                              </span>
                              <span>
                                Rev: <strong>{sym}{rec.estimated_revenue.toLocaleString()}</strong>
                              </span>
                              <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                ROI: <strong>{rec.projected_roi_pct.toFixed(1)}%</strong>
                              </span>
                            </div>

                            <div className="flex items-center justify-end gap-2">
                              {isPending && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 text-xs"
                                    onClick={() => onDismissRecommendation(rec.id)}
                                  >
                                    <XIcon className="size-3.5" />
                                    Dismiss
                                  </Button>
                                  <Button
                                    size="sm"
                                    className="h-8 text-xs"
                                    disabled={applyingId === rec.id}
                                    onClick={async () => {
                                      setApplyingId(rec.id);
                                      await onApplyRecommendation(rec.id);
                                      setApplyingId(null);
                                    }}
                                  >
                                    <CheckCircle2Icon className="size-3.5" />
                                    {applyingId === rec.id ? "Applying..." : "Approve & Sync Odoo"}
                                  </Button>
                                </>
                              )}
                              {isApplied && (
                                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                                  <Badge variant="default" className="text-[11px]">
                                    {rec.created_record_name}
                                  </Badge>
                                  {rec.created_record_model && rec.created_record_id > 0 && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 text-xs"
                                      onClick={() =>
                                        onOpenRecord(rec.created_record_model, rec.created_record_id)
                                      }
                                    >
                                      <ExternalLinkIcon className="size-3" />
                                      Open Record
                                    </Button>
                                  )}
                                </div>
                              )}
                              {rec.state === "dismissed" && (
                                <Badge variant="outline">Dismissed</Badge>
                              )}
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </TabsPanel>

            {/* Tab 2: devl.dev SparklineTable */}
            <TabsPanel value="sparklines">
              <SparklineTable
                title="Demand Velocity & Risk Sparklines (Daily Rate)"
                caption="14d historical velocity transitioning into statistical forecast. Scrub any sparkline for daily rates."
                className="max-w-none w-full"
                rows={sparklineRows}
                unit=" /d"
                defaultSort={{ key: "status", dir: "desc" }}
              />
            </TabsPanel>

            {/* Tab 3: Full SKU Optimization Table */}
            <TabsPanel value="matrix">
              <Card className="bg-card overflow-hidden shadow-xs/5">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Product / SKU</TableHead>
                        <TableHead className="text-right">On Hand</TableHead>
                        <TableHead className="text-right">Avg / Day</TableHead>
                        <TableHead className="text-right">{horizonDays}D Demand</TableHead>
                        <TableHead className="text-right">Safety Stock</TableHead>
                        <TableHead className="text-right">Stock-Out</TableHead>
                        <TableHead className="text-right">MILP Order Qty</TableHead>
                        <TableHead className="text-right">Est. ROI</TableHead>
                        <TableHead>Model</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredSkus.map((r) => (
                        <TableRow key={r.product_id}>
                          <TableCell>
                            <div className="font-medium text-sm">{r.name}</div>
                            <div className="text-xs text-muted-foreground">
                              {r.sku} · {r.vendor_name}
                            </div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{r.on_hand}</TableCell>
                          <TableCell className="text-right tabular-nums">{r.avg_daily_demand}</TableCell>
                          <TableCell className="text-right tabular-nums font-medium">
                            {r.predicted_demand}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{r.safety_stock}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.stockout_date ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                                <CalendarClockIcon className="size-3.5" />
                                {r.stockout_date} ({r.days_of_cover}d)
                              </span>
                            ) : (
                              <span className="text-xs text-emerald-600 dark:text-emerald-400">
                                Safe ({r.days_of_cover}d)
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums font-semibold">
                            {r.recommended_qty > 0 ? (
                              <Badge variant="default">
                                +{r.recommended_qty} {r.uom}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">0</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.recommended_qty > 0 ? `${r.roi_pct.toFixed(1)}%` : "—"}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[11px]">
                              {r.forecast_method.replace(/_/g, " ")}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Card>
            </TabsPanel>
          </Tabs>
        </>
      )}
    </div>
  );
}
