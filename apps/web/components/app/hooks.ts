"use client";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import type { AccountDTO, AccountDetailDTO, MarketTickDTO, PublicConfigDTO } from "@stewra/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { useLive } from "@/lib/ws";
import { apiList, IncompatibleApiError, seenAt } from "./lib";

const subscribeNoop = () => () => {};
/** false during SSR + hydration, true afterwards. Wallet-dependent UI must wait for this. */
export function useMounted(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

export function useConfig() {
  return useQuery({
    queryKey: ["config"],
    queryFn: async () => {
      const c = await api<PublicConfigDTO>("/config");
      // Guard against a backend that answers with a different contract (or a partial deploy).
      if (!c || !Array.isArray(c.tiers) || !c.rules || !c.fees || !c.pauses || typeof c.profitSplitBps !== "number") {
        throw new IncompatibleApiError();
      }
      return c;
    },
    staleTime: 60_000,
    retry: 1,
  });
}

/** Own accounts, polled, with live WebSocket pushes merged in when they are newer. */
export function useAccounts() {
  const { status } = useAuth();
  const live = useLive();
  const q = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiList<AccountDTO>("/accounts"),
    enabled: status === "authenticated",
    refetchInterval: 10_000,
  });
  const merged = useMemo(() => {
    if (!q.data) return undefined;
    return q.data.map((a) => {
      const l = live.accounts[a.id];
      if (l && seenAt(l) > q.dataUpdatedAt) return l as AccountDTO;
      return a;
    });
  }, [q.data, q.dataUpdatedAt, live.accounts]);
  return { ...q, data: merged };
}

/** Account detail (positions, orders, fills) with polling fallback + live merge. */
export function useAccountDetail(id: string | null | undefined) {
  const { status } = useAuth();
  const live = useLive();
  const q = useQuery({
    queryKey: ["account", id],
    queryFn: () => api<AccountDetailDTO>(`/accounts/${id}`),
    enabled: status === "authenticated" && !!id,
    refetchInterval: live.connected ? 15_000 : 4_000,
  });
  const l = id ? live.accounts[id] : undefined;
  const data = useMemo(() => {
    if (l && (!q.data || seenAt(l) > q.dataUpdatedAt)) return l;
    return q.data;
  }, [l, q.data, q.dataUpdatedAt]);
  return { ...q, data };
}

/** Market ticks: live provider first, REST fallback while the socket is down. */
export function useMarkets() {
  const live = useLive();
  const hasLive = Object.keys(live.prices).length > 0;
  const q = useQuery({
    queryKey: ["markets"],
    queryFn: () => apiList<MarketTickDTO>("/markets"),
    refetchInterval: hasLive ? false : 5_000,
  });
  const prices = useMemo(() => {
    if (hasLive) return live.prices;
    const out: Record<string, MarketTickDTO> = {};
    for (const t of q.data ?? []) out[t.symbol] = t;
    return out;
  }, [hasLive, live.prices, q.data]);
  return { prices, error: hasLive ? null : q.error, isLoading: !hasLive && q.isLoading };
}

/** Returns a function that makes sure the wallet is on Elysium (adds the chain if needed). */
export function useEnsureChain() {
  const { chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  return useCallback(async () => {
    if (!isConnected) throw new Error("Connect your wallet first.");
    if (chainId !== env.chainId) await switchChainAsync({ chainId: env.chainId });
  }, [chainId, isConnected, switchChainAsync]);
}

/** Re-render on an interval (for "time ago" / staleness checks). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
