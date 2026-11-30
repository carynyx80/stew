export const ELYSIUM_CHAIN_ID = 99901;
export const ELYSIUM_RPC = "https://rpc.elysium.kinetiq.xyz";
export const COMPANY_WALLET = "0x4A0596Ed1355b3D6a25739bf0f862B42C0FaAB5d" as const;
export const DEAD_ADDRESS = "0x000000000000000000000000000000000000dEaD" as const;

export const elysiumChain = {
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [ELYSIUM_RPC] }, public: { http: [ELYSIUM_RPC] } },
  blockExplorers: { default: { name: "Elysium Explorer", url: "https://explorer.elysium.kinetiq.xyz" } },
} as const;

export const explorerTx = (hash: string) => `${elysiumChain.blockExplorers.default.url}/tx/${hash}`;
export const explorerAddress = (addr: string) => `${elysiumChain.blockExplorers.default.url}/address/${addr}`;

export const ERC20_ABI = [
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }] },
] as const;
