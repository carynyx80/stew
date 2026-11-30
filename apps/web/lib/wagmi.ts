"use client";
import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { coinbaseWallet, metaMaskWallet, rabbyWallet, walletConnectWallet, injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { defineChain, http } from "viem";
import { elysiumChain } from "@stewra/shared";
import { env } from "./env";

export const elysium = defineChain({
  ...elysiumChain,
  id: env.chainId,
  rpcUrls: { default: { http: [env.rpcUrl] } },
});

export const wagmiConfig = getDefaultConfig({
  appName: "STEWRA",
  projectId: env.walletConnectProjectId,
  chains: [elysium],
  transports: { [elysium.id]: http(env.rpcUrl) },
  wallets: [{ groupName: "Wallets", wallets: [metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet, injectedWallet] }],
  ssr: true,
});
