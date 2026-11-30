import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { WsServerMessage } from "@stewra/shared";
import { api, buyChallenge, login, makeApp, waitFor, type Session, type TestApp } from "./helpers.js";

describe("privacy & authorization", () => {
  let t: TestApp;
  let a: Session;
  let b: Session;
  let aAccount: string;
  let bAccount: string;

  beforeAll(async () => {
    t = await makeApp();
    t.feed.set({ NVDA: "150", GOLD: "3600" });
    a = await login(t);
    b = await login(t);
    aAccount = await buyChallenge(t, a);
    bAccount = await buyChallenge(t, b);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("requires a session for private endpoints", async () => {
    const anon = api(t, null);
    expect((await anon("GET", "/accounts")).status).toBe(401);
    expect((await anon("GET", `/accounts/${aAccount}`)).status).toBe(401);
    expect((await anon("GET", "/me")).status).toBe(401);
    expect((await anon("GET", "/payouts")).status).toBe(401);
    expect((await anon("GET", "/rewards/me")).status).toBe(401);
    expect((await anon("GET", "/auth/ws-token")).status).toBe(401);
  });

  it("GET /accounts returns only the caller's accounts", async () => {
    const la = await api(t, a)("GET", "/accounts");
    const lb = await api(t, b)("GET", "/accounts");
    expect(la.body.map((x: { id: string }) => x.id)).toEqual([aAccount]);
    expect(lb.body.map((x: { id: string }) => x.id)).toEqual([bAccount]);
  });

  it("user B cannot read or act on user A's account", async () => {
    const asB = api(t, b);
    // A places a resting order so there is something to try to cancel
    const o = await api(t, a)("POST", `/accounts/${aAccount}/orders`, { symbol: "NVDA", side: "buy", type: "limit", size: "1", price: "100" });
    expect(o.status).toBe(201);
    await api(t, a)("POST", `/accounts/${aAccount}/orders`, { symbol: "GOLD", side: "buy", type: "market", size: "0.01" });
    const checks = await Promise.all([
      asB("GET", `/accounts/${aAccount}`),
      asB("POST", `/accounts/${aAccount}/orders`, { symbol: "NVDA", side: "buy", type: "market", size: "1" }),
      asB("DELETE", `/accounts/${aAccount}/orders/${o.body.id}`),
      asB("POST", `/accounts/${aAccount}/positions/GOLD/close`),
      asB("POST", `/accounts/${aAccount}/positions/GOLD/tpsl`, { tp: "4000" }),
      asB("GET", `/payouts/eligibility?accountId=${aAccount}`),
      asB("GET", `/payouts/typed-data?accountId=${aAccount}`),
    ]);
    for (const c of checks) expect([403, 404]).toContain(c.status);
    // A's state is untouched
    const d = await api(t, a)("GET", `/accounts/${aAccount}`);
    expect(d.body.orders.find((x: { id: string }) => x.id === o.body.id).status).toBe("OPEN");
    expect(d.body.positions).toHaveLength(1);
    // B cannot read A's intents either
    const intents = await api(t, a)("GET", "/challenges/intents");
    expect((await asB("GET", `/challenges/intent/${intents.body[0].id}`)).status).toBe(404);
  });

  it("admin endpoints are 403 for non-admins", async () => {
    const asB = api(t, b);
    for (const [m, u] of [
      ["GET", "/admin/overview"],
      ["GET", "/admin/users"],
      ["GET", "/admin/payouts?status=REVIEW"],
      ["POST", "/admin/reconcile"],
      ["PUT", "/admin/pauses"],
    ] as const) {
      expect((await asB(m, u, m === "PUT" ? { sales: true } : undefined)).status).toBe(403);
    }
    expect((await api(t, null)("GET", "/admin/overview")).status).toBe(401);
    const admin = await login(t, t.admin);
    expect((await api(t, admin)("GET", "/admin/overview")).status).toBe(200);
  });

  it("websocket: B's socket never receives A's account messages", async () => {
    const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
    const wsUrl = address.replace(/^http/, "ws") + "/ws";
    const tokenA = (await api(t, a)("GET", "/auth/ws-token")).body.token as string;
    const tokenB = (await api(t, b)("GET", "/auth/ws-token")).body.token as string;
    const open = (url: string) =>
      new Promise<{ ws: WebSocket; msgs: WsServerMessage[] }>((resolve, reject) => {
        const ws = new WebSocket(url);
        const msgs: WsServerMessage[] = [];
        ws.on("message", (raw) => msgs.push(JSON.parse(raw.toString()) as WsServerMessage));
        ws.on("open", () => resolve({ ws, msgs }));
        ws.on("error", reject);
      });
    const sa = await open(`${wsUrl}?token=${tokenA}`);
    const sb = await open(`${wsUrl}?token=${tokenB}`);
    const anon = await open(wsUrl);
    const forged = await open(`${wsUrl}?token=${tokenA.slice(0, -4)}AAAA`);
    try {
      await waitFor(async () => sa.msgs.some((m) => m.type === "hello") && sb.msgs.some((m) => m.type === "hello"));
      expect(sa.msgs.find((m) => m.type === "hello")).toEqual({ type: "hello", authenticated: true });
      await waitFor(async () => anon.msgs.length > 0);
      expect(anon.msgs[0]).toEqual({ type: "hello", authenticated: false });
      expect(forged.msgs[0]).toEqual({ type: "hello", authenticated: false });
      const before = sa.msgs.length;
      // A trades -> A gets an account update
      const r = await api(t, a)("POST", `/accounts/${aAccount}/orders`, { symbol: "NVDA", side: "buy", type: "market", size: "1" });
      expect(r.status).toBe(201);
      await waitFor(async () => sa.msgs.slice(before).some((m) => m.type === "account" && m.data.id === aAccount && m.data.positions.some((p) => p.symbol === "NVDA")));
      // B trades too, so B does receive account messages - but only its own
      await api(t, b)("POST", `/accounts/${bAccount}/orders`, { symbol: "GOLD", side: "buy", type: "market", size: "0.01" });
      await waitFor(async () => sb.msgs.some((m) => m.type === "account" && m.data.id === bAccount));
      await new Promise((r2) => setTimeout(r2, 400));
      const accountIdsSeenByB = sb.msgs.filter((m) => m.type === "account").map((m) => (m.type === "account" ? m.data.id : ""));
      expect(accountIdsSeenByB.length).toBeGreaterThan(0);
      expect(accountIdsSeenByB.every((id) => id === bAccount)).toBe(true);
      expect(sa.msgs.filter((m) => m.type === "account").every((m) => m.type === "account" && m.data.id === aAccount)).toBe(true);
      expect(anon.msgs.some((m) => m.type === "account" || m.type === "intent")).toBe(false);
      expect(forged.msgs.some((m) => m.type === "account" || m.type === "intent")).toBe(false);
      // public broadcast still reaches everyone
      t.ctx.hub.broadcast({ type: "stats", data: await t.ctx.stats.get() });
      await waitFor(async () => anon.msgs.some((m) => m.type === "stats") && sb.msgs.some((m) => m.type === "stats"));
    } finally {
      for (const s of [sa, sb, anon, forged]) s.ws.close();
    }
  });
});
