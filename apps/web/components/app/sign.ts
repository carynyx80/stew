"use client";
import { useCallback } from "react";
import { useSignTypedData } from "wagmi";
import type { TypedDataPayload } from "@stewra/shared";
import { useEnsureChain } from "./hooks";

/**
 * Signs an API-provided EIP-712 payload. uint256 message fields (amount, deadline) arrive as
 * decimal strings and are converted to BigInt before signing.
 */
export function useSignPayload() {
  const { signTypedDataAsync } = useSignTypedData();
  const ensureChain = useEnsureChain();
  return useCallback(
    async <P extends "PayoutRequest" | "RewardClaim">(td: TypedDataPayload<P>): Promise<`0x${string}`> => {
      await ensureChain();
      const message = { ...td.message, amount: BigInt(td.message.amount), deadline: BigInt(td.message.deadline) };
      const args = {
        domain: { ...td.domain, chainId: Number(td.domain.chainId) },
        types: td.types,
        primaryType: td.primaryType,
        message,
      };
      // The payload types are statically known (PAYOUT_TYPES / CLAIM_TYPES); the generic union
      // is too wide for viem's inference, so it is passed through as the wagmi parameter type.
      return signTypedDataAsync(args as unknown as Parameters<typeof signTypedDataAsync>[0]);
    },
    [ensureChain, signTypedDataAsync],
  );
}
