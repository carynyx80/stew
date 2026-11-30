import type { WebSocket } from "ws";
import type { WsClientMessage, WsServerMessage } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { marketTicks } from "../prices/feed.js";

type Channel = "prices" | "feed" | "stats" | "account";

interface Client {
  socket: WebSocket;
  /** authenticated user id (null = anonymous) */
  userId: string | null;
  channels: Set<Channel>;
}

const CHANNEL_OF: Record<WsServerMessage["type"], Channel | null> = {
  prices: "prices",
  payout: "feed",
  stats: "stats",
  account: "account",
  intent: "account",
  error: null,
  hello: null,
};

/**
 * WebSocket fan-out. Public channels (prices / feed / stats) go to everyone subscribed;
 * "account" and "intent" messages are ONLY ever sent to sockets authenticated as the owner.
 */
export class WsHub {
  private clients = new Set<Client>();
  private timers: NodeJS.Timeout[] = [];
  private pendingAccounts = new Map<string, NodeJS.Timeout>();
  private ctx!: AppContext;

  attach(ctx: AppContext) {
    this.ctx = ctx;
    ctx.engine.on("account", (e: { accountId: string; userId: string; force?: boolean }) => this.queueAccount(e.accountId, e.userId));
  }

  get size() {
    return this.clients.size;
  }

  add(socket: WebSocket, userId: string | null) {
    const client: Client = { socket, userId, channels: new Set<Channel>(["prices", "feed", "stats", ...(userId ? (["account"] as Channel[]) : [])]) };
    this.clients.add(client);
    this.send(client, { type: "hello", authenticated: !!userId });
    socket.on("message", (raw) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as WsClientMessage;
      } catch {
        return this.send(client, { type: "error", message: "invalid JSON" });
      }
      if (msg.type === "subscribe" && Array.isArray(msg.channels)) {
        client.channels = new Set(
          msg.channels.filter((c): c is Channel => ["prices", "feed", "stats", "account"].includes(c) && (c !== "account" || !!client.userId)),
        );
        if (client.userId) void this.sendAllAccounts(client);
      } else if (msg.type === "ping") {
        this.send(client, { type: "hello", authenticated: !!client.userId });
      }
    });
    socket.on("close", () => this.clients.delete(client));
    socket.on("error", () => this.clients.delete(client));
    if (userId) void this.sendAllAccounts(client);
  }

  private send(c: Client, msg: WsServerMessage) {
    if (c.socket.readyState !== 1) return;
    try {
      c.socket.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  /** Public broadcast (never use for account / intent). */
  broadcast(msg: WsServerMessage) {
    const ch = CHANNEL_OF[msg.type];
    if (ch === "account") throw new Error("account messages must use sendToUser");
    const data = JSON.stringify(msg);
    for (const c of this.clients) {
      if (ch && !c.channels.has(ch)) continue;
      if (c.socket.readyState === 1) c.socket.send(data);
    }
  }

  /** Private: only sockets authenticated as `userId`. */
  sendToUser(userId: string, msg: WsServerMessage) {
    const ch = CHANNEL_OF[msg.type];
    for (const c of this.clients) {
      if (!c.userId || c.userId !== userId) continue;
      if (ch && !c.channels.has(ch)) continue;
      this.send(c, msg);
    }
  }

  private hasUser(userId: string) {
    for (const c of this.clients) if (c.userId === userId && c.channels.has("account")) return true;
    return false;
  }

  private queueAccount(accountId: string, userId: string) {
    if (!this.hasUser(userId) || this.pendingAccounts.has(accountId)) return;
    const t = setTimeout(() => {
      this.pendingAccounts.delete(accountId);
      void this.pushAccount(accountId, userId);
    }, 150);
    t.unref();
    this.pendingAccounts.set(accountId, t);
  }

  private async pushAccount(accountId: string, userId: string) {
    try {
      const st = await this.ctx.engine.stateFor(accountId);
      if (!st || st.userId !== userId) return;
      const detail = await this.ctx.engine.detailFor(st);
      this.sendToUser(userId, { type: "account", data: detail });
    } catch (err) {
      this.ctx.log.debug({ err: String(err) }, "ws account push failed");
    }
  }

  private async sendAllAccounts(c: Client) {
    if (!c.userId) return;
    const ids = [...this.ctx.engine.active.values()].filter((a) => a.userId === c.userId).map((a) => a.id);
    for (const id of ids) {
      const st = this.ctx.engine.get(id);
      if (!st || st.userId !== c.userId) continue;
      const detail = await this.ctx.engine.detailFor(st);
      if (c.channels.has("account")) this.send(c, { type: "account", data: detail });
    }
  }

  start() {
    this.timers.push(
      setInterval(() => {
        if (this.clients.size) this.broadcast({ type: "prices", data: marketTicks(this.ctx.feed, this.ctx.clock) });
      }, 1000),
      setInterval(() => {
        if (!this.clients.size) return;
        void this.ctx.stats
          .get()
          .then((s) => this.broadcast({ type: "stats", data: s }))
          .catch(() => undefined);
      }, 10_000),
    );
    for (const t of this.timers) t.unref();
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    for (const t of this.pendingAccounts.values()) clearTimeout(t);
    this.timers = [];
    for (const c of this.clients) {
      try {
        c.socket.close();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
  }
}
