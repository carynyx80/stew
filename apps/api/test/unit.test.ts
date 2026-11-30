import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_FEE_SPLIT, notional, pnl, px, splitFee, sz, usd } from "@stewra/shared";
import { LA, ledgerBalances } from "../src/services/ledger.js";
import type { SessionUser } from "../src/services/challenges.js";
import { DAY, makeApp, nextDay, type TestApp } from "./helpers.js";

let t: TestApp;
let seq = 0;

async function newUser(): Promise<SessionUser> {
  seq++;
  const address = `0x${seq.toString(16).padStart(40, "a")}` as `0x${string}`;
  const u = await t.prisma.user.create({ data: { address: address.toLowerCase() } });
  return { id: u.id, address };
}

async function newAccount(user: SessionUser, tierId = "5k") {
  const intent = await t.ctx.challenges.createIntent(user, { tierId, payWith: "USDC" });
  const paid = await t.ctx.challenges.paperPay(user, intent.id);
  return paid.accountId!;
}

const order = (symbol: string, side: "buy" | "sell", size: string, extra: Record<string, unknown> = {}) => ({
  symbol,
  side,
  type: "market" as const,
  size,
  reduceOnly: false,
  leverage: 10,
  ...extra,
});

beforeAll(async () => {
  t = await makeApp({ REWARD_STREAM_SECONDS: "1000" });
  t.feed.set({ NVDA: "150", GOLD: "3600" });
});
afterAll(async () => {
  await t.close();
});

describe("money math", () => {
  it("computes PnL and notional in fixed point", () => {
    expect(pnl(px("100"), px("110"), sz("2"), 1)).toBe(usd(20));
    expect(pnl(px("100"), px("110"), sz("2"), -1)).toBe(usd(-20));
    expect(notional(px("151.5"), sz("0.5"))).toBe(usd("75.75"));
  });

  it("splits a challenge fee exactly", () => {
    const f = splitFee(usd(20), DEFAULT_FEE_SPLIT);
    expect(f).toEqual({ holders: usd(6), buyback: usd(2), reserve: usd(6), operations: usd(6) });
    const odd = splitFee(20_000_123n, DEFAULT_FEE_SPLIT);
    expect(odd.holders + odd.buyback + odd.reserve + odd.operations).toBe(20_000_123n);
  });
});

describe("engine", () => {
  it("nets positions with weighted entry and realizes PnL", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    t.ctx.settings.rules.spreadBps = 0;
    t.ctx.settings.rules.slippageBpsPer10k = 0;
    try {
      t.feed.set({ NVDA: "100" });
      await e.placeOrder(id, u.id, order("NVDA", "buy", "10"));
      t.feed.set({ NVDA: "110" });
      await e.placeOrder(id, u.id, order("NVDA", "buy", "10"));
      const pos = e.get(id)!.positions.get("NVDA")!;
      expect(pos.entryPx).toBe(px("105"));
      expect(pos.size).toBe(sz("20"));
      t.feed.set({ NVDA: "120" });
      await e.placeOrder(id, u.id, order("NVDA", "sell", "5", { reduceOnly: true }));
      const acc = e.get(id)!;
      expect(acc.realizedPnl).toBe(usd(75));
      expect(acc.balance).toBe(usd(5075));
      expect(e.calc(acc).equity).toBe(usd(5075) + usd(15 * 15));
      // persisted
      const row = await t.prisma.account.findUniqueOrThrow({ where: { id } });
      expect(row.balance).toBe(usd(5075));
      const dbPos = await t.prisma.position.findFirstOrThrow({ where: { accountId: id } });
      expect(dbPos.size).toBe(sz("15"));
      await e.closePosition(id, u.id, "NVDA");
      expect(e.get(id)!.positions.size).toBe(0);
      expect(e.get(id)!.balance).toBe(usd(5075 + 225));
    } finally {
      t.ctx.settings.rules.spreadBps = 2;
      t.ctx.settings.rules.slippageBpsPer10k = 1;
      t.feed.set({ NVDA: "150" });
    }
  });

  it("applies spread + size slippage to fills", () => {
    const e = t.ctx.engine;
    // $1,500 notional: 2 bps spread + 0.15 bps slippage = 2.15 bps
    expect(e.fillPrice(px("150"), "buy", sz("10"))).toBe(px("150.03225"));
    expect(e.fillPrice(px("150"), "sell", sz("10"))).toBe(px("149.96775"));
  });

  it("rejects orders above max leverage and when the feed is stale (close-only)", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    await expect(e.placeOrder(id, u.id, order("NVDA", "buy", "400"))).rejects.toMatchObject({ code: "RISK" });
    await expect(e.placeOrder(id, u.id, order("NVDA", "buy", "1", { leverage: 50 }))).rejects.toMatchObject({ statusCode: 400 });
    await e.placeOrder(id, u.id, order("NVDA", "buy", "1"));
    t.clock.advance(11_000); // no ticks for > STALE_FEED_MS
    await expect(e.placeOrder(id, u.id, order("NVDA", "buy", "1"))).rejects.toMatchObject({ code: "MARKET_STALE" });
    // reduce-only still accepted while stale
    await e.placeOrder(id, u.id, order("NVDA", "sell", "1", { reduceOnly: true }));
    expect(e.get(id)!.positions.size).toBe(0);
    t.feed.touch();
  });

  it("triggers limit, stop and TP/SL orders on ticks", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    t.feed.set({ NVDA: "150" });
    const lim = await e.placeOrder(id, u.id, { ...order("NVDA", "buy", "2"), type: "limit", price: "145" });
    expect(lim.status).toBe("OPEN");
    t.feed.set({ NVDA: "144.5" });
    await e.tick();
    let acc = e.get(id)!;
    expect(acc.positions.get("NVDA")?.size).toBe(sz("2"));
    await e.setTpSl(id, u.id, "NVDA", "150", "140");
    t.feed.set({ NVDA: "150.5" });
    await e.tick();
    acc = e.get(id)!;
    expect(acc.positions.size).toBe(0);
    const fills = await t.prisma.fill.findMany({ where: { accountId: id }, orderBy: { createdAt: "asc" } });
    expect(fills.map((f) => f.reason)).toEqual(["order", "tp"]);
    const stop = await e.placeOrder(id, u.id, { ...order("NVDA", "sell", "1"), type: "stop", triggerPx: "149" });
    expect(stop.status).toBe("OPEN");
    t.feed.set({ NVDA: "148.9" });
    await e.tick();
    expect(e.get(id)!.positions.get("NVDA")?.size).toBe(-sz("1"));
    await e.closePosition(id, u.id, "NVDA");
    t.feed.set({ NVDA: "150" });
  });

  it("rejects cross-account hedging for the same wallet", async () => {
    const u = await newUser();
    const a = await newAccount(u, "5k");
    const b = await newAccount(u, "25k");
    const e = t.ctx.engine;
    await e.placeOrder(a, u.id, order("GOLD", "buy", "0.1"));
    await expect(e.placeOrder(b, u.id, order("GOLD", "sell", "0.1"))).rejects.toMatchObject({ code: "HEDGING" });
    const logs = await t.prisma.auditLog.count({ where: { action: "hedge_rejected" } });
    expect(logs).toBeGreaterThan(0);
    await e.closePosition(a, u.id, "GOLD");
  });

  it("fails an account on max daily loss and flattens at mid", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    t.feed.set({ NVDA: "150" });
    await e.placeOrder(id, u.id, order("NVDA", "buy", "30"));
    t.feed.set({ NVDA: "142" }); // ~ -$241: inside the $250 limit
    await e.tick();
    expect(e.get(id)?.status).toBe("ACTIVE");
    t.feed.set({ NVDA: "141" }); // ~ -$271
    await e.tick();
    expect(e.get(id)).toBeUndefined();
    const row = await t.prisma.account.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("FAILED");
    expect(row.failCode).toBe("DAILY_LOSS");
    const breach = await t.prisma.fill.findFirstOrThrow({ where: { accountId: id, reason: "breach" } });
    expect(breach.price).toBe(px("141"));
    expect(await t.prisma.position.count({ where: { accountId: id } })).toBe(0);
    t.feed.set({ NVDA: "150" });
  });

  it("does not evaluate breaches against stale prices", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    t.feed.set({ NVDA: "150" });
    await e.placeOrder(id, u.id, order("NVDA", "buy", "30"));
    t.clock.advance(11_000);
    // price moves but the feed is stale (timestamp not refreshed): set raw snapshot without touching ts
    (t.feed as unknown as { prices: Map<string, { mid: bigint; ts: number }> }).prices.set("NVDA", { mid: px("120"), ts: t.clock.now() - 20_000 });
    await e.tick();
    expect(e.get(id)?.status).toBe("ACTIVE");
    t.feed.set({ NVDA: "150" });
    await e.closePosition(id, u.id, "NVDA");
  });

  it("fails on max drawdown across days (static floor)", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    const loseDay = async (to: string) => {
      t.feed.set({ NVDA: "150" });
      await e.placeOrder(id, u.id, order("NVDA", "buy", "20"));
      t.feed.set({ NVDA: to });
      await e.tick();
      if (e.get(id)) await e.closePosition(id, u.id, "NVDA");
    };
    await loseDay("138"); // ~ -$241
    await nextDay(t);
    await loseDay("138"); // ~ -$241 => equity ~ $4,517
    expect(e.get(id)?.status).toBe("ACTIVE");
    await nextDay(t);
    t.feed.set({ NVDA: "150" });
    await e.placeOrder(id, u.id, order("NVDA", "buy", "20"));
    t.feed.set({ NVDA: "149" }); // ~ -$21 more => below the $4,500 floor
    await e.tick();
    const row = await t.prisma.account.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("FAILED");
    expect(row.failCode).toBe("MAX_DRAWDOWN");
    t.feed.set({ NVDA: "150" });
  });

  it("passes a consistent challenge and creates a linked funded account", async () => {
    const u = await newUser();
    const id = await newAccount(u);
    const e = t.ctx.engine;
    const winDay = async () => {
      t.feed.set({ NVDA: "150" });
      await e.placeOrder(id, u.id, order("NVDA", "buy", "10"));
      t.feed.set({ NVDA: "165" });
      await e.tick();
      await e.closePosition(id, u.id, "NVDA");
    };
    await winDay();
    await nextDay(t);
    await winDay();
    expect(e.get(id)?.status).toBe("ACTIVE");
    await nextDay(t);
    await winDay(); // ~ $448 profit, best day ~33%
    const row = await t.prisma.account.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("PASSED");
    const funded = await t.prisma.account.findFirstOrThrow({ where: { fundedFromId: id } });
    expect(funded.kind).toBe("FUNDED");
    expect(funded.status).toBe("FUNDED");
    expect(funded.startingBalance).toBe(usd(5000));
    expect(e.get(funded.id)?.kind).toBe("FUNDED");
    t.feed.set({ NVDA: "150" });
  });

  it("books activation in a balanced ledger with the fee split", async () => {
    const bal = await ledgerBalances(t.prisma);
    expect(bal.totalDebits).toBe(bal.totalCredits);
    expect(bal.byAccount[LA.CHALLENGE_REVENUE]).toBe(0n); // fully split
    const holders = bal.byAccount[LA.HOLDER_POOL]!;
    const reserve = bal.byAccount[LA.PAYOUT_RESERVE]!;
    expect(holders).toBeGreaterThan(0n);
    expect(holders).toBe(reserve); // both 30%
  });
});

describe("holder rewards", () => {
  it("accrues pro-rata per second from streamed challenge fees", async () => {
    const r = await makeApp({ REWARD_STREAM_SECONDS: "1000", PAPER_FAUCET_STEWRA: "500000" });
    try {
      // demo holders total 500k STEWRA; faucet gives this wallet 500k => 50% share
      const u = await r.prisma.user.create({ data: { address: "0x" + "b".repeat(40) } });
      const user = { id: u.id, address: ("0x" + "b".repeat(40)) as `0x${string}` };
      await r.ctx.rewards.paperFaucet(user);
      const intent = await r.ctx.challenges.createIntent(user, { tierId: "5k", payWith: "USDC" });
      await r.ctx.challenges.paperPay(user, intent.id);
      const stream = await r.prisma.rewardStream.findFirstOrThrow();
      const me0 = await r.ctx.rewards.me(user.address);
      expect(me0.shareBps).toBe(5000);
      expect(BigInt(me0.ratePerSecondScaled)).toBe((stream.amount * 1_000_000n) / 1000n / 2n);
      r.clock.advance(500_000); // half the stream
      const me1 = await r.ctx.rewards.me(user.address);
      const expected = stream.amount / 4n; // half released, 50% share
      expect(BigInt(me1.accrued)).toBeGreaterThanOrEqual(expected - 2n);
      expect(BigInt(me1.accrued)).toBeLessThanOrEqual(expected + 2n);
      r.clock.advance(DAY);
      const me2 = await r.ctx.rewards.me(user.address);
      expect(BigInt(me2.accrued)).toBeGreaterThanOrEqual(stream.amount / 2n - 2n);
      expect(BigInt(me2.accrued)).toBeLessThanOrEqual(stream.amount / 2n);
      // a snapshot checkpoint must not change what is owed
      await r.ctx.rewards.snapshot();
      const me3 = await r.ctx.rewards.me(user.address);
      expect(me3.accrued).toBe(me2.accrued);
    } finally {
      await r.close();
    }
  });
});
