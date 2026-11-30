import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import { PrismaClient } from "@prisma/client";
import type { Config } from "./config.js";
import type { AppContext } from "./context.js";
import { systemClock, type Clock } from "./lib/clock.js";
import { ApiError } from "./lib/errors.js";
import { createLogger, type Logger } from "./lib/logger.js";
import { MemoryQueue, createQueue, type JobQueue } from "./lib/queue.js";
import { HyperliquidFeed, type PriceFeed } from "./prices/feed.js";
import { Engine } from "./engine/engine.js";
import { SettingsService } from "./services/settings.js";
import { ChainService } from "./chain/chain.js";
import { ChainWatcher } from "./chain/watcher.js";
import { ChallengeService } from "./services/challenges.js";
import { PayoutService } from "./services/payouts.js";
import { RewardsService } from "./services/rewards.js";
import { BuybackService } from "./services/buybacks.js";
import { StatsService } from "./services/stats.js";
import { ReconcileService } from "./services/reconcile.js";
import { LA, cr, dr, postTxn } from "./services/ledger.js";
import { WsHub } from "./ws/hub.js";
import { authRoutes } from "./routes/auth.js";
import { publicRoutes } from "./routes/public.js";
import { privateRoutes } from "./routes/private.js";
import { adminRoutes } from "./routes/admin.js";
import { wsRoutes } from "./routes/ws.js";

export interface BuildOptions {
  config: Config;
  prisma?: PrismaClient;
  feed?: PriceFeed;
  clock?: Clock;
  logger?: Logger;
  queue?: JobQueue;
  /** start background schedulers (feed, ticks, workers, ws broadcasts). Tests pass false and drive manually. */
  startBackground?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  /** stop schedulers, feed, queue, db */
  shutdown(): Promise<void>;
}

export async function buildApp(opts: BuildOptions): Promise<BuiltApp> {
  const { config } = opts;
  const log = opts.logger ?? createLogger(config.logLevel);
  const clock = opts.clock ?? systemClock;
  const prisma = opts.prisma ?? new PrismaClient({ datasources: { db: { url: config.databaseUrl } } });
  const feed = opts.feed ?? new HyperliquidFeed({ infoUrl: config.hlInfoUrl, wsUrl: config.hlWsUrl }, clock, log);
  const queue = opts.queue ?? (opts.startBackground === false ? new MemoryQueue() : await createQueue(config.redisUrl));
  const settings = new SettingsService(prisma, config);
  await settings.load();
  const engine = new Engine({ prisma, feed, clock, settings, config, log });
  const chain = config.mode === "live" ? new ChainService(config, log) : null;
  const hub = new WsHub();

  const ctx = {
    config,
    prisma,
    clock,
    feed,
    log,
    settings,
    engine,
    queue,
    chain,
    hub,
    async audit(action: string, data: Record<string, unknown>, actor?: string | null) {
      try {
        await prisma.auditLog.create({ data: { action, data: JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v))), actor: actor ?? null } });
      } catch (err) {
        log.error({ err }, "audit write failed");
      }
    },
  } as AppContext;
  ctx.challenges = new ChallengeService(ctx);
  ctx.payouts = new PayoutService(ctx);
  ctx.rewards = new RewardsService(ctx);
  ctx.buybacks = new BuybackService(ctx);
  ctx.stats = new StatsService(ctx);
  ctx.reconcile = new ReconcileService(ctx);
  ctx.watcher = chain ? new ChainWatcher(ctx) : null;
  hub.attach(ctx);

  await bootstrap(ctx);
  await engine.load();
  await ctx.rewards.load();
  if (config.mode === "paper") await ctx.rewards.seedPaperHolders();
  await ctx.payouts.requeueOpen();

  // ------------------------------------------------------------------ HTTP
  const app = Fastify({
    loggerInstance: log,
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });
  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } });
  await app.register(cors, { origin: config.webOrigins, credentials: true, methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"] });
  await app.register(cookie);
  await app.register(rateLimit, { max: config.rateLimitMax, timeWindow: "1 minute" });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) });
    }
    const e = err as { statusCode?: number; code?: string; message?: string; validation?: unknown };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? "ERROR", message: e.message ?? "Request error" });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "INTERNAL", message: "Internal server error" });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "NOT_FOUND", message: "Route not found" }));

  await app.register(async (i) => publicRoutes(i, ctx));
  await app.register(async (i) => authRoutes(i, ctx));
  await app.register(async (i) => privateRoutes(i, ctx));
  await app.register(async (i) => adminRoutes(i, ctx));
  await app.register(async (i) => wsRoutes(i, ctx));

  // ------------------------------------------------------------------ background
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, fn: () => Promise<unknown> | unknown) => {
    const t = setInterval(() => {
      Promise.resolve()
        .then(fn)
        .catch((err) => log.error({ err }, "scheduled job failed"));
    }, ms);
    t.unref();
    timers.push(t);
  };
  let unsubscribeFeed: (() => void) | null = null;
  if (opts.startBackground !== false) {
    feed.start();
    let tickQueued = false;
    unsubscribeFeed = feed.onTick(() => {
      if (tickQueued) return;
      tickQueued = true;
      setTimeout(() => {
        tickQueued = false;
        void engine.tick();
      }, 100).unref();
    });
    every(1_000, () => engine.tick()); // rollover / stale recovery even without ticks
    every(60_000, () => engine.snapshotAll());
    every(60_000, () => engine.maybeApplyFunding());
    every(3_000, () => ctx.payouts.runOnce());
    every(30_000, () => ctx.payouts.requeueOpen());
    every(60_000, () => ctx.payouts.checkReserve());
    every(60_000, () => ctx.challenges.expireStale());
    every(config.holderSnapshotMs, () => ctx.rewards.snapshot());
    every(config.buybackIntervalMs, () => ctx.buybacks.runOnce());
    every(10 * 60_000, () => ctx.reconcile.maybeNightly());
    if (ctx.watcher) every(5_000, () => ctx.watcher!.runOnce());
    hub.start();
  }

  const shutdown = async () => {
    for (const t of timers) clearInterval(t);
    unsubscribeFeed?.();
    feed.stop();
    hub.stop();
    await app.close().catch(() => undefined);
    await engine.snapshotAll().catch(() => undefined);
    await queue.close();
    if (!opts.prisma) await prisma.$disconnect();
  };

  return { app: app as unknown as FastifyInstance, ctx, shutdown };
}

/** Idempotent boot tasks: paper treasury capital so simulated payouts are funded. */
async function bootstrap(ctx: AppContext) {
  const { prisma, config } = ctx;
  if (config.mode === "paper" && config.paperTreasuryUsd > 0n) {
    const exists = await prisma.ledgerEntry.findFirst({ where: { ref: "paper:treasury" } });
    if (!exists) {
      await postTxn(prisma, {
        ref: "paper:treasury",
        memo: "Paper-mode simulated treasury capital",
        lines: [dr(LA.WALLET_USDC, config.paperTreasuryUsd), cr(LA.OWNER_CAPITAL, config.paperTreasuryUsd)],
      });
    }
  }
}
