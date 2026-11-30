import type { FastifyInstance } from "fastify";
import {
  ClaimBody,
  ClaimTypedDataQuery,
  CreateIntentBody,
  IntentTxBody,
  PayoutBody,
  PayoutTypedDataQuery,
  PlaceOrderBody,
  TpSlBody,
} from "@stewra/shared";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { makeGuards } from "../auth.js";
import { forbidden, parse } from "../lib/errors.js";

const IdParams = z.object({ id: z.string().min(1).max(64) });
const OrderParams = z.object({ id: z.string().min(1).max(64), orderId: z.string().min(1).max(64) });
const PosParams = z.object({ id: z.string().min(1).max(64), symbol: z.string().min(1).max(20) });
const EligibilityQuery = z.object({ accountId: z.string().min(1).max(64) });

export async function privateRoutes(app: FastifyInstance, ctx: AppContext) {
  const { requireAuth } = makeGuards(ctx);
  const { challenges, engine, payouts, rewards, prisma, config } = ctx;
  const tradeLimit = { rateLimit: { max: Math.max(60, config.rateLimitMax), timeWindow: "1 minute" } };
  const moneyLimit = { rateLimit: { max: Math.max(10, Math.floor(config.rateLimitMax / 10)), timeWindow: "1 minute" } };

  const assertNotBanned = async (userId: string) => {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { isBanned: true } });
    if (!u || u.isBanned) throw forbidden("This wallet is banned");
  };

  // ---- challenges
  app.post("/challenges/intent", { preHandler: requireAuth, config: moneyLimit }, async (req, reply) => {
    const body = parse(CreateIntentBody, req.body);
    reply.code(201);
    return challenges.createIntent(req.user!, body);
  });
  app.get("/challenges/intents", { preHandler: requireAuth }, async (req) => challenges.listMine(req.user!));
  app.get("/challenges/intent/:id", { preHandler: requireAuth }, async (req) => {
    const p = parse(IdParams, req.params);
    return challenges.getIntent(req.user!, p.id);
  });
  app.post("/challenges/intent/:id/paper-pay", { preHandler: requireAuth, config: moneyLimit }, async (req) => {
    const p = parse(IdParams, req.params);
    return challenges.paperPay(req.user!, p.id);
  });
  app.post("/challenges/intent/:id/tx", { preHandler: requireAuth, config: moneyLimit }, async (req) => {
    const p = parse(IdParams, req.params);
    const body = parse(IntentTxBody, req.body);
    return challenges.txHint(req.user!, p.id, body.txHash as `0x${string}`);
  });

  // ---- accounts (ownership enforced in the engine: other users' accounts are 404)
  app.get("/accounts", { preHandler: requireAuth }, async (req) => engine.listForUser(req.user!.id));
  app.get("/accounts/:id", { preHandler: requireAuth }, async (req) => {
    const p = parse(IdParams, req.params);
    return engine.detail(p.id, req.user!.id);
  });
  app.post("/accounts/:id/orders", { preHandler: requireAuth, config: tradeLimit }, async (req, reply) => {
    const p = parse(IdParams, req.params);
    const body = parse(PlaceOrderBody, req.body);
    await assertNotBanned(req.user!.id);
    reply.code(201);
    return engine.placeOrder(p.id, req.user!.id, body);
  });
  app.delete("/accounts/:id/orders/:orderId", { preHandler: requireAuth, config: tradeLimit }, async (req) => {
    const p = parse(OrderParams, req.params);
    return engine.cancelOrder(p.id, req.user!.id, p.orderId);
  });
  app.post("/accounts/:id/positions/:symbol/close", { preHandler: requireAuth, config: tradeLimit }, async (req) => {
    const p = parse(PosParams, req.params);
    return engine.closePosition(p.id, req.user!.id, p.symbol);
  });
  app.post("/accounts/:id/positions/:symbol/tpsl", { preHandler: requireAuth, config: tradeLimit }, async (req) => {
    const p = parse(PosParams, req.params);
    const body = parse(TpSlBody, req.body);
    return engine.setTpSl(p.id, req.user!.id, p.symbol, body.tp, body.sl);
  });

  // ---- payouts
  app.get("/payouts/eligibility", { preHandler: requireAuth }, async (req) => {
    const q = parse(EligibilityQuery, req.query);
    return payouts.eligibility(req.user!, q.accountId);
  });
  app.get("/payouts/typed-data", { preHandler: requireAuth }, async (req) => {
    const q = parse(PayoutTypedDataQuery, req.query);
    return payouts.typedData(req.user!, q.accountId, q.amount);
  });
  app.post("/payouts", { preHandler: requireAuth, config: moneyLimit }, async (req, reply) => {
    const body = parse(PayoutBody, req.body);
    reply.code(201);
    return payouts.request(req.user!, body);
  });
  app.get("/payouts", { preHandler: requireAuth }, async (req) => payouts.list(req.user!));

  // ---- holder rewards
  app.get("/rewards/me", { preHandler: requireAuth }, async (req) => rewards.me(req.user!.address));
  app.get("/rewards/typed-data", { preHandler: requireAuth }, async (req) => {
    const q = parse(ClaimTypedDataQuery, req.query);
    return rewards.typedData(req.user!, q.amount);
  });
  app.post("/rewards/claim", { preHandler: requireAuth, config: moneyLimit }, async (req, reply) => {
    const body = parse(ClaimBody, req.body);
    reply.code(201);
    return rewards.claim(req.user!, body);
  });
  app.get("/rewards/claims", { preHandler: requireAuth }, async (req) => rewards.listClaims(req.user!));
  app.post("/rewards/paper-faucet", { preHandler: requireAuth, config: moneyLimit }, async (req) => rewards.paperFaucet(req.user!));
}
