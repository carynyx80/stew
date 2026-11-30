import { BPS_ONE, max, mulBps, ratioBps, usd } from "./money";

export interface TierConfig {
  id: string;
  name: string;
  /** Simulated account size, USD 1e6 as string */
  accountSize: string;
  /** Challenge fee, USD 1e6 as string */
  price: string;
  enabled: boolean;
}

export interface RulesConfig {
  profitTargetBps: number; // +8% => 800
  phase2Enabled: boolean;
  phase2ProfitTargetBps: number; // +5% => 500
  maxDailyLossBps: number; // 5% => 500 (of starting balance, measured from day-start equity)
  maxDrawdownBps: number; // 10% => 1000
  drawdownMode: "static" | "trailing";
  minTradingDays: number; // 3
  consistencyEnabled: boolean;
  consistencyMaxDayBps: number; // 40% => 4000 (no single day > 40% of total profit)
  oneActivePerTierPerWallet: boolean;
  minHoldSeconds: number; // tick-scalping guard: trades closed faster than this are flagged
  maxScalpTradesPerDay: number; // more than this many sub-minHold trades/day => order rejection
  hedgeDetectionEnabled: boolean;
  /** simulated spread applied to fills, bps of mid each side */
  spreadBps: number;
  /** slippage bps per $10k notional */
  slippageBpsPer10k: number;
  /** maintenance margin as fraction of initial margin, bps */
  maintenanceMarginBps: number;
}

export const DEFAULT_TIERS: TierConfig[] = [
  { id: "5k", name: "Starter", accountSize: usd(5_000).toString(), price: usd(20).toString(), enabled: true },
  { id: "25k", name: "Pro", accountSize: usd(25_000).toString(), price: usd(79).toString(), enabled: true },
  { id: "100k", name: "Elite", accountSize: usd(100_000).toString(), price: usd(249).toString(), enabled: true },
];

export const DEFAULT_RULES: RulesConfig = {
  profitTargetBps: 800,
  phase2Enabled: false,
  phase2ProfitTargetBps: 500,
  maxDailyLossBps: 500,
  maxDrawdownBps: 1000,
  drawdownMode: "static",
  minTradingDays: 3,
  consistencyEnabled: true,
  consistencyMaxDayBps: 4000,
  oneActivePerTierPerWallet: true,
  minHoldSeconds: 30,
  maxScalpTradesPerDay: 20,
  hedgeDetectionEnabled: true,
  spreadBps: 2,
  slippageBpsPer10k: 1,
  maintenanceMarginBps: 5000,
};

export type AccountStatus = "PENDING" | "ACTIVE" | "PASSED" | "FUNDED" | "FAILED" | "CLOSED";
export type AccountKind = "CHALLENGE" | "FUNDED";

export type BreachCode = "DAILY_LOSS" | "MAX_DRAWDOWN" | "ADMIN_BAN" | "HEDGING";

export interface RuleState {
  kind: AccountKind;
  phase: 1 | 2;
  /** All USD values are bigint 1e6 */
  startingBalance: bigint;
  equity: bigint;
  /** Equity at 00:00 UTC of the current day (or at activation on day one) */
  dayStartEquity: bigint;
  /** Highest end-of-tick equity seen (used for trailing drawdown) */
  highWaterMark: bigint;
  /** Distinct UTC days with at least one fill */
  tradingDays: number;
  /** Realized + unrealized profit per UTC day key "YYYY-MM-DD" (USD 1e6) */
  dailyPnl: Record<string, bigint>;
  /** True if any position is open */
  hasOpenPositions: boolean;
}

export interface RuleMetrics {
  profit: bigint;
  profitTarget: bigint;
  /** progress toward target, bps (clamped 0..10000) */
  profitProgressBps: number;
  dailyLoss: bigint;
  dailyLossLimit: bigint;
  dailyLossLeft: bigint;
  drawdown: bigint;
  drawdownLimit: bigint;
  drawdownLeft: bigint;
  /** the equity floor below which the account fails */
  drawdownFloor: bigint;
  tradingDays: number;
  minTradingDays: number;
  consistencyOk: boolean;
  bestDayShareBps: number;
}

export interface RuleResult {
  breach: null | { code: BreachCode; reason: string };
  /** Challenge met all pass conditions (target, min days, consistency) */
  passed: boolean;
  /** Reasons the account is not yet passing (empty if passed or funded) */
  pending: string[];
  metrics: RuleMetrics;
}

export function profitTargetFor(state: Pick<RuleState, "kind" | "phase" | "startingBalance">, rules: RulesConfig): bigint {
  if (state.kind === "FUNDED") return 0n;
  const bps = state.phase === 2 ? rules.phase2ProfitTargetBps : rules.profitTargetBps;
  return mulBps(state.startingBalance, bps);
}

export function drawdownFloor(state: Pick<RuleState, "startingBalance" | "highWaterMark">, rules: RulesConfig): bigint {
  const limit = mulBps(state.startingBalance, rules.maxDrawdownBps);
  if (rules.drawdownMode === "trailing") {
    // Trailing floor follows the high-water mark but never rises above the starting balance.
    const trail = max(state.highWaterMark, state.startingBalance) - limit;
    return trail > state.startingBalance ? state.startingBalance : trail;
  }
  return state.startingBalance - limit;
}

/**
 * Pure rule evaluation. Called on every tick and every fill.
 * Callers must NOT call this with prices from a stale feed (stale periods never trigger breaches).
 */
export function evaluateRules(state: RuleState, rules: RulesConfig): RuleResult {
  const profit = state.equity - state.startingBalance;
  const profitTarget = profitTargetFor(state, rules);

  const dailyLossLimit = mulBps(state.startingBalance, rules.maxDailyLossBps);
  const dailyLossRaw = state.dayStartEquity - state.equity;
  const dailyLoss = dailyLossRaw > 0n ? dailyLossRaw : 0n;
  const dailyLossLeft = dailyLossLimit - dailyLoss;

  const drawdownLimit = mulBps(state.startingBalance, rules.maxDrawdownBps);
  const floor = drawdownFloor(state, rules);
  const ddRef = rules.drawdownMode === "trailing" ? max(state.highWaterMark, state.startingBalance) : state.startingBalance;
  const ddRaw = ddRef - state.equity;
  const drawdown = ddRaw > 0n ? ddRaw : 0n;
  const drawdownLeft = state.equity - floor;

  // consistency: best single day vs total positive profit
  const days = Object.values(state.dailyPnl);
  const best = days.reduce((m, v) => (v > m ? v : m), 0n);
  const totalPositive = profit > 0n ? profit : 0n;
  const bestDayShareBps = totalPositive > 0n ? Number(ratioBps(best, totalPositive)) : 0;
  const consistencyOk = !rules.consistencyEnabled || totalPositive === 0n || bestDayShareBps <= rules.consistencyMaxDayBps;

  const metrics: RuleMetrics = {
    profit,
    profitTarget,
    profitProgressBps:
      profitTarget > 0n ? Math.max(0, Math.min(10_000, Number(ratioBps(profit > 0n ? profit : 0n, profitTarget)))) : 0,
    dailyLoss,
    dailyLossLimit,
    dailyLossLeft,
    drawdown,
    drawdownLimit,
    drawdownLeft,
    drawdownFloor: floor,
    tradingDays: state.tradingDays,
    minTradingDays: rules.minTradingDays,
    consistencyOk,
    bestDayShareBps,
  };

  if (dailyLoss >= dailyLossLimit) {
    return {
      breach: {
        code: "DAILY_LOSS",
        reason: `Max daily loss breached: lost $${fmt(dailyLoss)} today (limit $${fmt(dailyLossLimit)}, ${rules.maxDailyLossBps / 100}% of starting balance).`,
      },
      passed: false,
      pending: [],
      metrics,
    };
  }
  if (state.equity <= floor) {
    return {
      breach: {
        code: "MAX_DRAWDOWN",
        reason: `Max ${rules.drawdownMode} drawdown breached: equity $${fmt(state.equity)} fell to or below the floor of $${fmt(floor)} (${rules.maxDrawdownBps / 100}% limit).`,
      },
      passed: false,
      pending: [],
      metrics,
    };
  }

  if (state.kind === "FUNDED") return { breach: null, passed: false, pending: [], metrics };

  const pending: string[] = [];
  if (profit < profitTarget) pending.push("Profit target not reached");
  if (state.tradingDays < rules.minTradingDays) pending.push(`Trade on at least ${rules.minTradingDays} different days (${state.tradingDays} so far)`);
  if (!consistencyOk) pending.push(`Consistency: best day is ${(bestDayShareBps / 100).toFixed(1)}% of total profit (max ${rules.consistencyMaxDayBps / 100}%)`);
  if (state.hasOpenPositions && pending.length === 0) pending.push("Close all positions to lock in the pass");

  return { breach: null, passed: pending.length === 0, pending, metrics };
}

function fmt(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const cents = (a + 5_000n) / 10_000n;
  return `${neg ? "-" : ""}${(cents / 100n).toString()}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/** UTC day key "YYYY-MM-DD" */
export function utcDayKey(ts: number | Date): string {
  const d = typeof ts === "number" ? new Date(ts) : ts;
  return d.toISOString().slice(0, 10);
}

export { BPS_ONE };
