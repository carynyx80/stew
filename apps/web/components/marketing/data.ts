"use client";
/**
 * Marketing-site data layer. Every call here must fail gracefully: the site ships to Vercel
 * before the API is live, so failures resolve to `null` and the UI shows honest empty states.
 * Nothing in this file ever fabricates a number.
 */
import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_FEE_SPLIT,
  DEFAULT_RULES,
  DEFAULT_TIERS,
  MARKET_BY_HLID,
  MARKET_BY_SYMBOL,
  type CandleDTO,
  type FeeSplitConfig,
  type PublicConfigDTO,
  type RulesConfig,
  type StatsDTO,
  type TierConfig,
} from "@stewra/shared";
import { api } from "@/lib/api";
import { useLive } from "@/lib/ws";

export const DEFAULT_PROFIT_SPLIT_BPS = 8000;
const HL_INFO = "https://api.hyperliquid.xyz/info";
const TIMEOUT_MS = 7000;

/* ------------------------------------------------------------------ */
/* API with timeout + shared in-flight cache                           */
/* ------------------------------------------------------------------ */

const cache = new Map<string, { at: number; p: Promise<unknown> }>();

function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  const ctl = new AbortController();
  const id = setTimeout(() => ctl.abort(), ms);
  return fn(ctl.signal).finally(() => clearTimeout(id));
}

/** Fetch an API path, de-duplicating concurrent callers. Rejects on any failure. */
export function fetchApi<T>(path: string, maxAgeMs = 10_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.p as Promise<T>;
  const p = withTimeout((signal) => api<T>(path, { signal })).catch((e) => {
    cache.delete(path);
    throw e;
  });
  cache.set(path, { at: Date.now(), p });
  return p;
}

/**
 * React hook around fetchApi. `valid` guards against non-JSON / wrong-shape bodies
 * (e.g. an HTML error page served with 200 by a proxy).
 */
export function useApiData<T>(path: string, valid: (v: unknown) => v is T, refreshMs = 0): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchApi<unknown>(path, refreshMs ? refreshMs - 500 : 10_000)
        .then((v) => {
          if (alive && valid(v)) setData(v);
        })
        .catch(() => {});
    void load();
    const id = refreshMs ? setInterval(load, refreshMs) : undefined;
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
    // `valid` is a stable module-level guard
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, refreshMs]);
  return data;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isStats = (v: unknown): v is StatsDTO => isObj(v) && typeof v.totalPaidToTraders === "string";
export const isConfig = (v: unknown): v is PublicConfigDTO => isObj(v) && Array.isArray(v.tiers) && isObj(v.rules);
export const isArray = <T,>(v: unknown): v is T[] => Array.isArray(v);

/* ------------------------------------------------------------------ */
/* Stats & config                                                     */
/* ------------------------------------------------------------------ */

/** Live WS stats win; otherwise /stats polled every 30s. `null` = not available (pre-launch). */
export function useStats(): StatsDTO | null {
  const live = useLive().stats;
  const fetched = useApiData<StatsDTO>("/stats", isStats, 30_000);
  return live ?? fetched;
}

export interface ResolvedConfig {
  config: PublicConfigDTO | null;
  tiers: TierConfig[];
  rules: RulesConfig;
  fees: FeeSplitConfig;
  profitSplitBps: number;
}

/** /config with shared defaults as fallback (tiers/rules are public product facts, not stats). */
export function useConfig(): ResolvedConfig {
  const config = useApiData<PublicConfigDTO>("/config", isConfig, 0);
  return useMemo(() => {
    const tiers = (config?.tiers ?? DEFAULT_TIERS).filter((t) => t.enabled);
    return {
      config,
      tiers: tiers.length ? tiers : DEFAULT_TIERS,
      rules: config?.rules ?? DEFAULT_RULES,
      fees: config?.fees ?? DEFAULT_FEE_SPLIT,
      profitSplitBps: config?.profitSplitBps ?? DEFAULT_PROFIT_SPLIT_BPS,
    };
  }, [config]);
}

/* ------------------------------------------------------------------ */
/* Prices: live WS/poll from our API, else straight from Hyperliquid  */
/* ------------------------------------------------------------------ */

async function hlPost<T>(body: unknown): Promise<T> {
  return withTimeout(async (signal) => {
    const res = await fetch(HL_INFO, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HL ${res.status}`);
    return (await res.json()) as T;
  });
}

async function hlMids(): Promise<Record<string, number>> {
  const dexes = ["xyz", ""];
  const results = await Promise.allSettled(
    dexes.map((dex) => hlPost<Record<string, string>>(dex ? { type: "allMids", dex } : { type: "allMids" })),
  );
  const out: Record<string, number> = {};
  for (const r of results) {
    if (r.status !== "fulfilled" || !isObj(r.value)) continue;
    for (const [coin, v] of Object.entries(r.value)) {
      const m = MARKET_BY_HLID[coin];
      const n = Number(v);
      if (m && Number.isFinite(n) && n > 0) out[m.symbol] = n;
    }
  }
  return out;
}

/** symbol -> mid (display number). Empty object until the first price arrives. */
export function useMids(): Record<string, number> {
  const { prices } = useLive();
  const fromLive = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sym, t] of Object.entries(prices)) {
      if (t.mid && !t.stale) {
        try {
          out[sym] = Number(BigInt(t.mid)) / 1e8;
        } catch {
          /* ignore malformed */
        }
      }
    }
    return out;
  }, [prices]);
  const hasLive = Object.keys(fromLive).length > 0;
  const [direct, setDirect] = useState<Record<string, number>>({});

  useEffect(() => {
    if (hasLive) return;
    let alive = true;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      hlMids()
        .then((m) => {
          if (alive && Object.keys(m).length) setDirect(m);
        })
        .catch(() => {});
    };
    tick();
    const id = setInterval(tick, 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [hasLive]);

  return hasLive ? fromLive : direct;
}

/** 24h reference prices, only available from our API ticks. */
export function usePrevDay(): Record<string, number> {
  const { prices } = useLive();
  return useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sym, t] of Object.entries(prices)) {
      if (t.prevDayPx) {
        try {
          out[sym] = Number(BigInt(t.prevDayPx)) / 1e8;
        } catch {
          /* ignore */
        }
      }
    }
    return out;
  }, [prices]);
}

interface HlCandle {
  t: number;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
}

/** 5m candles: our API first, then Hyperliquid directly. Resolves [] if both fail. */
export async function loadCandles(symbol: string, limit = 200): Promise<CandleDTO[]> {
  try {
    const rows = await fetchApi<unknown>(`/markets/${symbol}/candles?interval=5m&limit=${limit}`, 60_000);
    if (Array.isArray(rows) && rows.length > 5) return rows as CandleDTO[];
  } catch {
    /* fall through */
  }
  const m = MARKET_BY_SYMBOL[symbol];
  if (!m) return [];
  try {
    const endTime = Date.now();
    const startTime = endTime - limit * 5 * 60_000;
    const rows = await hlPost<HlCandle[]>({ type: "candleSnapshot", req: { coin: m.hlId, interval: "5m", startTime, endTime } });
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => ({ t: Number(r.t), o: String(r.o), h: String(r.h), l: String(r.l), c: String(r.c), v: String(r.v) }));
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Formatting helpers (display only)                                   */
/* ------------------------------------------------------------------ */

const nf = (min: number, max: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
const nf2 = nf(2, 2);
const nf3 = nf(3, 3);
const nf4 = nf(4, 4);
const nf0 = nf(0, 0);

export function priceFmt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 10_000) return nf0.format(n);
  if (n >= 100) return nf2.format(n);
  if (n >= 1) return nf3.format(n);
  return nf4.format(n);
}

export function moneyFmt(n: number, decimals = 0): string {
  return "$" + nf(decimals, decimals).format(n);
}

/** usd6 amount for compact list display: no cents above $100. */
export function usdCompact(v: string | bigint): string {
  try {
    const b = typeof v === "bigint" ? v : BigInt(v);
    const dollars = Number(b) / 1e6;
    return moneyFmt(dollars, dollars >= 100 ? 0 : 2);
  } catch {
    return "—";
  }
}
