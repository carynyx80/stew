import { EventEmitter } from "node:events";
import type { Account, Order, Position, Prisma, PrismaClient } from "@prisma/client";
import {
  MARKET_BY_SYMBOL,
  abs,
  drawdownFloor,
  evaluateRules,
  max,
  min,
  mulBps,
  notional,
  parseFixed,
  pnl,
  px,
  sz,
  usd,
  utcDayKey,
  type AccountDTO,
  type AccountDetailDTO,
  type AccountKind,
  type AccountStatus,
  type BreachCode,
  type FillDTO,
  type OrderDTO,
  type OrderSide,
  type OrderStatus,
  type OrderType,
  type PlaceOrderBody,
  type PositionDTO,
  type RuleResult,
  type RuleState,
} from "@stewra/shared";
import type { z } from "zod";
import type { Config } from "../config.js";
import type { Clock } from "../lib/clock.js";
import { ApiError, badRequest, conflict, forbidden, notFound, unavailable } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { KeyedMutex, iso, newId, pnlFromJson, pnlToJson, s, sOrNull } from "../lib/util.js";
import { isStale, type PriceFeed } from "../prices/feed.js";
import type { SettingsService } from "../services/settings.js";

export type PlaceOrderInput = z.output<typeof PlaceOrderBody>;
type Tx = Prisma.TransactionClient;

export interface PosState {
  symbol: string;
  /** signed sz8 */
  size: bigint;
  entryPx: bigint;
  leverage: number;
  tp: bigint | null;
  sl: bigint | null;
  fundingPaid: bigint;
  openedAt: number;
}

export interface OrderState {
  id: string;
  accountId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: bigint;
  price: bigint | null;
  triggerPx: bigint | null;
  reduceOnly: boolean;
  leverage: number;
  tp: bigint | null;
  sl: bigint | null;
  status: OrderStatus;
  filledPx: bigint | null;
  rejectReason: string | null;
  createdAt: number;
}

export interface FillRec {
  id: string;
  accountId: string;
  orderId: string | null;
  symbol: string;
  side: OrderSide;
  size: bigint;
  price: bigint;
  fee: bigint;
  realizedPnl: bigint;
  reason: FillDTO["reason"];
  createdAt: number;
}

export interface AccState {
  id: string;
  userId: string;
  number: number;
  tierId: string;
  kind: AccountKind;
  phase: 1 | 2;
  status: AccountStatus;
  startingBalance: bigint;
  balance: bigint;
  realizedPnl: bigint;
  dayStartEquity: bigint;
  dayKey: string;
  highWaterMark: bigint;
  tradingDays: number;
  lastTradeDay: string | null;
  dailyPnl: Record<string, bigint>;
  scalpDay: string | null;
  scalpCount: number;
  failCode: BreachCode | null;
  failReason: string | null;
  failedAt: number | null;
  passedAt: number | null;
  fundedFromId: string | null;
  fundedAt: number | null;
  lastPayoutAt: number | null;
  profitWithdrawn: bigint;
  createdAt: number;
  positions: Map<string, PosState>;
  orders: Map<string, OrderState>;
  lastEmit: number;
}

export interface Calc {
  equity: bigint;
  unrealized: bigint;
  margin: bigint;
  /** any open position whose market feed is stale (or has no price) */
  stale: boolean;
}

const TRADABLE: AccountStatus[] = ["ACTIVE", "FUNDED"];
const sign = (v: bigint): 1 | -1 => (v < 0n ? -1 : 1);
const TEN_K = usd(10_000);
const NOTIONAL_DIV = 10n ** 10n;

export interface EngineDeps {
  prisma: PrismaClient;
  feed: PriceFeed;
  clock: Clock;
  settings: SettingsService;
  config: Config;
  log: Logger;
}

/**
 * Simulated trading engine. Hot state (active accounts, positions, open orders) lives in memory;
 * every mutation is written through to Postgres in a DB transaction (row-locked account) before
 * it is acknowledged. Per-account operations are serialized with a keyed mutex.
 */
export class Engine extends EventEmitter {
  readonly active = new Map<string, AccState>();
  private mutex = new KeyedMutex();
  private tickChain: Promise<void> = Promise.resolve();
  private lastFundingHour: number | null = null;

  constructor(private d: EngineDeps) {
    super();
    this.setMaxListeners(100);
  }

  private get rules() {
    return this.d.settings.rules;
  }
  private now() {
    return this.d.clock.now();
  }
  private today() {
    return utcDayKey(this.now());
  }

  withLock<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(accountId, fn);
  }

  // ---------------------------------------------------------------- loading

  async load() {
    const rows = await this.d.prisma.account.findMany({
      where: { status: { in: TRADABLE } },
      include: { positions: true, orders: { where: { status: "OPEN" } } },
    });
    this.active.clear();
    for (const r of rows) this.active.set(r.id, this.fromRow(r, r.positions, r.orders));
  }

  async reload(accountId: string) {
    const r = await this.d.prisma.account.findUnique({
      where: { id: accountId },
      include: { positions: true, orders: { where: { status: "OPEN" } } },
    });
    if (!r || !TRADABLE.includes(r.status)) {
      this.active.delete(accountId);
      return null;
    }
    const st = this.fromRow(r, r.positions, r.orders);
    this.active.set(r.id, st);
    return st;
  }

  fromRow(r: Account, positions: Position[] = [], orders: Order[] = []): AccState {
    return {
      id: r.id,
      userId: r.userId,
      number: r.number,
      tierId: r.tierId,
      kind: r.kind,
      phase: r.phase === 2 ? 2 : 1,
      status: r.status,
      startingBalance: r.startingBalance,
      balance: r.balance,
      realizedPnl: r.realizedPnl,
      dayStartEquity: r.dayStartEquity,
      dayKey: r.dayKey,
      highWaterMark: r.highWaterMark,
      tradingDays: r.tradingDays,
      lastTradeDay: r.lastTradeDay,
      dailyPnl: pnlFromJson(r.dailyPnl),
      scalpDay: r.scalpDay,
      scalpCount: r.scalpCount,
      failCode: (r.failCode as BreachCode | null) ?? null,
      failReason: r.failReason,
      failedAt: r.failedAt?.getTime() ?? null,
      passedAt: r.passedAt?.getTime() ?? null,
      fundedFromId: r.fundedFromId,
      fundedAt: r.fundedAt?.getTime() ?? null,
      lastPayoutAt: r.lastPayoutAt?.getTime() ?? null,
      profitWithdrawn: r.profitWithdrawn,
      createdAt: r.createdAt.getTime(),
      positions: new Map(
        positions.map((p) => [
          p.symbol,
          { symbol: p.symbol, size: p.size, entryPx: p.entryPx, leverage: p.leverage, tp: p.tp, sl: p.sl, fundingPaid: p.fundingPaid, openedAt: p.openedAt.getTime() },
        ]),
      ),
      orders: new Map(orders.map((o) => [o.id, orderFromRow(o)])),
      lastEmit: 0,
    };
  }

  /** Register a freshly created (already persisted) account. */
  async addAccount(accountId: string) {
    await this.reload(accountId);
    const st = this.active.get(accountId);
    if (st) this.emitAccount(st);
  }

  get(accountId: string) {
    return this.active.get(accountId);
  }

  // ---------------------------------------------------------------- pricing helpers

  mark(symbol: string): bigint | null {
    return this.d.feed.get(symbol)?.mid ?? null;
  }
  stale(symbol: string) {
    return isStale(this.d.feed, this.d.clock, symbol);
  }

  /** Fill price: mid ± (spread + size-based slippage). */
  fillPrice(mid: bigint, side: OrderSide, size: bigint): bigint {
    const n = notional(mid, size);
    const r = this.rules;
    const microBps = BigInt(r.spreadBps) * 1_000_000n + (BigInt(r.slippageBpsPer10k) * n * 1_000_000n) / TEN_K;
    const adj = (mid * microBps) / (10_000n * 1_000_000n);
    return side === "buy" ? mid + adj : mid - adj;
  }

  calc(acc: AccState): Calc {
    let unrealized = 0n;
    let margin = 0n;
    let stale = false;
    for (const p of acc.positions.values()) {
      const m = this.mark(p.symbol);
      if (m === null || this.stale(p.symbol)) stale = true;
      const mk = m ?? p.entryPx;
      unrealized += pnl(p.entryPx, mk, p.size, sign(p.size));
      margin += notional(mk, p.size) / BigInt(Math.max(1, p.leverage));
    }
    return { equity: acc.balance + unrealized, unrealized, margin, stale };
  }

  ruleState(acc: AccState, equity: bigint): RuleState {
    return {
      kind: acc.kind,
      phase: acc.phase,
      startingBalance: acc.startingBalance,
      equity,
      dayStartEquity: acc.dayStartEquity,
      highWaterMark: max(acc.highWaterMark, equity),
      tradingDays: acc.tradingDays,
      dailyPnl: acc.dailyPnl,
      hasOpenPositions: acc.positions.size > 0,
    };
  }

  evaluate(acc: AccState, equity?: bigint): RuleResult {
    const eq = equity ?? this.calc(acc).equity;
    return evaluateRules(this.ruleState(acc, eq), this.rules);
  }

  // ---------------------------------------------------------------- user operations

  private assertOwner(accountId: string, userId: string): AccState {
    const acc = this.active.get(accountId);
    if (!acc || acc.userId !== userId) throw notFound("Account not found or not active");
    return acc;
  }

  async placeOrder(accountId: string, userId: string, body: PlaceOrderInput): Promise<OrderDTO> {
    this.assertOwner(accountId, userId);
    return this.withLock(accountId, async () => {
      const acc = this.assertOwner(accountId, userId);
      if (!TRADABLE.includes(acc.status)) throw conflict("Account is not active");
      const m = MARKET_BY_SYMBOL[body.symbol];
      if (!m) throw badRequest(`Unknown market ${body.symbol}`);
      let size = sz(body.size);
      const minSize = sz(m.minSize);
      const step = sz(m.sizeStep);
      if (size < minSize) throw badRequest(`Minimum size for ${m.symbol} is ${m.minSize}`);
      if (step > 0n && size % step !== 0n) throw badRequest(`Size must be a multiple of ${m.sizeStep}`);
      const leverage = body.leverage ?? m.maxLeverage;
      if (leverage > m.maxLeverage) throw badRequest(`Max leverage for ${m.symbol} is ${m.maxLeverage}x`);
      const side = body.side;
      const dir = side === "buy" ? 1n : -1n;
      const pos = acc.positions.get(m.symbol);
      const stale = this.stale(m.symbol);
      const now = this.now();

      if (body.reduceOnly) {
        if (!pos || (pos.size > 0n ? 1n : -1n) === dir) throw badRequest("Reduce-only order would not reduce a position");
        size = min(size, abs(pos.size));
      } else {
        if (stale) throw conflict(`${m.symbol} price feed is stale: market is close-only`, "MARKET_STALE");
        if (this.d.settings.pauses.trading) throw unavailable("Trading is paused", "TRADING_PAUSED");
        const r = this.rules;
        if (acc.scalpDay === this.today() && acc.scalpCount >= r.maxScalpTradesPerDay)
          throw conflict(`Too many trades held under ${r.minHoldSeconds}s today (limit ${r.maxScalpTradesPerDay})`, "SCALP_LIMIT");
        if (r.hedgeDetectionEnabled) {
          for (const other of this.active.values()) {
            if (other.id === acc.id || other.userId !== acc.userId) continue;
            const op = other.positions.get(m.symbol);
            if (op && (op.size > 0n ? 1n : -1n) === -dir) {
              await this.audit("hedge_rejected", { accountId: acc.id, otherAccountId: other.id, symbol: m.symbol, side }, userId);
              this.d.log.warn({ accountId: acc.id, other: other.id, symbol: m.symbol }, "cross-account hedge rejected");
              throw conflict(`Cross-account hedging is not allowed: account #${other.number} holds an opposite ${m.symbol} position`, "HEDGING");
            }
          }
        }
      }
      if (this.mark(m.symbol) === null) throw conflict(`No price available for ${m.symbol}`, "NO_PRICE");

      const order: OrderState = {
        id: newId(),
        accountId: acc.id,
        symbol: m.symbol,
        side,
        type: body.type,
        size,
        price: body.price ? px(body.price) : null,
        triggerPx: body.triggerPx ? px(body.triggerPx) : null,
        reduceOnly: body.reduceOnly,
        leverage,
        tp: body.tp ? px(body.tp) : null,
        sl: body.sl ? px(body.sl) : null,
        status: "OPEN",
        filledPx: null,
        rejectReason: null,
        createdAt: now,
      };

      const mid = this.mark(m.symbol)!;
      const execPx = this.triggerExecPrice(order, mid, true);
      if (execPx === null) {
        // resting order: pre-check risk at the reference price
        if (!order.reduceOnly) {
          const ref = order.price ?? order.triggerPx ?? mid;
          const err = this.riskCheck(acc, order.symbol, (pos?.size ?? 0n) + dir * size, ref, leverage);
          if (err) throw badRequest(err, "RISK");
        }
        acc.orders.set(order.id, order);
        await this.persistOrReload(acc, { orders: [order] });
        this.emitAccount(acc);
        return orderDTO(order);
      }
      if (!order.reduceOnly) {
        const err = this.riskCheck(acc, order.symbol, (pos?.size ?? 0n) + dir * size, execPx, leverage);
        if (err) throw badRequest(err, "RISK");
      }
      const fill = this.execFill(acc, { symbol: order.symbol, side, size, price: execPx, leverage, reason: "order", orderId: order.id });
      order.status = "FILLED";
      order.filledPx = execPx;
      this.attachTpSl(acc, order);
      await this.persistOrReload(acc, { orders: [order], fills: [fill], snapshot: true });
      await this.afterFills(acc);
      this.emitAccount(acc);
      return orderDTO(order);
    });
  }

  async cancelOrder(accountId: string, userId: string, orderId: string): Promise<OrderDTO> {
    this.assertOwner(accountId, userId);
    return this.withLock(accountId, async () => {
      const acc = this.assertOwner(accountId, userId);
      const o = acc.orders.get(orderId);
      if (!o) throw notFound("Open order not found");
      o.status = "CANCELLED";
      acc.orders.delete(orderId);
      await this.persistOrReload(acc, { orders: [o] });
      this.emitAccount(acc);
      return orderDTO(o);
    });
  }

  async closePosition(accountId: string, userId: string, symbol: string): Promise<FillDTO> {
    this.assertOwner(accountId, userId);
    return this.withLock(accountId, async () => {
      const acc = this.assertOwner(accountId, userId);
      const pos = acc.positions.get(symbol);
      if (!pos) throw notFound("No open position for this symbol");
      const mid = this.mark(symbol);
      if (mid === null) throw conflict(`No price available for ${symbol}`, "NO_PRICE");
      const side: OrderSide = pos.size > 0n ? "sell" : "buy";
      const size = abs(pos.size);
      const price = this.fillPrice(mid, side, size);
      const order: OrderState = {
        id: newId(),
        accountId: acc.id,
        symbol,
        side,
        type: "market",
        size,
        price: null,
        triggerPx: null,
        reduceOnly: true,
        leverage: pos.leverage,
        tp: null,
        sl: null,
        status: "FILLED",
        filledPx: price,
        rejectReason: null,
        createdAt: this.now(),
      };
      const fill = this.execFill(acc, { symbol, side, size, price, leverage: pos.leverage, reason: "order", orderId: order.id });
      await this.persistOrReload(acc, { orders: [order], fills: [fill], snapshot: true });
      await this.afterFills(acc);
      this.emitAccount(acc);
      return fillDTO(fill);
    });
  }

  async setTpSl(accountId: string, userId: string, symbol: string, tp: string | null | undefined, sl: string | null | undefined): Promise<PositionDTO> {
    this.assertOwner(accountId, userId);
    return this.withLock(accountId, async () => {
      const acc = this.assertOwner(accountId, userId);
      const pos = acc.positions.get(symbol);
      if (!pos) throw notFound("No open position for this symbol");
      const mid = this.mark(symbol);
      const tpPx = tp === undefined ? pos.tp : tp === null ? null : px(tp);
      const slPx = sl === undefined ? pos.sl : sl === null ? null : px(sl);
      if (mid !== null) {
        const long = pos.size > 0n;
        if (tpPx !== null && (long ? tpPx <= mid : tpPx >= mid)) throw badRequest("Take-profit must be beyond the current price");
        if (slPx !== null && (long ? slPx >= mid : slPx <= mid)) throw badRequest("Stop-loss must be on the losing side of the current price");
      }
      pos.tp = tpPx;
      pos.sl = slPx;
      await this.persistOrReload(acc, {});
      this.emitAccount(acc);
      return this.positionDTO(acc, pos, this.calc(acc).equity);
    });
  }

  // ---------------------------------------------------------------- core mechanics

  /** Execution price if the order should execute now (null = rest). */
  private triggerExecPrice(o: OrderState, mid: bigint, atPlacement: boolean): bigint | null {
    const buy = o.side === "buy";
    switch (o.type) {
      case "market":
        return this.fillPrice(mid, o.side, o.size);
      case "limit": {
        const p = o.price!;
        const fp = this.fillPrice(mid, o.side, o.size);
        if (atPlacement) {
          // marketable limit executes immediately at the (better or equal) fill price
          if (buy ? fp <= p : fp >= p) return fp;
          return null;
        }
        if (buy ? mid <= p : mid >= p) return buy ? min(p, fp) : max(p, fp);
        return null;
      }
      case "stop": {
        const t = o.triggerPx!;
        if (buy ? mid >= t : mid <= t) return this.fillPrice(mid, o.side, o.size);
        return null;
      }
      case "take_profit": {
        const t = o.triggerPx!;
        if (buy ? mid <= t : mid >= t) return this.fillPrice(mid, o.side, o.size);
        return null;
      }
    }
  }

  /** Returns an error string if increasing exposure to `newSize` would breach leverage / margin limits. */
  riskCheck(acc: AccState, symbol: string, newSize: bigint, price: bigint, leverage: number): string | null {
    const cur = acc.positions.get(symbol)?.size ?? 0n;
    if (abs(newSize) <= abs(cur)) return null; // reducing or same: always allowed
    const m = MARKET_BY_SYMBOL[symbol]!;
    const { equity } = this.calc(acc);
    if (equity <= 0n) return "Account equity is not positive";
    let total = 0n;
    let margin = 0n;
    for (const p of acc.positions.values()) {
      if (p.symbol === symbol) continue;
      const mk = this.mark(p.symbol) ?? p.entryPx;
      const n = notional(mk, p.size);
      total += n;
      margin += n / BigInt(Math.max(1, p.leverage));
    }
    const n = notional(price, newSize);
    total += n;
    margin += n / BigInt(leverage);
    if (total > equity * BigInt(m.maxLeverage)) return `Order would take account leverage above ${m.maxLeverage}x for ${symbol}`;
    if (margin > equity) return "Insufficient margin for this order";
    return null;
  }

  private attachTpSl(acc: AccState, o: OrderState) {
    if (o.tp === null && o.sl === null) return;
    const pos = acc.positions.get(o.symbol);
    if (!pos) return;
    const dir = o.side === "buy" ? 1n : -1n;
    if ((pos.size > 0n ? 1n : -1n) !== dir) return;
    if (o.tp !== null) pos.tp = o.tp;
    if (o.sl !== null) pos.sl = o.sl;
  }

  /** Apply a fill to the in-memory account (netting, realized PnL, trading days, scalp counter). */
  execFill(
    acc: AccState,
    p: { symbol: string; side: OrderSide; size: bigint; price: bigint; leverage: number; reason: FillDTO["reason"]; orderId: string | null },
  ): FillRec {
    const now = this.now();
    const today = utcDayKey(now);
    const signed = p.side === "buy" ? p.size : -p.size;
    const pos = acc.positions.get(p.symbol);
    let realized = 0n;
    let closedQty = 0n;
    if (!pos) {
      acc.positions.set(p.symbol, { symbol: p.symbol, size: signed, entryPx: p.price, leverage: p.leverage, tp: null, sl: null, fundingPaid: 0n, openedAt: now });
    } else if (sign(pos.size) === sign(signed)) {
      const oldAbs = abs(pos.size);
      const newAbs = oldAbs + p.size;
      pos.entryPx = (oldAbs * pos.entryPx + p.size * p.price) / newAbs;
      pos.size += signed;
      pos.leverage = p.leverage;
    } else {
      const oldAbs = abs(pos.size);
      closedQty = min(oldAbs, p.size);
      realized = pnl(pos.entryPx, p.price, closedQty, sign(pos.size));
      const heldMs = now - pos.openedAt;
      if (heldMs < this.rules.minHoldSeconds * 1000) {
        if (acc.scalpDay !== today) {
          acc.scalpDay = today;
          acc.scalpCount = 0;
        }
        acc.scalpCount += 1;
      }
      if (oldAbs > p.size) {
        pos.size += signed;
      } else if (oldAbs === p.size) {
        acc.positions.delete(p.symbol);
      } else {
        const rest = p.size - oldAbs;
        acc.positions.set(p.symbol, {
          symbol: p.symbol,
          size: signed > 0n ? rest : -rest,
          entryPx: p.price,
          leverage: p.leverage,
          tp: null,
          sl: null,
          fundingPaid: 0n,
          openedAt: now,
        });
      }
    }
    const fee = mulBps(notional(p.price, p.size), this.d.config.tradingFeeBps);
    acc.balance += realized - fee;
    acc.realizedPnl += realized;
    if (acc.lastTradeDay !== today) {
      acc.tradingDays += 1;
      acc.lastTradeDay = today;
    }
    if (acc.dayKey === today) {
      const eq = this.calc(acc).equity;
      acc.dailyPnl[today] = eq - acc.dayStartEquity;
    }
    return {
      id: newId(),
      accountId: acc.id,
      orderId: p.orderId,
      symbol: p.symbol,
      side: p.side,
      size: p.size,
      price: p.price,
      fee,
      realizedPnl: realized,
      reason: p.reason,
      createdAt: now,
    };
  }

  /** After fills: evaluate rules (breach -> fail, pass -> next stage). Caller holds the lock. */
  private async afterFills(acc: AccState) {
    if (!this.active.has(acc.id)) return;
    const c = this.calc(acc);
    if (c.stale) return; // never evaluate against stale prices
    acc.highWaterMark = max(acc.highWaterMark, c.equity);
    const r = this.evaluate(acc, c.equity);
    if (r.breach) {
      await this.failInternal(acc, r.breach.code, r.breach.reason);
      return;
    }
    if (r.passed && acc.kind === "CHALLENGE" && acc.positions.size === 0) await this.passInternal(acc);
  }

  private updateDaily(acc: AccState, equity: bigint) {
    if (acc.positions.size > 0 || acc.lastTradeDay === acc.dayKey) acc.dailyPnl[acc.dayKey] = equity - acc.dayStartEquity;
  }

  /** 00:00 UTC rollover. Returns true if rolled. */
  private rollover(acc: AccState): boolean {
    const today = this.today();
    if (acc.dayKey === today) return false;
    const eq = this.calc(acc).equity;
    this.updateDaily(acc, eq);
    acc.dayKey = today;
    acc.dayStartEquity = eq;
    return true;
  }

  // ---------------------------------------------------------------- tick loop

  /** Process all active accounts against the latest prices. Serialized; safe to call often. */
  tick(): Promise<void> {
    this.tickChain = this.tickChain.then(() => this.runTick()).catch((err) => this.d.log.error({ err }, "tick failed"));
    return this.tickChain;
  }

  private async runTick() {
    for (const acc of [...this.active.values()]) {
      try {
        await this.withLock(acc.id, () => this.processAccount(acc));
      } catch (err) {
        this.d.log.error({ err, accountId: acc.id }, "account tick failed");
      }
    }
  }

  private async processAccount(acc: AccState) {
    if (this.active.get(acc.id) !== acc) return;
    let changed = this.rollover(acc);
    const orders: OrderState[] = [];
    const fills: FillRec[] = [];

    // resting orders
    for (const o of [...acc.orders.values()]) {
      if (this.stale(o.symbol)) continue;
      const mid = this.mark(o.symbol);
      if (mid === null) continue;
      const execPx = this.triggerExecPrice(o, mid, false);
      if (execPx === null) continue;
      const pos = acc.positions.get(o.symbol);
      const dir = o.side === "buy" ? 1n : -1n;
      let size = o.size;
      if (o.reduceOnly) {
        if (!pos || (pos.size > 0n ? 1n : -1n) === dir) {
          o.status = "CANCELLED";
          o.rejectReason = "Nothing to reduce";
          acc.orders.delete(o.id);
          orders.push(o);
          continue;
        }
        size = min(size, abs(pos.size));
      } else {
        const err = this.riskCheck(acc, o.symbol, (pos?.size ?? 0n) + dir * size, execPx, o.leverage);
        if (err) {
          o.status = "REJECTED";
          o.rejectReason = err;
          acc.orders.delete(o.id);
          orders.push(o);
          continue;
        }
      }
      fills.push(this.execFill(acc, { symbol: o.symbol, side: o.side, size, price: execPx, leverage: o.leverage, reason: "order", orderId: o.id }));
      o.status = "FILLED";
      o.filledPx = execPx;
      o.size = size;
      acc.orders.delete(o.id);
      this.attachTpSl(acc, o);
      orders.push(o);
    }

    // position TP / SL
    for (const p of [...acc.positions.values()]) {
      if (p.tp === null && p.sl === null) continue;
      if (this.stale(p.symbol)) continue;
      const mid = this.mark(p.symbol);
      if (mid === null) continue;
      const long = p.size > 0n;
      let reason: "tp" | "sl" | null = null;
      if (p.tp !== null && (long ? mid >= p.tp : mid <= p.tp)) reason = "tp";
      else if (p.sl !== null && (long ? mid <= p.sl : mid >= p.sl)) reason = "sl";
      if (!reason) continue;
      const side: OrderSide = long ? "sell" : "buy";
      const size = abs(p.size);
      fills.push(this.execFill(acc, { symbol: p.symbol, side, size, price: this.fillPrice(mid, side, size), leverage: p.leverage, reason, orderId: null }));
    }

    if (fills.length || orders.length || changed) {
      await this.persistOrReload(acc, { orders, fills, snapshot: fills.length > 0 });
      changed = true;
    }

    const c = this.calc(acc);
    if (!c.stale) {
      acc.highWaterMark = max(acc.highWaterMark, c.equity);
      this.updateDaily(acc, c.equity);
      const r = this.evaluate(acc, c.equity);
      if (r.breach) {
        await this.failInternal(acc, r.breach.code, r.breach.reason);
        return;
      }
      if (fills.length && r.passed && acc.kind === "CHALLENGE" && acc.positions.size === 0) {
        await this.passInternal(acc);
        return;
      }
    }
    const now = Date.now();
    if (changed || (acc.positions.size > 0 && now - acc.lastEmit > 1000)) this.emitAccount(acc);
  }

  // ---------------------------------------------------------------- funding

  /** Apply hourly funding once per UTC hour (call periodically). */
  async maybeApplyFunding() {
    const hour = Math.floor(this.now() / 3_600_000);
    if (this.lastFundingHour === null) {
      this.lastFundingHour = hour;
      return;
    }
    if (hour === this.lastFundingHour) return;
    this.lastFundingHour = hour;
    await this.applyFunding();
  }

  /** Funding payment = notional * hourly rate; longs pay positive rates, shorts receive. */
  async applyFunding() {
    for (const acc of [...this.active.values()]) {
      if (acc.positions.size === 0) continue;
      await this.withLock(acc.id, async () => {
        if (this.active.get(acc.id) !== acc) return;
        let changed = false;
        for (const p of acc.positions.values()) {
          const rate = this.d.feed.ctx(p.symbol).funding;
          const mid = this.mark(p.symbol);
          if (!rate || mid === null || this.stale(p.symbol)) continue;
          let r12: bigint;
          try {
            r12 = parseFixed(rate, 12);
          } catch {
            continue;
          }
          const payment = (notional(mid, p.size) * r12) / 10n ** 12n;
          if (payment === 0n) continue;
          const paid = p.size > 0n ? payment : -payment;
          acc.balance -= paid;
          p.fundingPaid += paid;
          changed = true;
        }
        if (changed) {
          await this.persistOrReload(acc, {});
          await this.afterFills(acc);
        }
      });
    }
  }

  // ---------------------------------------------------------------- state transitions

  async failAccount(accountId: string, code: BreachCode, reason: string) {
    return this.withLock(accountId, async () => {
      const acc = this.active.get(accountId);
      if (!acc) return;
      await this.failInternal(acc, code, reason);
    });
  }

  private async failInternal(acc: AccState, code: BreachCode, reason: string) {
    const fills: FillRec[] = [];
    for (const p of [...acc.positions.values()]) {
      const price = this.mark(p.symbol) ?? p.entryPx;
      const side: OrderSide = p.size > 0n ? "sell" : "buy";
      fills.push(this.execFill(acc, { symbol: p.symbol, side, size: abs(p.size), price, leverage: p.leverage, reason: code === "ADMIN_BAN" ? "admin" : "breach", orderId: null }));
    }
    const orders = [...acc.orders.values()].map((o) => ({ ...o, status: "CANCELLED" as OrderStatus, rejectReason: "Account failed" }));
    acc.orders.clear();
    acc.status = "FAILED";
    acc.failCode = code;
    acc.failReason = reason;
    acc.failedAt = this.now();
    await this.persistOrReload(acc, { orders, fills, snapshot: true });
    this.active.delete(acc.id);
    await this.audit("account_failed", { accountId: acc.id, code, reason }, null);
    this.d.log.info({ accountId: acc.id, code }, "account failed");
    this.emitAccount(acc, true);
    this.emit("status", acc);
  }

  private async passInternal(acc: AccState) {
    const now = this.now();
    const nextPhase2 = acc.kind === "CHALLENGE" && acc.phase === 1 && this.rules.phase2Enabled;
    acc.status = "PASSED";
    acc.passedAt = now;
    const newId_ = newId();
    const today = utcDayKey(now);
    await this.d.prisma.$transaction(async (tx) => {
      await this.persistTx(tx, acc, {});
      await tx.account.create({
        data: {
          id: newId_,
          userId: acc.userId,
          tierId: acc.tierId,
          kind: nextPhase2 ? "CHALLENGE" : "FUNDED",
          phase: nextPhase2 ? 2 : 1,
          status: nextPhase2 ? "ACTIVE" : "FUNDED",
          startingBalance: acc.startingBalance,
          balance: acc.startingBalance,
          dayStartEquity: acc.startingBalance,
          dayKey: today,
          highWaterMark: acc.startingBalance,
          fundedFromId: acc.id,
          fundedAt: nextPhase2 ? null : new Date(now),
          createdAt: new Date(now),
        },
      });
      await tx.auditLog.create({ data: { action: nextPhase2 ? "challenge_phase1_passed" : "challenge_passed", data: { accountId: acc.id, next: newId_ } } });
    });
    this.active.delete(acc.id);
    this.emitAccount(acc, true);
    this.emit("status", acc);
    await this.reload(newId_);
    const n = this.active.get(newId_);
    if (n) this.emitAccount(n, true);
    this.d.log.info({ accountId: acc.id, next: newId_, funded: !nextPhase2 }, "challenge passed");
  }

  /**
   * Reset a funded account after a profit withdrawal (inside the caller's DB transaction and lock):
   * balance back to the starting balance, fresh day / HWM / consistency window.
   */
  async applyPayoutReset(tx: Tx, acc: AccState, gross: bigint) {
    acc.balance -= gross;
    acc.profitWithdrawn += gross;
    acc.lastPayoutAt = this.now();
    acc.dayStartEquity = acc.balance;
    acc.highWaterMark = acc.balance;
    acc.dailyPnl = {};
    await this.persistTx(tx, acc, { snapshot: true });
  }

  /** Restore withdrawn profit (payout rejected / failed). Caller holds lock & tx. */
  async applyPayoutRestore(tx: Tx, accountId: string, gross: bigint) {
    const acc = this.active.get(accountId);
    if (acc) {
      acc.balance += gross;
      acc.profitWithdrawn -= gross;
      await this.persistTx(tx, acc, {});
    } else {
      await tx.account.update({ where: { id: accountId }, data: { balance: { increment: gross }, profitWithdrawn: { decrement: gross } } });
    }
  }

  // ---------------------------------------------------------------- persistence

  private async persistOrReload(acc: AccState, extra: { orders?: OrderState[]; fills?: FillRec[]; snapshot?: boolean }) {
    try {
      await this.d.prisma.$transaction((tx) => this.persistTx(tx, acc, extra));
    } catch (err) {
      this.d.log.error({ err, accountId: acc.id }, "persist failed; reloading account from DB");
      await this.reload(acc.id);
      throw new ApiError(500, "PERSIST_FAILED", "Could not save the change, please retry");
    }
  }

  async persistTx(tx: Tx, acc: AccState, extra: { orders?: OrderState[]; fills?: FillRec[]; snapshot?: boolean }) {
    await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${acc.id} FOR UPDATE`;
    await tx.account.update({
      where: { id: acc.id },
      data: {
        status: acc.status,
        balance: acc.balance,
        realizedPnl: acc.realizedPnl,
        dayStartEquity: acc.dayStartEquity,
        dayKey: acc.dayKey,
        highWaterMark: acc.highWaterMark,
        tradingDays: acc.tradingDays,
        lastTradeDay: acc.lastTradeDay,
        dailyPnl: pnlToJson(acc.dailyPnl),
        scalpDay: acc.scalpDay,
        scalpCount: acc.scalpCount,
        failCode: acc.failCode,
        failReason: acc.failReason,
        failedAt: acc.failedAt ? new Date(acc.failedAt) : null,
        passedAt: acc.passedAt ? new Date(acc.passedAt) : null,
        lastPayoutAt: acc.lastPayoutAt ? new Date(acc.lastPayoutAt) : null,
        profitWithdrawn: acc.profitWithdrawn,
      },
    });
    const syms = [...acc.positions.keys()];
    await tx.position.deleteMany({ where: { accountId: acc.id, symbol: { notIn: syms } } });
    for (const p of acc.positions.values()) {
      const data = { size: p.size, entryPx: p.entryPx, leverage: p.leverage, tp: p.tp, sl: p.sl, fundingPaid: p.fundingPaid, openedAt: new Date(p.openedAt) };
      await tx.position.upsert({
        where: { accountId_symbol: { accountId: acc.id, symbol: p.symbol } },
        create: { accountId: acc.id, symbol: p.symbol, ...data },
        update: data,
      });
    }
    for (const o of extra.orders ?? []) {
      const data = {
        status: o.status,
        filledPx: o.filledPx,
        rejectReason: o.rejectReason,
        size: o.size,
      };
      await tx.order.upsert({
        where: { id: o.id },
        create: {
          id: o.id,
          accountId: acc.id,
          symbol: o.symbol,
          side: o.side,
          type: o.type,
          price: o.price,
          triggerPx: o.triggerPx,
          reduceOnly: o.reduceOnly,
          leverage: o.leverage,
          tp: o.tp,
          sl: o.sl,
          createdAt: new Date(o.createdAt),
          ...data,
        },
        update: data,
      });
    }
    if (extra.fills?.length) {
      await tx.fill.createMany({
        data: extra.fills.map((f) => ({
          id: f.id,
          accountId: acc.id,
          orderId: f.orderId,
          symbol: f.symbol,
          side: f.side,
          size: f.size,
          price: f.price,
          fee: f.fee,
          realizedPnl: f.realizedPnl,
          reason: f.reason,
          createdAt: new Date(f.createdAt),
        })),
      });
    }
    if (extra.snapshot) {
      await tx.equitySnapshot.create({ data: { accountId: acc.id, equity: this.calc(acc).equity, t: new Date(this.now()) } });
    }
  }

  /** Periodic: persist scalar state (HWM, daily pnl) and an equity point for every active account. */
  async snapshotAll() {
    for (const acc of [...this.active.values()]) {
      await this.withLock(acc.id, async () => {
        if (this.active.get(acc.id) !== acc) return;
        try {
          await this.d.prisma.$transaction((tx) => this.persistTx(tx, acc, { snapshot: true }));
        } catch (err) {
          this.d.log.error({ err, accountId: acc.id }, "snapshot failed");
        }
      });
    }
  }

  private async audit(action: string, data: Record<string, unknown>, actor: string | null) {
    try {
      await this.d.prisma.auditLog.create({ data: { action, data: data as object, actor } });
    } catch (err) {
      this.d.log.error({ err }, "audit write failed");
    }
  }

  private emitAccount(acc: AccState, force = false) {
    acc.lastEmit = Date.now();
    this.emit("account", { accountId: acc.id, userId: acc.userId, force });
  }

  // ---------------------------------------------------------------- DTOs

  positionDTO(acc: AccState, p: PosState, equity: bigint): PositionDTO {
    const mk = this.mark(p.symbol);
    const mkOr = mk ?? p.entryPx;
    const upnl = pnl(p.entryPx, mkOr, p.size, sign(p.size));
    // simulated "liquidation" = price at which the account breaches its tightest loss limit
    const st = this.ruleState(acc, equity);
    const dailyFloor = acc.dayStartEquity - mulBps(acc.startingBalance, this.rules.maxDailyLossBps);
    const floorEq = max(drawdownFloor(st, this.rules), dailyFloor);
    let liq: bigint | null = null;
    if (p.size !== 0n) {
      const l = mkOr + ((floorEq - equity) * NOTIONAL_DIV) / p.size;
      liq = l > 0n ? l : null;
    }
    return {
      symbol: p.symbol,
      side: p.size > 0n ? "long" : "short",
      size: s(abs(p.size)),
      entryPx: s(p.entryPx),
      markPx: sOrNull(mk),
      liqPx: sOrNull(liq),
      leverage: p.leverage,
      margin: s(notional(mkOr, p.size) / BigInt(Math.max(1, p.leverage))),
      unrealizedPnl: s(upnl),
      fundingPaid: s(p.fundingPaid),
      tp: sOrNull(p.tp),
      sl: sOrNull(p.sl),
      openedAt: new Date(p.openedAt).toISOString(),
    };
  }

  accountDTO(acc: AccState): AccountDTO {
    const live = this.active.get(acc.id) === acc;
    const c = live ? this.calc(acc) : { equity: acc.balance, unrealized: 0n, margin: 0n, stale: false };
    const r = this.evaluate(acc, c.equity);
    const m = r.metrics;
    return {
      id: acc.id,
      number: acc.number,
      tierId: acc.tierId,
      kind: acc.kind,
      phase: acc.phase,
      status: acc.status,
      startingBalance: s(acc.startingBalance),
      balance: s(acc.balance),
      equity: s(c.equity),
      unrealizedPnl: s(c.unrealized),
      realizedPnl: s(acc.realizedPnl),
      marginUsed: s(c.margin),
      metrics: {
        profit: s(m.profit),
        profitTarget: s(m.profitTarget),
        profitProgressBps: m.profitProgressBps,
        dailyLoss: s(m.dailyLoss),
        dailyLossLimit: s(m.dailyLossLimit),
        dailyLossLeft: s(m.dailyLossLeft),
        drawdown: s(m.drawdown),
        drawdownLimit: s(m.drawdownLimit),
        drawdownLeft: s(m.drawdownLeft),
        drawdownFloor: s(m.drawdownFloor),
        tradingDays: m.tradingDays,
        minTradingDays: m.minTradingDays,
        consistencyOk: m.consistencyOk,
        bestDayShareBps: m.bestDayShareBps,
        pending: acc.status === "ACTIVE" ? r.pending : [],
      },
      failReason: acc.failReason,
      failCode: acc.failCode,
      failedAt: acc.failedAt ? new Date(acc.failedAt).toISOString() : null,
      passedAt: acc.passedAt ? new Date(acc.passedAt).toISOString() : null,
      fundedFromId: acc.fundedFromId,
      createdAt: new Date(acc.createdAt).toISOString(),
    };
  }

  /** State for any account: live memory state if active, otherwise from the DB row. */
  async stateFor(accountId: string): Promise<AccState | null> {
    const live = this.active.get(accountId);
    if (live) return live;
    const row = await this.d.prisma.account.findUnique({ where: { id: accountId } });
    return row ? this.fromRow(row) : null;
  }

  async listForUser(userId: string): Promise<AccountDTO[]> {
    const rows = await this.d.prisma.account.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
    return rows.map((r) => this.accountDTO(this.active.get(r.id) ?? this.fromRow(r)));
  }

  /** Full detail; ownership enforced (404 for someone else's account). */
  async detail(accountId: string, userId: string): Promise<AccountDetailDTO> {
    const acc = await this.stateFor(accountId);
    if (!acc || acc.userId !== userId) throw notFound("Account not found");
    return this.detailFor(acc);
  }

  async detailFor(acc: AccState): Promise<AccountDetailDTO> {
    const [orders, fills, snaps] = await Promise.all([
      this.d.prisma.order.findMany({ where: { accountId: acc.id }, orderBy: { createdAt: "desc" }, take: 100 }),
      this.d.prisma.fill.findMany({ where: { accountId: acc.id }, orderBy: { createdAt: "desc" }, take: 200 }),
      this.d.prisma.equitySnapshot.findMany({ where: { accountId: acc.id }, orderBy: { t: "desc" }, take: 500 }),
    ]);
    const base = this.accountDTO(acc);
    const eq = BigInt(base.equity);
    const live = this.active.get(acc.id) === acc;
    const orderDTOs = [
      ...[...acc.orders.values()].map(orderDTO),
      ...orders.filter((o) => !(live && o.status === "OPEN")).map((o) => orderDTO(orderFromRow(o))),
    ];
    return {
      ...base,
      positions: [...acc.positions.values()].map((p) => this.positionDTO(acc, p, eq)),
      orders: orderDTOs,
      fills: fills.map((f) =>
        fillDTO({
          id: f.id,
          accountId: f.accountId,
          orderId: f.orderId,
          symbol: f.symbol,
          side: f.side,
          size: f.size,
          price: f.price,
          fee: f.fee,
          realizedPnl: f.realizedPnl,
          reason: f.reason as FillDTO["reason"],
          createdAt: f.createdAt.getTime(),
        }),
      ),
      equityHistory: snaps.reverse().map((x) => ({ t: x.t.getTime(), equity: s(x.equity) })),
    };
  }

  /** Assert a user may use the account (banned users cannot trade). */
  assertUserCanTrade(isBanned: boolean) {
    if (isBanned) throw forbidden("This wallet is banned");
  }
}

export function orderFromRow(o: Order): OrderState {
  return {
    id: o.id,
    accountId: o.accountId,
    symbol: o.symbol,
    side: o.side,
    type: o.type,
    size: o.size,
    price: o.price,
    triggerPx: o.triggerPx,
    reduceOnly: o.reduceOnly,
    leverage: o.leverage,
    tp: o.tp,
    sl: o.sl,
    status: o.status,
    filledPx: o.filledPx,
    rejectReason: o.rejectReason,
    createdAt: o.createdAt.getTime(),
  };
}

export function orderDTO(o: OrderState): OrderDTO {
  return {
    id: o.id,
    symbol: o.symbol,
    side: o.side,
    type: o.type,
    size: s(o.size),
    price: sOrNull(o.price),
    triggerPx: sOrNull(o.triggerPx),
    reduceOnly: o.reduceOnly,
    status: o.status,
    filledPx: sOrNull(o.filledPx),
    rejectReason: o.rejectReason,
    createdAt: new Date(o.createdAt).toISOString(),
  };
}

export function fillDTO(f: FillRec): FillDTO {
  return {
    id: f.id,
    orderId: f.orderId,
    symbol: f.symbol,
    side: f.side,
    size: s(f.size),
    price: s(f.price),
    fee: s(f.fee),
    realizedPnl: s(f.realizedPnl),
    reason: f.reason,
    createdAt: new Date(f.createdAt).toISOString(),
  };
}

export { iso };
