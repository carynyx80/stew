import type { FastifyReply, FastifyRequest } from "fastify";
import { SignJWT, jwtVerify } from "jose";
import type { Config } from "./config.js";
import type { AppContext } from "./context.js";
import { forbidden, unauthorized } from "./lib/errors.js";
import type { SessionUser } from "./services/challenges.js";

export const SESSION_COOKIE = "stewra_session";
const SESSION_TTL_S = 7 * 24 * 3600;
const WS_TTL_S = 60;

declare module "fastify" {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

const key = (c: Config) => new TextEncoder().encode(c.jwtSecret);

export async function signToken(config: Config, user: SessionUser, typ: "session" | "ws") {
  return new SignJWT({ addr: user.address, typ })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${typ === "ws" ? WS_TTL_S : SESSION_TTL_S}s`)
    .sign(key(config));
}

export async function verifyToken(config: Config, token: string, typ: "session" | "ws"): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, key(config), { algorithms: ["HS256"] });
    if (payload.typ !== typ || typeof payload.sub !== "string" || typeof payload.addr !== "string") return null;
    return { id: payload.sub, address: payload.addr as `0x${string}` };
  } catch {
    return null;
  }
}

export function setSessionCookie(reply: FastifyReply, config: Config, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.isProd || config.mode === "live",
    maxAge: SESSION_TTL_S,
  });
}

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h && h.startsWith("Bearer ")) return h.slice(7);
  return undefined;
}

export async function sessionFrom(req: FastifyRequest, config: Config): Promise<SessionUser | null> {
  const token = req.cookies?.[SESSION_COOKIE] ?? bearer(req);
  if (!token) return null;
  return verifyToken(config, token, "session");
}

export function makeGuards(ctx: AppContext) {
  const requireAuth = async (req: FastifyRequest) => {
    const u = await sessionFrom(req, ctx.config);
    if (!u) throw unauthorized();
    req.user = u;
  };
  const requireAdmin = async (req: FastifyRequest) => {
    await requireAuth(req);
    if (!ctx.config.adminWallets.includes(req.user!.address.toLowerCase())) throw forbidden("Admin only");
  };
  return { requireAuth, requireAdmin };
}

export const isAdmin = (ctx: AppContext, address: string) => ctx.config.adminWallets.includes(address.toLowerCase());
