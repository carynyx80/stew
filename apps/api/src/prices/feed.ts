import { EventEmitter } from "node:events";
import WebSocket from "ws";
import {
  MARKETS,
  MARKET_BY_HLID,
  MARKET_BY_SYMBOL,
  MARKET_DEXES,
  STALE_FEED_MS,
  px,
  type CandleDTO,
  type CandleInterval,
  type MarketTickDTO,
} from "@stewra/shared";
import type { Clock } from "../lib/clock.js";
import type { Logger } from "../lib/logger.js";

export interface PriceSnap {
  /** px8 */
  mid: bigint;
  /** ms timestamp (clock time) of the last tick */
  ts: number;
}
export interface MarketCtx {
  /** hourly funding rate decimal string */
  funding: string | null;
  prevDayPx: bigint | null;
}

/** Price source abstraction. Tests inject ManualPriceFeed. */
export interface PriceFeed {
  get(symbol: string): PriceSnap | undefined;
  ctx(symbol: string): MarketCtx;
  /** subscribe to ticks; returns unsubscribe */
  onTick(cb: (symbols: string[]) => void): () => void;
  candles(symbol: string, interval: CandleInterval, limit: number): Promise<CandleDTO[]>;
  start(): void;
  stop(): void;
}

export function isStale(feed: PriceFeed, clock: Clock, symbol: string): boolean {
  const p = feed.get(symbol);
  return !p || clock.now() - p.ts > STALE_FEED_MS;
}

export function marketTicks(feed: PriceFeed, clock: Clock): MarketTickDTO[] {
  return MARKETS.map((m) => {
    const p = feed.get(m.symbol);
    const c = feed.ctx(m.symbol);
    return {
      symbol: m.symbol,
      hlId: m.hlId,
      name: m.name,
      category: m.category,
      mid: p ? p.mid.toString() : null,
      prevDayPx: c.prevDayPx !== null ? c.prevDayPx.toString() : null,
      funding: c.funding,
      maxLeverage: m.maxLeverage,
      tickSize: m.tickSize,
      minSize: m.minSize,
      sizeStep: m.sizeStep,
      stale: isStale(feed, clock, m.symbol),
      ts: p?.ts ?? 0,
    };
  });
}

/** Manually driven feed for tests / offline dev. */
export class ManualPriceFeed implements PriceFeed {
  private prices = new Map<string, PriceSnap>();
  private ctxs = new Map<string, MarketCtx>();
  private em = new EventEmitter();
  constructor(private clock: Clock) {}
  /** set human decimal prices, e.g. { NVDA: "150.25" } */
  set(prices: Record<string, string>) {
    const syms: string[] = [];
    for (const [sym, v] of Object.entries(prices)) {
      this.prices.set(sym, { mid: px(v), ts: this.clock.now() });
      syms.push(sym);
    }
    this.em.emit("tick", syms);
  }
  setCtx(symbol: string, ctx: Partial<MarketCtx>) {
    this.ctxs.set(symbol, { funding: null, prevDayPx: null, ...this.ctxs.get(symbol), ...ctx });
  }
  /** refresh timestamps of all prices (keeps them non-stale after the clock advanced) */
  touch() {
    for (const [k, v] of this.prices) this.prices.set(k, { ...v, ts: this.clock.now() });
  }
  get(symbol: string) {
    return this.prices.get(symbol);
  }
  ctx(symbol: string): MarketCtx {
    return this.ctxs.get(symbol) ?? { funding: null, prevDayPx: null };
  }
  onTick(cb: (symbols: string[]) => void) {
    this.em.on("tick", cb);
    return () => this.em.off("tick", cb);
  }
  async candles(symbol: string, interval: CandleInterval, limit: number): Promise<CandleDTO[]> {
    const p = this.prices.get(symbol);
    if (!p) return [];
    const step = INTERVAL_MS[interval];
    const end = Math.floor(this.clock.now() / step) * step;
    const c = (Number(p.mid) / 1e8).toString();
    return Array.from({ length: Math.min(limit, 50) }, (_, i) => ({ t: end - (49 - i) * step, o: c, h: c, l: c, c, v: "0" }));
  }
  start() {}
  stop() {}
}

export const INTERVAL_MS: Record<CandleInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

/**
 * Live Hyperliquid feed: websocket allMids for every dex (main "" + HIP-3 "xyz") with reconnect,
 * REST polling fallback every 2s whenever the socket is down or silent, metaAndAssetCtxs for funding /
 * prevDayPx every 60s, candleSnapshot with a short cache.
 */
export class HyperliquidFeed implements PriceFeed {
  private prices = new Map<string, PriceSnap>();
  private ctxs = new Map<string, MarketCtx>();
  private em = new EventEmitter();
  private ws: WebSocket | null = null;
  private lastWsMsg = 0;
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;
  private reconnectDelay = 1000;
  private candleCache = new Map<string, { at: number; data: CandleDTO[] }>();

  constructor(
    private opts: { infoUrl: string; wsUrl: string },
    private clock: Clock,
    private log: Logger,
  ) {
    this.em.setMaxListeners(50);
  }

  get(symbol: string) {
    return this.prices.get(symbol);
  }
  ctx(symbol: string): MarketCtx {
    return this.ctxs.get(symbol) ?? { funding: null, prevDayPx: null };
  }
  onTick(cb: (symbols: string[]) => void) {
    this.em.on("tick", cb);
    return () => this.em.off("tick", cb);
  }

  start() {
    this.stopped = false;
    this.connect();
    void this.pollMids();
    void this.pollCtxs();
    this.timers.push(
      setInterval(() => {
        // REST fallback when the socket is down or silent for > 4s
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || Date.now() - this.lastWsMsg > 4000) void this.pollMids();
      }, 2000),
      setInterval(() => void this.pollCtxs(), 60_000),
    );
    for (const t of this.timers) t.unref();
  }

  stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.ws?.close();
    this.ws = null;
  }

  private applyMids(mids: Record<string, string>) {
    const now = this.clock.now();
    const syms: string[] = [];
    for (const [coin, v] of Object.entries(mids)) {
      const m = MARKET_BY_HLID[coin];
      if (!m) continue;
      try {
        this.prices.set(m.symbol, { mid: px(v), ts: now });
        syms.push(m.symbol);
      } catch {
        /* ignore malformed */
      }
    }
    if (syms.length) this.em.emit("tick", syms);
  }

  private connect() {
    if (this.stopped) return;
    try {
      const ws = new WebSocket(this.opts.wsUrl);
      this.ws = ws;
      ws.on("open", () => {
        this.reconnectDelay = 1000;
        for (const dex of MARKET_DEXES) {
          const subscription = dex ? { type: "allMids", dex } : { type: "allMids" };
          ws.send(JSON.stringify({ method: "subscribe", subscription }));
        }
        this.log.info("hyperliquid ws connected");
      });
      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { channel?: string; data?: { mids?: Record<string, string> } };
          if (msg.channel === "allMids" && msg.data?.mids) {
            this.lastWsMsg = Date.now();
            this.applyMids(msg.data.mids);
          }
        } catch {
          /* ignore */
        }
      });
      const retry = () => {
        if (this.ws === ws) this.ws = null;
        if (this.stopped) return;
        const d = this.reconnectDelay;
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30_000);
        setTimeout(() => this.connect(), d).unref();
      };
      ws.on("close", retry);
      ws.on("error", (err) => {
        this.log.warn({ err: String(err) }, "hyperliquid ws error");
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      });
      // keepalive
      const ping = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ method: "ping" }));
        else clearInterval(ping);
      }, 30_000);
      ping.unref();
    } catch (err) {
      this.log.warn({ err: String(err) }, "hyperliquid ws connect failed");
      setTimeout(() => this.connect(), this.reconnectDelay).unref();
    }
  }

  private async info<T>(body: unknown): Promise<T> {
    const res = await fetch(this.opts.infoUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`hyperliquid info ${res.status}`);
    return (await res.json()) as T;
  }

  private async pollMids() {
    await Promise.all(
      MARKET_DEXES.map(async (dex) => {
        try {
          const mids = await this.info<Record<string, string>>(dex ? { type: "allMids", dex } : { type: "allMids" });
          this.applyMids(mids);
        } catch (err) {
          this.log.debug({ err: String(err), dex }, "allMids poll failed");
        }
      }),
    );
  }

  private async pollCtxs() {
    await Promise.all(
      MARKET_DEXES.map(async (dex) => {
        try {
          const [meta, ctxs] = await this.info<[{ universe: { name: string }[] }, { funding?: string; prevDayPx?: string }[]]>(
            dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" },
          );
          meta.universe.forEach((u, i) => {
            const m = MARKET_BY_HLID[u.name] ?? (dex ? MARKET_BY_HLID[`${dex}:${u.name}`] : undefined);
            const c = ctxs[i];
            if (!m || !c) return;
            let prev: bigint | null = null;
            try {
              prev = c.prevDayPx ? px(c.prevDayPx) : null;
            } catch {
              prev = null;
            }
            this.ctxs.set(m.symbol, { funding: c.funding ?? null, prevDayPx: prev });
          });
        } catch (err) {
          this.log.debug({ err: String(err), dex }, "metaAndAssetCtxs poll failed");
        }
      }),
    );
  }

  async candles(symbol: string, interval: CandleInterval, limit: number): Promise<CandleDTO[]> {
    const m = MARKET_BY_SYMBOL[symbol];
    if (!m) return [];
    // one upstream fetch per (symbol, interval), max 1000 candles, sliced per request
    const key = `${symbol}:${interval}`;
    const hit = this.candleCache.get(key);
    const ttl = interval === "1m" ? 5_000 : 15_000;
    if (hit && Date.now() - hit.at < ttl) return hit.data.slice(-limit);
    const endTime = Date.now();
    const startTime = endTime - INTERVAL_MS[interval] * 1000;
    const raw = await this.info<{ t: number; o: string; h: string; l: string; c: string; v: string }[]>({
      type: "candleSnapshot",
      req: { coin: m.hlId, interval, startTime, endTime },
    });
    const data = raw.slice(-1000).map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }));
    this.candleCache.set(key, { at: Date.now(), data });
    return data.slice(-limit);
  }
}
