import { COMPANY_WALLET, ELYSIUM_CHAIN_ID, ELYSIUM_RPC } from "@stewra/shared";

export const env = {
  /** Browser calls go through the Next.js rewrite at /api (first-party cookies). */
  apiBase: "/api",
  wsUrl: process.env.NEXT_PUBLIC_WS_URL || "",
  walletConnectProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "stewra-dev-placeholder",
  companyWallet: (process.env.NEXT_PUBLIC_COMPANY_WALLET || COMPANY_WALLET) as `0x${string}`,
  chainId: Number(process.env.NEXT_PUBLIC_CHAIN_ID || ELYSIUM_CHAIN_ID),
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL || ELYSIUM_RPC,
  usdcAddress: (process.env.NEXT_PUBLIC_USDC_ADDRESS || "") as `0x${string}` | "",
  stewraTokenAddress: (process.env.NEXT_PUBLIC_STEWRA_TOKEN_ADDRESS || "") as `0x${string}` | "",
};
