import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAYOUT_TYPES, usd, utcDayKey } from "@stewra/shared";
import { ledgerBalances } from "../src/services/ledger.js";
import { DAY, api, login, makeApp, waitFor, type Session, type TestApp } from "./helpers.js";

/** Manual review, admin decisions and the reserve auto-pause. */
describe("payout review & reserve guard", () => {
  let t: TestApp;
  let trader: Session;
  let admin: Session;

  const fundedAccount = async (s: Session, profitUsd: number) => {
    const now = t.clock.now();
    const third = usd(profitUsd) / 3n;
    const acc = await t.prisma.account.create({
      data: {
        userId: s.userId,
        tierId: "5k",
        kind: "FUNDED",
        phase: 1,
        status: "FUNDED",
        startingBalance: usd(5000),
        balance: usd(5000 + profitUsd),
        dayStartEquity: usd(5000 + profitUsd),
        dayKey: utcDayKey(now),
        highWaterMark: usd(5000 + profitUsd),
        tradingDays: 3,
        dailyPnl: { "2025-12-20": third.toString(), "2025-12-21": third.toString(), "2025-12-22": (usd(profitUsd) - 2n * third).toString() },
        fundedAt: new Date(now - 8 * DAY),
        createdAt: new Date(now - 8 * DAY),
      },
    });
    await t.ctx.engine.addAccount(acc.id);
    return acc.id;
  };

  const requestPayout = async (s: Session, accountId: string) => {
    const call = api(t, s);
    const td = await call("GET", `/payouts/typed-data?accountId=${accountId}`);
    const msg = { ...td.body.message, amount: BigInt(td.body.message.amount), deadline: BigInt(td.body.message.deadline) };
    const signature = await s.account.signTypedData({ domain: td.body.domain, types: PAYOUT_TYPES, primaryType: "PayoutRequest", message: msg });
    return call("POST", "/payouts", { accountId, amount: td.body.message.amount, nonce: td.body.message.nonce, deadline: td.body.message.deadline, signature });
  };

  beforeAll(async () => {
    t = await makeApp({ MANUAL_REVIEW_THRESHOLD: "500", PAPER_TREASURY_USD: "0" });
    t.feed.set({ NVDA: "150" });
    trader = await login(t);
    admin = await login(t, t.admin);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("puts large payouts in REVIEW until an admin approves", async () => {
    const id = await fundedAccount(trader, 1000);
    const r = await requestPayout(trader, id);
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("REVIEW");
    expect(r.body.amount).toBe(usd(800).toString());
    await t.ctx.payouts.runOnce();
    expect((await api(t, trader)("GET", "/payouts")).body[0].status).toBe("REVIEW");
    const queue = await api(t, admin)("GET", "/admin/payouts?status=REVIEW");
    expect(queue.body.map((p: { id: string }) => p.id)).toContain(r.body.id);
    const d = await api(t, admin)("POST", `/admin/payouts/${r.body.id}/decision`, { approve: true });
    expect(d.body.status).toBe("APPROVED");
    await t.ctx.payouts.runOnce();
    await waitFor(async () => (await api(t, trader)("GET", "/payouts")).body[0].status === "CONFIRMED");
  });

  it("restores the profit when an admin rejects", async () => {
    const other = await login(t);
    const id = await fundedAccount(other, 900);
    const r = await requestPayout(other, id);
    expect(r.body.status).toBe("REVIEW");
    expect((await api(t, other)("GET", `/accounts/${id}`)).body.balance).toBe(usd(5000).toString());
    const d = await api(t, admin)("POST", `/admin/payouts/${r.body.id}/decision`, { approve: false, reason: "suspicious" });
    expect(d.body.status).toBe("REJECTED");
    expect((await api(t, other)("GET", `/accounts/${id}`)).body.balance).toBe(usd(5900).toString());
    const bal = await ledgerBalances(t.prisma);
    expect(bal.totalDebits).toBe(bal.totalCredits);
  });

  it("auto-pauses payouts when owed exceeds reserve + available USDC", async () => {
    // treasury is 0 and a funded account holds $900 profit => owed $720 > reserve + wallet
    const rs = await t.ctx.payouts.checkReserve();
    expect(rs.ok).toBe(false);
    expect(t.ctx.settings.pauses.payouts).toBe(true);
    const cfg = await api(t, null)("GET", "/config");
    expect(cfg.body.pauses.payouts).toBe(true);
    const alerts = await t.prisma.auditLog.count({ where: { action: "payouts_auto_paused" } });
    expect(alerts).toBe(1);
    // admin explicitly un-pauses
    const p = await api(t, admin)("PUT", "/admin/pauses", { payouts: false });
    expect(p.body.payouts).toBe(false);
  });
});
