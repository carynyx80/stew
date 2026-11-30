import type { FastifyInstance } from "fastify";
import { getAddress, verifyMessage } from "viem";
import { generateSiweNonce, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { LeaderboardOptInBody, NonceQuery, VerifyBody, type MeDTO } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { SESSION_COOKIE, isAdmin, makeGuards, setSessionCookie, signToken } from "../auth.js";
import { badRequest, conflict, parse, unauthorized } from "../lib/errors.js";

const NONCE_TTL_MS = 10 * 60_000;

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const { requireAuth } = makeGuards(ctx);
  const { prisma, config, clock } = ctx;
  const authLimit = { rateLimit: { max: Math.max(20, Math.floor(config.rateLimitMax / 5)), timeWindow: "1 minute" } };

  const meDTO = async (userId: string): Promise<MeDTO> => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { address: checksum(u.address), isAdmin: isAdmin(ctx, u.address), handle: u.handle, leaderboardOptIn: u.leaderboardOptIn };
  };

  app.get("/auth/nonce", { config: authLimit }, async (req) => {
    const q = parse(NonceQuery, req.query);
    const nonce = generateSiweNonce();
    const expiresAt = new Date(clock.now() + NONCE_TTL_MS);
    await prisma.nonce.create({ data: { nonce, address: q.address.toLowerCase(), purpose: "siwe", expiresAt, createdAt: new Date(clock.now()) } });
    return { nonce, expiresAt: expiresAt.toISOString(), chainId: config.chainId };
  });

  app.post("/auth/verify", { config: authLimit }, async (req, reply) => {
    const body = parse(VerifyBody, req.body);
    let msg: ReturnType<typeof parseSiweMessage>;
    try {
      msg = parseSiweMessage(body.message);
    } catch {
      throw badRequest("Malformed SIWE message", "SIWE_INVALID");
    }
    if (!msg.address || !msg.nonce || !msg.domain || msg.chainId === undefined) throw badRequest("Malformed SIWE message", "SIWE_INVALID");
    if (msg.chainId !== config.chainId) throw badRequest(`Wrong chain: sign in on chain ${config.chainId}`, "SIWE_CHAIN");
    const host = msg.domain.split(":")[0]!.toLowerCase();
    if (!config.siweHosts.includes(host)) throw badRequest("SIWE domain not allowed", "SIWE_DOMAIN");
    if (!validateSiweMessage({ message: msg, time: new Date(clock.now()) })) throw badRequest("SIWE message expired or invalid", "SIWE_INVALID");
    const address = msg.address.toLowerCase();
    const n = await prisma.nonce.findUnique({ where: { nonce: msg.nonce } });
    if (!n || n.purpose !== "siwe" || n.address !== address || n.usedAt || n.expiresAt.getTime() < clock.now())
      throw unauthorized("Nonce is invalid, expired or already used");
    let ok = false;
    try {
      ok = await verifyMessage({ address: msg.address, message: body.message, signature: body.signature as `0x${string}` });
    } catch {
      ok = false;
    }
    if (!ok && ctx.chain) {
      // smart-contract wallets (ERC-1271 / 6492) need an RPC
      try {
        ok = await ctx.chain.publicClient.verifySiweMessage({ message: body.message, signature: body.signature as `0x${string}`, time: new Date(clock.now()) });
      } catch {
        ok = false;
      }
    }
    if (!ok) throw unauthorized("Invalid signature");
    const used = await prisma.nonce.updateMany({ where: { id: n.id, usedAt: null }, data: { usedAt: new Date(clock.now()) } });
    if (used.count !== 1) throw unauthorized("Nonce already used");
    const user = await prisma.user.upsert({ where: { address }, create: { address }, update: {} });
    const token = await signToken(config, { id: user.id, address: msg.address }, "session");
    setSessionCookie(reply, config, token);
    return meDTO(user.id);
  });

  app.post("/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/auth/ws-token", { preHandler: requireAuth }, async (req) => {
    const token = await signToken(config, req.user!, "ws");
    return { token, expiresIn: 60 };
  });

  app.get("/me", { preHandler: requireAuth }, async (req) => meDTO(req.user!.id));

  app.post("/me/leaderboard", { preHandler: requireAuth }, async (req) => {
    const body = parse(LeaderboardOptInBody, req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    const handle = body.handle ?? u.handle;
    if (body.optIn && !handle) throw badRequest("Choose a handle to join the leaderboard", "HANDLE_REQUIRED");
    try {
      await prisma.user.update({ where: { id: u.id }, data: { leaderboardOptIn: body.optIn, handle: handle ?? null } });
    } catch {
      throw conflict("Handle already taken", "HANDLE_TAKEN");
    }
    return meDTO(u.id);
  });
}

function checksum(a: string): `0x${string}` {
  try {
    return getAddress(a);
  } catch {
    return a as `0x${string}`;
  }
}
