import type { FastifyInstance } from "fastify";
import { AdminBanBody, AdminPausesBody, AdminPayoutDecisionBody, AdminTiersBody, type RulesConfig } from "@stewra/shared";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { makeGuards } from "../auth.js";
import { badRequest, parse } from "../lib/errors.js";
import { LA, ledgerBalances } from "../services/ledger.js";

const bps = z.number().int().min(0).max(10_000);
export const AdminRulesBody = z.object({
  profitTargetBps: bps,
  phase2Enabled: z.boolean(),
  phase2ProfitTargetBps: bps,
  maxDailyLossBps: bps,
  maxDrawdownBps: bps,
  drawdownMode: z.enum(["static", "trailing"]),
  minTradingDays: z.number().int().min(0).max(60),
  consistencyEnabled: z.boolean(),
  consistencyMaxDayBps: bps,
  oneActivePerTierPerWallet: z.boolean(),
  minHoldSeconds: z.number().int().min(0).max(86_400),
  maxScalpTradesPerDay: z.number().int().min(0).max(100_000),
  hedgeDetectionEnabled: z.boolean(),
  spreadBps: z.number().int().min(0).max(1_000),
  slippageBpsPer10k: z.number().int().min(0).max(1_000),
  maintenanceMarginBps: bps,
}) satisfies z.ZodType<RulesConfig>;

export const AdminFeesBody = z.object({
  holderShareBps: bps.optional(),
  buybackBps: bps.optional(),
  reserveBps: bps.optional(),
  profitSplitBps: bps.optional(),
  stewraDiscountBps: bps.optional(),
});
const StatusQuery = z.object({ status: z.enum(["PENDING", "REVIEW", "APPROVED", "BROADCAST", "CONFIRMED", "FAILED", "REJECTED"]).optional() });
const IdParams = z.object({ id: z.string().min(1).max(64) });
const UsersQuery = z.object({ q: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) });

export async function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  const { requireAdmin } = makeGuards(ctx);
  const { prisma, settings, payouts, engine, reconcile, rewards } = ctx;

  app.addHook("preHandler", requireAdmin);

  app.get("/admin/overview", async () => {
    const [bal, reserve, revenue, claimsPaid, buybacks, users, accounts] = await Promise.all([
      ledgerBalances(prisma),
      payouts.reserveStatus(),
      prisma.ledgerEntry.aggregate({ where: { account: LA.CHALLENGE_REVENUE, side: "CREDIT" }, _sum: { amount: true } }),
      prisma.rewardClaim.aggregate({ where: { status: "CONFIRMED" }, _sum: { amount: true } }),
      prisma.buyback.aggregate({ where: { status: "CONFIRMED" }, _sum: { usdcSpent: true }, _count: true }),
      prisma.user.count(),
      prisma.account.groupBy({ by: ["status"], _count: true }),
    ]);
    const r = rewards.summary;
    return {
      mode: ctx.config.mode,
      revenue: (revenue._sum.amount ?? 0n).toString(),
      reserve: reserve.reserve.toString(),
      owedPayouts: reserve.owed.toString(),
      companyWalletBalance: reserve.wallet === null ? null : reserve.wallet.toString(),
      reserveOk: reserve.ok,
      holderRewards: {
        poolBalance: (bal.byAccount[LA.HOLDER_POOL] ?? 0n).toString(),
        released: rewards.totalReleased().toString(),
        claimedPaid: (claimsPaid._sum.amount ?? 0n).toString(),
        totalEligibleTokens: r.totalEligible.toString(),
      },
      buybacks: { count: buybacks._count, usdcSpent: (buybacks._sum.usdcSpent ?? 0n).toString(), poolBalance: (bal.byAccount[LA.BUYBACK_POOL] ?? 0n).toString() },
      ledger: {
        balances: Object.fromEntries(Object.entries(bal.byAccount).map(([k, v]) => [k, v.toString()])),
        totalDebits: bal.totalDebits.toString(),
        totalCredits: bal.totalCredits.toString(),
      },
      reconciliation: reconcile.last,
      pauses: settings.pauses,
      manualPauses: settings.manualPauses,
      autoPause: settings.autoPause,
      users,
      accountsByStatus: Object.fromEntries(accounts.map((a) => [a.status, a._count])),
      activeInEngine: engine.active.size,
      wsClients: ctx.hub.size,
    };
  });

  app.put("/admin/tiers", async (req) => {
    const body = parse(AdminTiersBody, req.body);
    const ids = new Set(body.tiers.map((t) => t.id));
    if (ids.size !== body.tiers.length) throw badRequest("Duplicate tier ids");
    await settings.set("tiers", body.tiers);
    await ctx.audit("admin_tiers", { tiers: body.tiers }, req.user!.address);
    return settings.tiers;
  });

  app.put("/admin/rules", async (req) => {
    const body = parse(AdminRulesBody, req.body);
    await settings.set("rules", body);
    await ctx.audit("admin_rules", body, req.user!.address);
    return settings.rules;
  });

  app.put("/admin/fees", async (req) => {
    const body = parse(AdminFeesBody, req.body);
    const next = { ...settings.fees, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    if (next.holderShareBps + next.buybackBps + next.reserveBps > 10_000) throw badRequest("Fee split exceeds 100%");
    await settings.set("fees", next);
    await ctx.audit("admin_fees", next, req.user!.address);
    return settings.fees;
  });

  app.put("/admin/pauses", async (req) => {
    const body = parse(AdminPausesBody, req.body);
    const next = { ...settings.manualPauses, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    await settings.set("pauses", next);
    // explicitly un-pausing clears an automatic pause as well
    const auto = { ...settings.autoPause };
    if (body.payouts === false) auto.payouts = null;
    if (body.claims === false) auto.claims = null;
    await settings.set("autoPause", auto);
    await ctx.audit("admin_pauses", { ...next, auto }, req.user!.address);
    if (body.payouts === false || body.claims === false) await payouts.requeueOpen();
    return settings.pauses;
  });

  app.post("/admin/ban", async (req) => {
    const body = parse(AdminBanBody, req.body);
    const address = body.address.toLowerCase();
    const user = await prisma.user.upsert({
      where: { address },
      create: { address, isBanned: body.banned, banReason: body.reason ?? null },
      update: { isBanned: body.banned, banReason: body.reason ?? null },
    });
    let failed = 0;
    if (body.banned) {
      for (const acc of [...engine.active.values()].filter((a) => a.userId === user.id)) {
        await engine.failAccount(acc.id, "ADMIN_BAN", body.reason ? `Banned by admin: ${body.reason}` : "Banned by admin");
        failed++;
      }
    }
    await ctx.audit(body.banned ? "admin_ban" : "admin_unban", { address, reason: body.reason, failedAccounts: failed }, req.user!.address);
    return { address, banned: user.isBanned, failedAccounts: failed };
  });

  app.get("/admin/payouts", async (req) => {
    const q = parse(StatusQuery, req.query);
    return payouts.adminList(q.status);
  });

  app.post("/admin/payouts/:id/decision", async (req) => {
    const p = parse(IdParams, req.params);
    const body = parse(AdminPayoutDecisionBody, req.body);
    return payouts.decide(req.user!.address.toLowerCase(), p.id, body.approve, body.reason);
  });

  app.post("/admin/reconcile", async (req) => reconcile.run(req.user!.address.toLowerCase()));

  app.get("/admin/users", async (req) => {
    const q = parse(UsersQuery, req.query);
    const users = await prisma.user.findMany({
      where: q.q ? { OR: [{ address: { contains: q.q.toLowerCase() } }, { handle: { contains: q.q, mode: "insensitive" } }] } : {},
      orderBy: { createdAt: "desc" },
      take: q.limit,
      include: { accounts: { select: { id: true, number: true, status: true, kind: true, tierId: true } } },
    });
    return users.map((u) => ({
      id: u.id,
      address: u.address,
      handle: u.handle,
      isBanned: u.isBanned,
      banReason: u.banReason,
      leaderboardOptIn: u.leaderboardOptIn,
      createdAt: u.createdAt.toISOString(),
      accounts: u.accounts,
    }));
  });

  app.post("/admin/buyback/run", async () => ({ buyback: await ctx.buybacks.runOnce() }));
}
