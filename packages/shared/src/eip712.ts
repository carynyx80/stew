export const EIP712_DOMAIN_NAME = "STEWRA";
export const EIP712_DOMAIN_VERSION = "1";

export function eip712Domain(chainId: number, verifyingContract: `0x${string}`) {
  return { name: EIP712_DOMAIN_NAME, version: EIP712_DOMAIN_VERSION, chainId, verifyingContract } as const;
}

export const PAYOUT_TYPES = {
  PayoutRequest: [
    { name: "wallet", type: "address" },
    { name: "accountId", type: "string" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const CLAIM_TYPES = {
  RewardClaim: [
    { name: "wallet", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** Typed data payload returned by the API (bigints as decimal strings) */
export interface TypedDataPayload<P extends "PayoutRequest" | "RewardClaim"> {
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
  types: P extends "PayoutRequest" ? typeof PAYOUT_TYPES : typeof CLAIM_TYPES;
  primaryType: P;
  message: P extends "PayoutRequest"
    ? { wallet: `0x${string}`; accountId: string; amount: string; nonce: string; deadline: string }
    : { wallet: `0x${string}`; amount: string; nonce: string; deadline: string };
}
