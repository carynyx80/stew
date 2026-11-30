"use client";
import { createAuthenticationAdapter, type AuthenticationStatus } from "@rainbow-me/rainbowkit";
import { createSiweMessage } from "viem/siwe";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import type { MeDTO } from "@stewra/shared";
import { api } from "./api";
import { env } from "./env";

interface AuthCtx {
  status: AuthenticationStatus;
  me: MeDTO | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthCtx>({ status: "loading", me: null, refresh: async () => {}, logout: async () => {} });
export const useAuth = () => useContext(Ctx);

/** SIWE (EIP-4361) session state + RainbowKit adapter. */
export function useSiweAuth() {
  const [status, setStatus] = useState<AuthenticationStatus>("loading");
  const [me, setMe] = useState<MeDTO | null>(null);
  const { address, isConnected } = useAccount();

  const refresh = useCallback(async () => {
    try {
      const m = await api<MeDTO>("/me");
      setMe(m);
      setStatus("authenticated");
    } catch {
      setMe(null);
      setStatus("unauthenticated");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // If the connected wallet changes away from the session wallet, drop the session.
  useEffect(() => {
    if (me && isConnected && address && address.toLowerCase() !== me.address.toLowerCase()) {
      void api("/auth/logout", { method: "POST" }).finally(() => {
        setMe(null);
        setStatus("unauthenticated");
      });
    }
  }, [address, isConnected, me]);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    setMe(null);
    setStatus("unauthenticated");
  }, []);

  const adapter = useMemo(
    () =>
      createAuthenticationAdapter({
        getNonce: async () => {
          const r = await api<{ nonce: string }>(`/auth/nonce?address=${address ?? ""}`);
          return r.nonce;
        },
        createMessage: ({ nonce, address, chainId }) =>
          createSiweMessage({
            domain: window.location.host,
            address,
            statement: "Sign in to STEWRA. Pass the challenge. Get paid.",
            uri: window.location.origin,
            version: "1",
            chainId: chainId || env.chainId,
            nonce,
          }),
        verify: async ({ message, signature }) => {
          try {
            await api("/auth/verify", { method: "POST", json: { message, signature } });
            await refresh();
            return true;
          } catch {
            return false;
          }
        },
        signOut: logout,
      }),
    [address, logout, refresh],
  );

  return { status, me, refresh, logout, adapter };
}

export function AuthContextProvider({ value, children }: { value: AuthCtx; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
