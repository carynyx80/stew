"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { AccountDetailDTO, MarketTickDTO, PayoutFeedItemDTO, StatsDTO, WsServerMessage } from "@stewra/shared";
import { api } from "./api";
import { env } from "./env";
import { useAuth } from "./auth";

interface LiveState {
  connected: boolean;
  prices: Record<string, MarketTickDTO>;
  stats: StatsDTO | null;
  feed: PayoutFeedItemDTO[];
  accounts: Record<string, AccountDetailDTO>;
}

const LiveCtx = createContext<LiveState>({ connected: false, prices: {}, stats: null, feed: [], accounts: {} });
export const useLive = () => useContext(LiveCtx);

/**
 * One WebSocket for the whole app. Public channels: prices, feed, stats.
 * If signed in, a short-lived token from /auth/ws-token authenticates the socket so the
 * server can push the caller's OWN account updates only.
 * Falls back to polling /markets every 3s when no WS URL is configured.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const [state, setState] = useState<LiveState>({ connected: false, prices: {}, stats: null, feed: [], accounts: {} });
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;

    const applyPrices = (ticks: MarketTickDTO[]) =>
      setState((s) => {
        const prices = { ...s.prices };
        for (const t of ticks) prices[t.symbol] = t;
        return { ...s, prices };
      });

    const startPolling = () => {
      const tick = () => api<MarketTickDTO[]>("/markets").then(applyPrices).catch(() => {});
      void tick();
      poll = setInterval(tick, 3000);
    };

    const connect = async () => {
      if (!env.wsUrl) return startPolling();
      let url = env.wsUrl;
      if (status === "authenticated") {
        try {
          const { token } = await api<{ token: string }>("/auth/ws-token");
          url += (url.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(token);
        } catch {
          /* public only */
        }
      }
      if (closed) return;
      const ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onopen = () => {
        setState((s) => ({ ...s, connected: true }));
        ws.send(JSON.stringify({ type: "subscribe", channels: ["prices", "feed", "stats", "account"] }));
      };
      ws.onmessage = (ev) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.type === "prices") applyPrices(msg.data);
        else if (msg.type === "stats") setState((s) => ({ ...s, stats: msg.data }));
        else if (msg.type === "payout") setState((s) => ({ ...s, feed: [msg.data, ...s.feed].slice(0, 50) }));
        else if (msg.type === "account") setState((s) => ({ ...s, accounts: { ...s.accounts, [msg.data.id]: msg.data } }));
      };
      ws.onclose = () => {
        setState((s) => ({ ...s, connected: false }));
        if (!closed) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws.close();
    };

    if (status !== "loading") void connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (poll) clearInterval(poll);
      wsRef.current?.close();
    };
  }, [status]);

  return <LiveCtx.Provider value={state}>{children}</LiveCtx.Provider>;
}
