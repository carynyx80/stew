import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLAIM_TYPES, PAYOUT_TYPES, traderShare, usd } from "@stewra/shared";
import { ledgerBalances, unbalancedTxns } from "../src/services/ledger.js";
import { api, buyChallenge, login, makeApp, nextDay, waitFor, type Session, type TestApp } from "./helpers.js";

/**
 * End-to-end paper-mode flow over HTTP:
 * buy $5K challenge -> trade NVDA & GOLD over 3 UTC days -> pass -> funded -> profit ->
 * EIP-712 payout -> CONFIRMED (simulated); a second trader breaches daily loss; holders accrue and claim;
 * the ledger balances and reconciles.
 */
describe("paper mode end-to-end", () => {
  let t: TestApp;
  let alice: Session;
  let bob: Session;
  let carol: Session;
  let challengeId: string;
  let fundedId: string;

  beforeAll(async () => {
    t = await makeApp({ REWARD_STREAM_SECONDS: "86400", PAPER_FAUCET_STEWRA: "500000" });
    t.feed.set({ NVDA: "150", GOLD: "3600", BTC: "90000" });
    alice = await login(t);
    bob = await login(t);
    carol = await login(t);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("serves public endpoints", async () => {
    const pub = api(t, null);
    const cfg = await pub("GET", "/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.mode).toBe("paper");
    expect(cfg.body.tiers.map((x: { id: string }) => x.id)).toEqual(["5k", "25k", "100k"]);
    const markets = await pub("GET", "/markets");
    const nvda = markets.body.find((m: { symbol: string }) => m.symbol === "NVDA");
    expect(nvda.mid).toBe("15000000000");
    expect(nvda.stale).toBe(false);
    const health = await pub("GET", "/health");
    expect(health.body.ok).toBe(true);
    const candles = await pub("GET", "/markets/NVDA/candles?interval=1h&limit=20");
    expect(candles.status).toBe(200);
    expect((await pub("GET", "/stats")).body.mode).toBe("paper");
    const me = await api(t, alice)("GET", "/me");
    expect(me.body.address.toLowerCase()).toBe(alice.account.address.toLowerCase());
    expect(me.body.isAdmin).toBe(false);
  });

  it("carol gets a paper STEWRA balance (holder)", async () => {
    const r = await api(t, carol)("POST", "/rewards/paper-faucet");
    expect(r.status).toBe(200);
    expect(r.body.shareBps).toBe(5000);
  });

  it("alice buys a $5K challenge with the paper checkout", async () => {
    const call = api(t, alice);
    const intent = await call("POST", "/challenges/intent", { tierId: "5k", payWith: "USDC" });
    expect(intent.status).toBe(201);
    expect(intent.body.priceUsd).toBe(usd(20).toString());
    expect(BigInt(intent.body.amountUnits)).toBeGreaterThan(usd(20));
    expect(BigInt(intent.body.amountUnits)).toBeLessThan(usd("20.01"));
    expect(intent.body.to).toBe(t.ctx.config.companyWallet);
    const paid = await call("POST", `/challenges/intent/${intent.body.id}/paper-pay`);
    expect(paid.body.status).toBe("ACTIVATED");
    challengeId = paid.body.accountId;
    // one active challenge per tier
    const again = await call("POST", "/challenges/intent", { tierId: "5k", payWith: "USDC" });
    expect(again.status).toBe(409);
    const accts = await call("GET", "/accounts");
    expect(accts.body).toHaveLength(1);
    expect(accts.body[0].status).toBe("ACTIVE");
    expect(accts.body[0].startingBalance).toBe(usd(5000).toString());
  });

  const trade = async (s: Session, accountId: string, symbol: string, size: string, from: string, to: string) => {
    const call = api(t, s);
    t.feed.set({ [symbol]: from });
    const o = await call("POST", `/accounts/${accountId}/orders`, { symbol, side: "buy", type: "market", size, leverage: 5 });
    expect(o.status).toBe(201);
    expect(o.body.status).toBe("FILLED");
    t.feed.set({ [symbol]: to });
    await t.ctx.engine.tick();
    const c = await call("POST", `/accounts/${accountId}/positions/${symbol}/close`);
    expect(c.status).toBe(200);
    return c.body;
  };

  it("alice trades NVDA and GOLD consistently over 3 UTC days and passes", async () => {
    await trade(alice, challengeId, "NVDA", "10", "150", "165"); // day 1 ~ +$149
    let d = await api(t, alice)("GET", `/accounts/${challengeId}`);
    expect(d.body.metrics.tradingDays).toBe(1);
    expect(d.body.metrics.pending.length).toBeGreaterThan(0);
    await nextDay(t);
    await trade(alice, challengeId, "GOLD", "0.5", "3600", "3900"); // day 2 ~ +$149
    await nextDay(t);
    await trade(alice, challengeId, "NVDA", "10", "150", "165"); // day 3 ~ +$149 => ~ $448 >= $400 target
    d = await api(t, alice)("GET", `/accounts/${challengeId}`);
    expect(d.body.status).toBe("PASSED");
    expect(d.body.metrics.consistencyOk).toBe(true);
    expect(BigInt(d.body.metrics.profit)).toBeGreaterThan(usd(400));
    expect(d.body.fills.length).toBe(6);
    expect(d.body.equityHistory.length).toBeGreaterThan(0);
    const accts = await api(t, alice)("GET", "/accounts");
    const funded = accts.body.find((a: { kind: string }) => a.kind === "FUNDED");
    expect(funded.status).toBe("FUNDED");
    expect(funded.fundedFromId).toBe(challengeId);
    expect(funded.startingBalance).toBe(usd(5000).toString());
    fundedId = funded.id;
  });

  it("bob breaches max daily loss and fails with DAILY_LOSS", async () => {
    const id = await buyChallenge(t, bob);
    const call = api(t, bob);
    t.feed.set({ NVDA: "150" });
    const o = await call("POST", `/accounts/${id}/orders`, { symbol: "NVDA", side: "buy", type: "market", size: "30", leverage: 10 });
    expect(o.status).toBe(201);
    t.feed.set({ NVDA: "141" });
    await t.ctx.engine.tick();
    const d = await call("GET", `/accounts/${id}`);
    expect(d.body.status).toBe("FAILED");
    expect(d.body.failCode).toBe("DAILY_LOSS");
    expect(d.body.failReason).toMatch(/daily loss/i);
    expect(d.body.positions).toHaveLength(0);
    expect(d.body.fills.some((f: { reason: string }) => f.reason === "breach")).toBe(true);
    const rejected = await call("POST", `/accounts/${id}/orders`, { symbol: "NVDA", side: "buy", type: "market", size: "1" });
    expect(rejected.status).toBe(404);
    t.feed.set({ NVDA: "150" });
  });

  it("alice makes consistent profit on the funded account and withdraws with an EIP-712 signature", async () => {
    await nextDay(t);
    await trade(alice, fundedId, "NVDA", "10", "150", "165");
    await nextDay(t);
    await trade(alice, fundedId, "GOLD", "0.5", "3600", "3900");
    await nextDay(t);
    await trade(alice, fundedId, "NVDA", "10", "150", "165");
    const call = api(t, alice);
    let el = await call("GET", `/payouts/eligibility?accountId=${fundedId}`);
    expect(el.body.eligible).toBe(false);
    expect(el.body.reasons.join(" ")).toMatch(/every 7 days/);
    await nextDay(t, 5); // > 7 days since funded
    el = await call("GET", `/payouts/eligibility?accountId=${fundedId}`);
    expect(el.body.reasons).toEqual([]);
    expect(el.body.eligible).toBe(true);
    const profit = BigInt(el.body.profit);
    expect(BigInt(el.body.traderShare)).toBe(traderShare(profit, 8000));

    const td = await call("GET", `/payouts/typed-data?accountId=${fundedId}`);
    expect(td.status).toBe(200);
    expect(td.body.primaryType).toBe("PayoutRequest");
    expect(td.body.message.amount).toBe(profit.toString());
    const msg = { ...td.body.message, amount: BigInt(td.body.message.amount), deadline: BigInt(td.body.message.deadline) };
    const signature = await alice.account.signTypedData({ domain: td.body.domain, types: PAYOUT_TYPES, primaryType: "PayoutRequest", message: msg });

    // a signature from another wallet is rejected
    const forged = await bob.account.signTypedData({ domain: td.body.domain, types: PAYOUT_TYPES, primaryType: "PayoutRequest", message: msg });
    const bad = await call("POST", "/payouts", { accountId: fundedId, amount: td.body.message.amount, nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature: forged });
    expect(bad.status).toBe(400);

    const req = await call("POST", "/payouts", { accountId: fundedId, amount: td.body.message.amount, nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature });
    expect(req.status).toBe(201);
    expect(req.body.amount).toBe(traderShare(profit, 8000).toString());
    // nonce is single-use
    const replay = await call("POST", "/payouts", { accountId: fundedId, amount: td.body.message.amount, nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature });
    expect(replay.status).toBeGreaterThanOrEqual(400);

    await t.ctx.payouts.runOnce();
    const done = await waitFor(async () => {
      const list = await call("GET", "/payouts");
      return list.body[0]?.status === "CONFIRMED" ? list.body[0] : null;
    });
    expect(done.simulated).toBe(true);
    expect(done.txHash).toBeNull();
    const acct = await call("GET", `/accounts/${fundedId}`);
    expect(acct.body.balance).toBe(usd(5000).toString());
    expect(acct.body.status).toBe("FUNDED");
    const feed = await api(t, null)("GET", "/payouts/feed");
    expect(feed.body[0].label).toMatch(/^Trader #\d{4}$/);
    expect(feed.body[0].amount).toBe(done.amount);
    const stats = await api(t, null)("GET", "/stats");
    expect(stats.body.challengesSold).toBe(2);
    expect(stats.body.passRateBps).toBe(5000);
  });

  it("holders accrue streamed fees and carol claims with an EIP-712 signature", async () => {
    const call = api(t, carol);
    const me = await call("GET", "/rewards/me");
    // 2 challenges x $20 x 30% = ~$12 streamed over 1 day, fully released; carol holds 50%
    expect(BigInt(me.body.accrued)).toBeGreaterThan(usd(5));
    const amount = usd(5).toString();
    const td = await call("GET", `/rewards/typed-data?amount=${amount}`);
    const msg = { ...td.body.message, amount: BigInt(td.body.message.amount), deadline: BigInt(td.body.message.deadline) };
    const signature = await carol.account.signTypedData({ domain: td.body.domain, types: CLAIM_TYPES, primaryType: "RewardClaim", message: msg });
    const tooSmall = await call("POST", "/rewards/claim", { amount: "1000", nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature });
    expect(tooSmall.status).toBe(400);
    const c = await call("POST", "/rewards/claim", { amount, nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature });
    expect(c.status).toBe(201);
    await t.ctx.payouts.runOnce();
    const claimed = await waitFor(async () => {
      const list = await call("GET", "/rewards/claims");
      return list.body[0]?.status === "CONFIRMED" ? list.body[0] : null;
    });
    expect(claimed.simulated).toBe(true);
    const after = await call("GET", "/rewards/me");
    expect(after.body.claimed).toBe(amount);
    expect(BigInt(after.body.accrued)).toBeLessThan(BigInt(me.body.accrued));
  });

  it("buyback runs (simulated) and is public", async () => {
    // pool is only ~$4 (2 x $2) < BUYBACK_MIN_USD $10 => nothing happens
    expect(await t.ctx.buybacks.runOnce()).toBeNull();
    const list = await api(t, null)("GET", "/buybacks");
    expect(list.status).toBe(200);
  });

  it("ledger sums to zero and reconciles", async () => {
    const bal = await ledgerBalances(t.prisma);
    expect(bal.totalDebits).toBe(bal.totalCredits);
    expect(await unbalancedTxns(t.prisma)).toEqual([]);
    const admin = await login(t, t.admin);
    const call = api(t, admin);
    const rec = await call("POST", "/admin/reconcile");
    expect(rec.status).toBe(200);
    expect(rec.body.ok).toBe(true);
    expect(rec.body.internalOk).toBe(true);
    const ov = await call("GET", "/admin/overview");
    expect(ov.status).toBe(200);
    expect(ov.body.reconciliation.ok).toBe(true);
    expect(BigInt(ov.body.revenue)).toBeGreaterThan(usd(40));
    expect(ov.body.ledger.totalDebits).toBe(ov.body.ledger.totalCredits);
  });

  it("admin can pause sales and ban a wallet (fails its accounts)", async () => {
    const admin = await login(t, t.admin);
    const call = api(t, admin);
    const p = await call("PUT", "/admin/pauses", { sales: true });
    expect(p.body.sales).toBe(true);
    const dave = await login(t);
    const blocked = await api(t, dave)("POST", "/challenges/intent", { tierId: "5k", payWith: "USDC" });
    expect(blocked.status).toBe(503);
    await call("PUT", "/admin/pauses", { sales: false });
    const ban = await call("POST", "/admin/ban", { address: alice.account.address, banned: true, reason: "test" });
    expect(ban.body.failedAccounts).toBe(1);
    const acct = await api(t, alice)("GET", `/accounts/${fundedId}`);
    expect(acct.body.status).toBe("FAILED");
    expect(acct.body.failCode).toBe("ADMIN_BAN");
    const rules = await call("PUT", "/admin/rules", { ...t.ctx.settings.rules, minTradingDays: 4 });
    expect(rules.body.minTradingDays).toBe(4);
  });
});
