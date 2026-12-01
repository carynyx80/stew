/**
 * API contract (DTOs). Wire encoding rules:
 *  - USD amounts  -> string of USD base units, 6 decimals ("5000000000" = $5,000). Field names end with nothing special; documented per field as usd6.
 *  - Prices       -> string, 8 decimals (px8)
 *  - Sizes        -> string, 8 decimals (sz8)
 *  - Timestamps   -> ISO strings (or ms numbers where noted)
 * Use BigInt(x) with fmtUsd/fmtPx/fmtSz from ./money to display.
 */
import type { AccountKind, AccountStatus, BreachCode, RulesConfig, TierConfig } from "./rules";
import type { MarketCategory } from "./markets";
import type { FeeSplitConfig } from "./fees";

export type Mode = "paper" | "live";

export interface PublicConfigDTO {
  mode: Mode;
  chainId: number;
  companyWallet: `0x${string}`;
  usdcAddress: `0x${string}` | null;
  stewraTokenAddress: `0x${string}` | null;
  /** True when challenges can be paid in $STEWRA (a price source is configured) */
  stewraPayEnabled?: boolean;
  tiers: TierConfig[];
  rules: RulesConfig;
  fees: FeeSplitConfig;
  profitSplitBps: number;
  stewraDiscountBps: number;
  payoutMinDays: number;
  payoutMinUsd: string; // usd6
  minClaimUsd: string; // usd6
  pauses: PausesDTO;
}

export interface PausesDTO {
  sales: boolean;
  trading: boolean;
  payouts: boolean;
  claims: boolean;
}

export interface MeDTO {
  address: `0x${string}`;
  isAdmin: boolean;
  handle: string | null;
  leaderboardOptIn: boolean;
}

export interface MarketTickDTO {
  symbol: string;
  hlId: string;
  name: string;
  category: MarketCategory;
  mid: string | null; // px8
  prevDayPx: string | null; // px8
  funding: string | null; // hourly funding rate as decimal string, e.g. "0.0000125"
  maxLeverage: number;
  tickSize: string;
  minSize: string;
  sizeStep: string;
  stale: boolean;
  ts: number; // ms of last tick
}

export interface CandleDTO {
  t: number; // open time, ms
  o: string; // decimal string (human), candles are display-only
  h: string;
  l: string;
  c: string;
  v: string;
}

export type CandleInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export type IntentStatus = "PENDING" | "CONFIRMING" | "ACTIVATED" | "EXPIRED" | "FAILED";
export type PayToken = "USDC" | "STEWRA";

export interface ChallengeIntentDTO {
  id: string;
  tierId: string;
  payWith: PayToken;
  /** Token base units the user must send (exact) */
  amountUnits: string;
  tokenAddress: `0x${string}` | null;
  tokenDecimals: number;
  /** usd6 price after any discount */
  priceUsd: string;
  to: `0x${string}`;
  status: IntentStatus;
  confirmations: number;
  requiredConfirmations: number;
  txHash: string | null;
  accountId: string | null;
  expiresAt: string;
  createdAt: string;
  mode: Mode;
}

export interface RuleMetricsDTO {
  profit: string; // usd6
  profitTarget: string; // usd6
  profitProgressBps: number;
  dailyLoss: string;
  dailyLossLimit: string;
  dailyLossLeft: string;
  drawdown: string;
  drawdownLimit: string;
  drawdownLeft: string;
  drawdownFloor: string;
  tradingDays: number;
  minTradingDays: number;
  consistencyOk: boolean;
  bestDayShareBps: number;
  pending: string[];
}

export interface AccountDTO {
  id: string;
  /** Short public number, e.g. 421 -> "#0421" */
  number: number;
  tierId: string;
  kind: AccountKind;
  phase: 1 | 2;
  status: AccountStatus;
  startingBalance: string; // usd6
  balance: string; // usd6 realized cash
  equity: string; // usd6
  unrealizedPnl: string; // usd6
  realizedPnl: string; // usd6
  marginUsed: string; // usd6
  metrics: RuleMetricsDTO;
  failReason: string | null;
  failCode: BreachCode | null;
  failedAt: string | null;
  passedAt: string | null;
  fundedFromId: string | null;
  createdAt: string;
}

export type OrderSide = "buy" | "sell";
export type OrderType = "market" | "limit" | "stop" | "take_profit";
export type OrderStatus = "OPEN" | "FILLED" | "CANCELLED" | "REJECTED";

export interface PositionDTO {
  symbol: string;
  side: "long" | "short";
  size: string; // sz8 (absolute)
  entryPx: string; // px8
  markPx: string | null; // px8
  liqPx: string | null; // px8 (simulated)
  leverage: number;
  margin: string; // usd6
  unrealizedPnl: string; // usd6
  fundingPaid: string; // usd6 (positive = paid)
  tp: string | null; // px8
  sl: string | null; // px8
  openedAt: string;
}

export interface OrderDTO {
  id: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: string; // sz8
  price: string | null; // px8 limit price
  triggerPx: string | null; // px8 stop / tp trigger
  reduceOnly: boolean;
  status: OrderStatus;
  filledPx: string | null;
  rejectReason: string | null;
  createdAt: string;
}

export interface FillDTO {
  id: string;
  orderId: string | null;
  symbol: string;
  side: OrderSide;
  size: string; // sz8
  price: string; // px8
  fee: string; // usd6
  realizedPnl: string; // usd6
  reason: "order" | "tp" | "sl" | "liquidation" | "breach" | "admin";
  createdAt: string;
}

export interface AccountDetailDTO extends AccountDTO {
  positions: PositionDTO[];
  orders: OrderDTO[];
  fills: FillDTO[];
  equityHistory: { t: number; equity: string }[];
}

export type PayoutStatus = "PENDING" | "REVIEW" | "APPROVED" | "BROADCAST" | "CONFIRMED" | "FAILED" | "REJECTED";

export interface PayoutEligibilityDTO {
  accountId: string;
  eligible: boolean;
  reasons: string[];
  profit: string; // usd6 gross profit available
  traderShare: string; // usd6 after split
  profitSplitBps: number;
  minUsd: string;
  nextEligibleAt: string | null;
}

export interface PayoutDTO {
  id: string;
  accountId: string;
  grossProfit: string; // usd6
  amount: string; // usd6 trader share sent
  status: PayoutStatus;
  txHash: string | null;
  failReason: string | null;
  createdAt: string;
  confirmedAt: string | null;
  simulated: boolean;
}

export interface RewardsMeDTO {
  balance: string; // STEWRA token base units (18 decimals)
  tokenDecimals: number;
  shareBps: number; // of eligible supply, bps * 100 precision? -> plain bps
  ratePerSecondScaled: string; // usd6 per second * 1e6
  accrued: string; // usd6 claimable as of `asOf`
  claimed: string; // usd6 lifetime
  asOf: number; // ms
  lastSnapshotAt: string | null;
}

export interface RewardClaimDTO {
  id: string;
  amount: string; // usd6
  status: PayoutStatus;
  txHash: string | null;
  createdAt: string;
  simulated: boolean;
}

export interface BuybackDTO {
  id: string;
  usdcSpent: string; // usd6
  stewraBurned: string; // token base units
  swapTxHash: string | null;
  burnTxHash: string | null;
  status: "PENDING" | "CONFIRMED" | "FAILED";
  simulated: boolean;
  createdAt: string;
}

export interface StatsDTO {
  mode: Mode;
  challengesSold: number;
  passRateBps: number;
  totalPaidToTraders: string; // usd6
  totalPaidToHolders: string; // usd6 (claimed)
  holderRewardsAccrued: string; // usd6 total streamed to holders so far
  holderEmissionPerSecondScaled: string; // usd6/s * 1e6
  totalBurned: string; // STEWRA base units
  reserveBalance: string; // usd6
  owedPayouts: string; // usd6 (funded trader shares of current profit + pending payouts)
  companyWalletBalance: string | null; // usd6, null if not available
  activeTraders: number;
  fundedTraders: number;
  /** $STEWRA holders currently earning (excludes company wallet, burn address and LP / launchpad pools) */
  holderCount?: number;
  /** total $STEWRA (18-decimal base units) held by earning holders */
  holderEligibleSupply?: string;
  updatedAt: string;
}

export interface PayoutFeedItemDTO {
  id: string;
  label: string; // "Trader #0421"
  amount: string; // usd6
  txHash: string | null;
  simulated: boolean;
  createdAt: string;
}

export interface LeaderboardRowDTO {
  rank: number;
  handle: string;
  returnBps: number;
  tierId: string;
  status: AccountStatus;
}

/** WebSocket messages (server -> client) */
export type WsServerMessage =
  | { type: "prices"; data: MarketTickDTO[] }
  | { type: "payout"; data: PayoutFeedItemDTO }
  | { type: "stats"; data: StatsDTO }
  | { type: "account"; data: AccountDetailDTO } // only ever the authenticated user's own accounts
  | { type: "intent"; data: ChallengeIntentDTO } // only the user's own
  | { type: "error"; message: string }
  | { type: "hello"; authenticated: boolean };

/** WebSocket messages (client -> server) */
export type WsClientMessage =
  | { type: "subscribe"; channels: ("prices" | "feed" | "stats" | "account")[] }
  | { type: "ping" };
