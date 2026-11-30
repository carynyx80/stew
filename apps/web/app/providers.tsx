"use client";
import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitAuthenticationProvider, RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/lib/wagmi";
import { AuthContextProvider, useSiweAuth } from "@/lib/auth";
import { LiveProvider } from "@/lib/ws";

function AuthLayer({ children }: { children: ReactNode }) {
  const { status, me, refresh, logout, adapter } = useSiweAuth();
  return (
    <RainbowKitAuthenticationProvider adapter={adapter} status={status}>
      <RainbowKitProvider
        modalSize="compact"
        theme={darkTheme({ accentColor: "#D4FF3A", accentColorForeground: "#0A0A0A", borderRadius: "large", overlayBlur: "small" })}
      >
        <AuthContextProvider value={{ status, me, refresh, logout }}>
          <LiveProvider>{children}</LiveProvider>
        </AuthContextProvider>
      </RainbowKitProvider>
    </RainbowKitAuthenticationProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <AuthLayer>{children}</AuthLayer>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
