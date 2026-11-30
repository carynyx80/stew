import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { inject } from "vitest";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { AppContext } from "../src/context.js";
import { ManualClock } from "../src/lib/clock.js";
import { createLogger } from "../src/lib/logger.js";
import { ManualPriceFeed } from "../src/prices/feed.js";

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  clock: ManualClock;
  feed: ManualPriceFeed;
  prisma: PrismaClient;
  admin: PrivateKeyAccount;
  close(): Promise<void>;
}

/** Fresh database cloned from the migrated template. */
export async function createTestDb(): Promise<string> {
  const pg = inject("pg");
  const base = `postgresql://${pg.user}:${pg.password}@127.0.0.1:${pg.port}`;
  const name = `t_${randomBytes(6).toString("hex")}`;
  const admin = new PrismaClient({ datasources: { db: { url: `${base}/postgres` } } });
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${pg.template}"`);
  await admin.$disconnect();
  return `${base}/${name}`;
}

export async function makeApp(env: Record<string, string> = {}): Promise<TestApp> {
  const url = await createTestDb();
  const admin = privateKeyToAccount(generatePrivateKey());
  const config = loadConfig({
    NODE_ENV: "test",
    MODE: "paper",
    DATABASE_URL: url,
    RATE_LIMIT_MAX: "100000",
    LOG_LEVEL: "silent",
    WEB_ORIGIN: "http://localhost:3000",
    ADMIN_WALLETS: admin.address,
    ...env,
  });
  const clock = new ManualClock(Date.UTC(2026, 0, 5, 12, 0, 0));
  const feed = new ManualPriceFeed(clock);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const built = await buildApp({ config, prisma, feed, clock, logger: createLogger("silent"), startBackground: false });
  await built.app.ready();
  return {
    app: built.app,
    ctx: built.ctx,
    clock,
    feed,
    prisma,
    admin,
    async close() {
      await built.shutdown();
      await prisma.$disconnect();
    },
  };
}

export interface Session {
  account: PrivateKeyAccount;
  cookie: string;
  userId: string;
}

export async function login(t: TestApp, account: PrivateKeyAccount = privateKeyToAccount(generatePrivateKey())): Promise<Session> {
  const n = await t.app.inject({ method: "GET", url: `/auth/nonce?address=${account.address}` });
  if (n.statusCode !== 200) throw new Error(`nonce failed: ${n.body}`);
  const { nonce } = n.json() as { nonce: string };
  const message = createSiweMessage({
    domain: "localhost:3000",
    address: account.address,
    statement: "Sign in to STEWRA",
    uri: "http://localhost:3000",
    version: "1",
    chainId: 99901,
    nonce,
    issuedAt: new Date(t.clock.now()),
  });
  const signature = await account.signMessage({ message });
  const res = await t.app.inject({ method: "POST", url: "/auth/verify", payload: { message, signature } });
  if (res.statusCode !== 200) throw new Error(`verify failed: ${res.body}`);
  const c = res.cookies.find((x) => x.name === "stewra_session");
  if (!c) throw new Error("no session cookie");
  const user = await t.prisma.user.findUniqueOrThrow({ where: { address: account.address.toLowerCase() } });
  return { account, cookie: `stewra_session=${c.value}`, userId: user.id };
}

type Method = "GET" | "POST" | "PUT" | "DELETE";
export function api(t: TestApp, s: Session | null) {
  return async (method: Method, url: string, payload?: unknown) => {
    const res = await t.app.inject({ method, url, payload: payload as Record<string, unknown> | undefined, headers: s ? { cookie: s.cookie } : {} });
    let body: unknown = null;
    try {
      body = res.json();
    } catch {
      body = res.body;
    }
    return { status: res.statusCode, body: body as any };
  };
}

/** Buy a challenge through the paper checkout; returns the new account id. */
export async function buyChallenge(t: TestApp, s: Session, tierId = "5k"): Promise<string> {
  const call = api(t, s);
  const intent = await call("POST", "/challenges/intent", { tierId, payWith: "USDC" });
  if (intent.status !== 201) throw new Error(`intent failed: ${JSON.stringify(intent.body)}`);
  const paid = await call("POST", `/challenges/intent/${intent.body.id}/paper-pay`);
  if (paid.status !== 200 || paid.body.status !== "ACTIVATED") throw new Error(`paper-pay failed: ${JSON.stringify(paid.body)}`);
  return paid.body.accountId as string;
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

export const DAY = 86_400_000;

/** Advance the clock N days, refresh price timestamps, and process the rollover. */
export async function nextDay(t: TestApp, days = 1) {
  t.clock.advance(days * DAY);
  t.feed.touch();
  await t.ctx.engine.tick();
}
