import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { COMPANY_WALLET, DEFAULT_STREAM_SECONDS, ELYSIUM_CHAIN_ID, ELYSIUM_RPC, usd, px } from "@stewra/shared";

/**
 * Environment configuration (zod validated).
 * NOTE: COMPANY_WALLET_PRIVATE_KEY is intentionally NOT part of this object. It is read lazily
 * from process.env only by src/chain/chain.ts when a wallet client is created, so it can never be
 * serialized, logged or returned by accident.
 */
const addr = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Invalid address")
  .transform((s) => s as `0x${string}`);
const emptyToUndef = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optAddr = z.preprocess(emptyToUndef, addr.optional());
const optStr = z.preprocess(emptyToUndef, z.string().optional());
const intish = (d: number) => z.preprocess(emptyToUndef, z.coerce.number().int().default(d));
const usdStr = (d: string) => z.preprocess(emptyToUndef, z.string().regex(/^\d+(\.\d+)?$/).default(d));
const list = (d: string) =>
  z.preprocess(emptyToUndef, z.string().default(d)).transform((s) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );

const EnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  MODE: z.preprocess(emptyToUndef, z.enum(["paper", "live"]).default("paper")),
  PORT: intish(4000),
  HOST: z.preprocess(emptyToUndef, z.string().default("0.0.0.0")),
  LOG_LEVEL: z.preprocess(emptyToUndef, z.string().default("info")),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: optStr,
  JWT_SECRET: optStr,
  WEB_ORIGIN: list("http://localhost:3000"),
  CHAIN_ID: intish(ELYSIUM_CHAIN_ID),
  RPC_URLS: list(ELYSIUM_RPC),
  COMPANY_WALLET_ADDRESS: z.preprocess(emptyToUndef, addr.default(COMPANY_WALLET)),
  USDC_ADDRESS: optAddr,
  USDC_DECIMALS: intish(6),
  STEWRA_TOKEN_ADDRESS: optAddr,
  STEWRA_DECIMALS: intish(18),
  /** Fixed STEWRA price in USD used to quote STEWRA-paid challenges (fallback when no DEX router quote). */
  STEWRA_USD_PRICE: z.preprocess(emptyToUndef, z.string().regex(/^\d+(\.\d+)?$/).optional()),
  DEX_ROUTER_ADDRESS: optAddr,
  LP_EXCLUDE_ADDRESSES: list(""),
  /** First block to scan for STEWRA Transfer logs when enumerating holders (live). */
  STEWRA_START_BLOCK: z.preprocess(emptyToUndef, z.coerce.bigint().optional()),
  /** First block the deposit watcher scans if no cursor is saved (live). Defaults to head - 1000. */
  WATCH_START_BLOCK: z.preprocess(emptyToUndef, z.coerce.bigint().optional()),
  PROFIT_SPLIT_BPS: intish(8000),
  HOLDER_SHARE_BPS: intish(3000),
  BUYBACK_BPS: intish(1000),
  RESERVE_BPS: intish(3000),
  STEWRA_DISCOUNT_BPS: intish(1500),
  PAYOUT_MIN_DAYS: intish(7),
  PAYOUT_MIN_USD: usdStr("50"),
  MIN_CLAIM_USD: usdStr("5"),
  MANUAL_REVIEW_THRESHOLD: usdStr("5000"),
  USER_DAILY_PAYOUT_LIMIT: usdStr("10000"),
  GLOBAL_DAILY_PAYOUT_LIMIT: usdStr("100000"),
  DEPOSIT_CONFIRMATIONS: intish(3),
  ADMIN_WALLETS: list(COMPANY_WALLET),
  TRADING_FEE_BPS: intish(0),
  REWARD_STREAM_SECONDS: intish(DEFAULT_STREAM_SECONDS),
  BUYBACK_SLIPPAGE_BPS: intish(100),
  BUYBACK_MIN_USD: usdStr("10"),
  BUYBACK_INTERVAL_MS: intish(3_600_000),
  HOLDER_SNAPSHOT_MS: intish(300_000),
  PAPER_TREASURY_USD: usdStr("250000"),
  PAPER_FAUCET_STEWRA: usdStr("10000"),
  INTENT_TTL_MINUTES: intish(30),
  GAS_BUMP_BLOCKS: intish(10),
  RATE_LIMIT_MAX: intish(300),
  HL_INFO_URL: z.preprocess(emptyToUndef, z.string().default("https://api.hyperliquid.xyz/info")),
  HL_WS_URL: z.preprocess(emptyToUndef, z.string().default("wss://api.hyperliquid.xyz/ws")),
});

export type Mode = "paper" | "live";

export interface Config {
  nodeEnv: string;
  isProd: boolean;
  mode: Mode;
  port: number;
  host: string;
  logLevel: string;
  databaseUrl: string;
  redisUrl?: string;
  jwtSecret: string;
  webOrigins: string[];
  /** hostnames accepted as SIWE `domain` (WEB_ORIGIN hosts + localhost) */
  siweHosts: string[];
  chainId: number;
  rpcUrls: string[];
  companyWallet: `0x${string}`;
  usdcAddress?: `0x${string}`;
  usdcDecimals: number;
  stewraAddress?: `0x${string}`;
  stewraDecimals: number;
  /** px8 */
  stewraUsdPrice?: bigint;
  dexRouter?: `0x${string}`;
  lpExclude: string[];
  stewraStartBlock?: bigint;
  watchStartBlock?: bigint;
  profitSplitBps: number;
  holderShareBps: number;
  buybackBps: number;
  reserveBps: number;
  stewraDiscountBps: number;
  payoutMinDays: number;
  payoutMinUsd: bigint;
  minClaimUsd: bigint;
  manualReviewThreshold: bigint;
  userDailyPayoutLimit: bigint;
  globalDailyPayoutLimit: bigint;
  depositConfirmations: number;
  adminWallets: string[];
  tradingFeeBps: number;
  rewardStreamSeconds: number;
  buybackSlippageBps: number;
  buybackMinUsd: bigint;
  buybackIntervalMs: number;
  holderSnapshotMs: number;
  paperTreasuryUsd: bigint;
  /** whole STEWRA tokens given by the paper faucet */
  paperFaucetStewra: bigint;
  intentTtlMinutes: number;
  gasBumpBlocks: number;
  rateLimitMax: number;
  hlInfoUrl: string;
  hlWsUrl: string;
}

const DEV_JWT_SECRET = "stewra-dev-only-secret-change-me-0123456789abcdef";

/** Best-effort .env loading for local dev (repo root and apps/api). Never overrides real env. */
export function loadDotEnv() {
  const load = (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile;
  if (!load) return;
  for (const p of [path.resolve(process.cwd(), ".env"), path.resolve(process.cwd(), "../../.env")]) {
    try {
      if (fs.existsSync(p)) load(p);
    } catch {
      /* ignore */
    }
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${msg}`);
  }
  const e = parsed.data;
  const mode = e.MODE;
  if (mode === "live") {
    if (!e.JWT_SECRET || e.JWT_SECRET.length < 32) throw new Error("JWT_SECRET (>= 32 chars) is required in live mode");
    if (!e.USDC_ADDRESS) throw new Error("USDC_ADDRESS is required in live mode");
  }
  const webOrigins = e.WEB_ORIGIN;
  const siweHosts = new Set<string>(["localhost", "127.0.0.1"]);
  for (const o of webOrigins) {
    try {
      siweHosts.add(new URL(o).hostname.toLowerCase());
    } catch {
      siweHosts.add(o.replace(/^https?:\/\//, "").split(/[/:]/)[0]!.toLowerCase());
    }
  }
  const admins = new Set(e.ADMIN_WALLETS.map((a) => a.toLowerCase()));
  return {
    nodeEnv: e.NODE_ENV,
    isProd: e.NODE_ENV === "production",
    mode,
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    jwtSecret: e.JWT_SECRET ?? DEV_JWT_SECRET,
    webOrigins,
    siweHosts: [...siweHosts],
    chainId: e.CHAIN_ID,
    rpcUrls: e.RPC_URLS,
    companyWallet: e.COMPANY_WALLET_ADDRESS,
    usdcAddress: e.USDC_ADDRESS,
    usdcDecimals: e.USDC_DECIMALS,
    stewraAddress: e.STEWRA_TOKEN_ADDRESS,
    stewraDecimals: e.STEWRA_DECIMALS,
    stewraUsdPrice: e.STEWRA_USD_PRICE ? px(e.STEWRA_USD_PRICE) : mode === "paper" ? px("0.01") : undefined,
    dexRouter: e.DEX_ROUTER_ADDRESS,
    lpExclude: e.LP_EXCLUDE_ADDRESSES.map((a) => a.toLowerCase()),
    stewraStartBlock: e.STEWRA_START_BLOCK,
    watchStartBlock: e.WATCH_START_BLOCK,
    profitSplitBps: e.PROFIT_SPLIT_BPS,
    holderShareBps: e.HOLDER_SHARE_BPS,
    buybackBps: e.BUYBACK_BPS,
    reserveBps: e.RESERVE_BPS,
    stewraDiscountBps: e.STEWRA_DISCOUNT_BPS,
    payoutMinDays: e.PAYOUT_MIN_DAYS,
    payoutMinUsd: usd(e.PAYOUT_MIN_USD),
    minClaimUsd: usd(e.MIN_CLAIM_USD),
    manualReviewThreshold: usd(e.MANUAL_REVIEW_THRESHOLD),
    userDailyPayoutLimit: usd(e.USER_DAILY_PAYOUT_LIMIT),
    globalDailyPayoutLimit: usd(e.GLOBAL_DAILY_PAYOUT_LIMIT),
    depositConfirmations: e.DEPOSIT_CONFIRMATIONS,
    adminWallets: [...admins],
    tradingFeeBps: e.TRADING_FEE_BPS,
    rewardStreamSeconds: e.REWARD_STREAM_SECONDS,
    buybackSlippageBps: e.BUYBACK_SLIPPAGE_BPS,
    buybackMinUsd: usd(e.BUYBACK_MIN_USD),
    buybackIntervalMs: e.BUYBACK_INTERVAL_MS,
    holderSnapshotMs: e.HOLDER_SNAPSHOT_MS,
    paperTreasuryUsd: usd(e.PAPER_TREASURY_USD),
    paperFaucetStewra: BigInt(e.PAPER_FAUCET_STEWRA.split(".")[0]!),
    intentTtlMinutes: e.INTENT_TTL_MINUTES,
    gasBumpBlocks: e.GAS_BUMP_BLOCKS,
    rateLimitMax: e.RATE_LIMIT_MAX,
    hlInfoUrl: e.HL_INFO_URL,
    hlWsUrl: e.HL_WS_URL,
  };
}
