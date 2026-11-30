import type { Prisma } from "@prisma/client";
import { verifyTypedData, type TypedDataDefinition } from "viem";
import { eip712Domain } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { nowSec } from "../lib/clock.js";
import { badRequest } from "../lib/errors.js";
import { randomNonce } from "../lib/util.js";

/** Signatures must be submitted within this window. */
export const SIG_TTL_SECONDS = 15 * 60;

export function sigDomain(ctx: AppContext) {
  return eip712Domain(ctx.config.chainId, ctx.config.companyWallet);
}

/** Issue a single-use nonce bound to (address, purpose) plus a deadline for an EIP-712 request. */
export async function issueSigNonce(ctx: AppContext, address: string, purpose: "payout" | "claim") {
  const nonce = randomNonce(16);
  const deadline = BigInt(nowSec(ctx.clock) + SIG_TTL_SECONDS);
  await ctx.prisma.nonce.create({
    data: { nonce, address: address.toLowerCase(), purpose, expiresAt: new Date(Number(deadline) * 1000), createdAt: new Date(ctx.clock.now()) },
  });
  return { nonce, deadline };
}

/** Atomically consume a nonce (inside the caller's tx). Throws if unknown, used, expired or bound to someone else. */
export async function consumeSigNonce(tx: Prisma.TransactionClient, ctx: AppContext, nonce: string, address: string, purpose: string) {
  const res = await tx.nonce.updateMany({
    where: { nonce, address: address.toLowerCase(), purpose, usedAt: null, expiresAt: { gt: new Date(ctx.clock.now()) } },
    data: { usedAt: new Date(ctx.clock.now()) },
  });
  if (res.count !== 1) throw badRequest("Nonce is invalid, expired or already used", "BAD_NONCE");
}

/** Verify an EIP-712 signature (EOA offline; contract wallets via RPC in live mode). */
export async function verifyTyped(
  params: TypedDataDefinition & { address: `0x${string}`; signature: `0x${string}` },
  ctx?: AppContext,
): Promise<boolean> {
  try {
    if (await verifyTypedData(params as Parameters<typeof verifyTypedData>[0])) return true;
  } catch {
    /* fall through */
  }
  if (ctx?.chain) {
    try {
      return await ctx.chain.publicClient.verifyTypedData(params as never);
    } catch {
      return false;
    }
  }
  return false;
}
