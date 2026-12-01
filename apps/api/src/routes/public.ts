import type { FastifyInstance } from "fastify";
import { CandlesQuery, MARKET_BY_SYMBOL, type LeaderboardRowDTO, type PublicConfigDTO } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { ApiError, notFound, parse } from "../lib/errors.js";
import { marketTicks } from "../prices/feed.js";

export async function publicRoutes(app: FastifyInstance, ctx: AppContext) {
  const { prisma, config, settings, engine } = ctx;

  app.get("/health", async (_req, reply) => {
    let db = true;
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      db = false;
    }
    const ticks = marketTicks(ctx.feed, ctx.clock);
    if (!db) reply.code(503);
    return { ok: db, db, mode: config.mode, feedLive: ticks.some((t) => !t.stale), time: new Date(ctx.clock.now()).toISOString() };
  });

  app.get("/config", async (): Promise<PublicConfigDTO> => ({
    mode: config.mode,
    chainId: config.chainId,
    companyWallet: config.companyWallet,
    usdcAddress: config.usdcAddress ?? null,
    stewraTokenAddress: config.stewraAddress ?? null,
    // Paying in $STEWRA needs a price source (DEX router quote or a fixed STEWRA_USD_PRICE).
    stewraPayEnabled: !!config.stewraAddress && (config.mode === "paper" || !!config.dexRouter || !!config.stewraUsdPrice),
    tiers: settings.tiers,
    rules: settings.rules,
    fees: settings.feeSplit,
    profitSplitBps: settings.fees.profitSplitBps,
    stewraDiscountBps: settings.fees.stewraDiscountBps,
    payoutMinDays: config.payoutMinDays,
    payoutMinUsd: config.payoutMinUsd.toString(),
    minClaimUsd: config.minClaimUsd.toString(),
    pauses: settings.pauses,
  }));

  app.get("/markets", async () => marketTicks(ctx.feed, ctx.clock));

  app.get<{ Params: { symbol: string } }>("/markets/:symbol/candles", async (req) => {
    const m = MARKET_BY_SYMBOL[req.params.symbol];
    if (!m) throw notFound("Unknown market");
    const q = parse(CandlesQuery, req.query);
    try {
      return await ctx.feed.candles(m.symbol, q.interval, q.limit);
    } catch (err) {
      req.log.warn({ err: String(err) }, "candles upstream failed");
      throw new ApiError(502, "UPSTREAM", "Candle data temporarily unavailable");
    }
  });

  app.get("/stats", async () => ctx.stats.get());

  app.get("/payouts/feed", async () => ctx.payouts.feed());

  app.get("/buybacks", async () => ctx.buybacks.list());

  app.get("/leaderboard", async (): Promise<LeaderboardRowDTO[]> => {
    const users = await prisma.user.findMany({
      where: { leaderboardOptIn: true, handle: { not: null }, isBanned: false },
      include: { accounts: { where: { status: { in: ["ACTIVE", "FUNDED", "PASSED"] } } } },
      take: 1000,
    });
    const rows: Omit<LeaderboardRowDTO, "rank">[] = [];
    for (const u of users) {
      let best: Omit<LeaderboardRowDTO, "rank"> | null = null;
      for (const a of u.accounts) {
        const live = engine.get(a.id);
        const eq = live ? engine.calc(live).equity : a.balance;
        const withdrawn = live ? live.profitWithdrawn : a.profitWithdrawn;
        const ret = Number(((eq + withdrawn - a.startingBalance) * 10_000n) / a.startingBalance);
        if (!best || ret > best.returnBps) best = { handle: u.handle!, returnBps: ret, tierId: a.tierId, status: a.status };
      }
      if (best) rows.push(best);
    }
    rows.sort((a, b) => b.returnBps - a.returnBps);
    return rows.slice(0, 100).map((r, i) => ({ rank: i + 1, ...r }));
  });
}
