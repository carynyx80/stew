import { z } from "zod";

const decimal = z.string().regex(/^\d+(\.\d+)?$/, "Must be a positive decimal string");
const address = z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid address");
const hex = z.string().regex(/^0x[a-fA-F0-9]+$/);

export const NonceQuery = z.object({ address });
export const VerifyBody = z.object({ message: z.string().min(1).max(4000), signature: hex });

export const CreateIntentBody = z.object({
  tierId: z.string().min(1),
  payWith: z.enum(["USDC", "STEWRA"]).default("USDC"),
});
export const IntentTxBody = z.object({ txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/) });

/** Human decimal strings on input (e.g. size "0.5", price "151.25"); the API converts to fixed-point. */
export const PlaceOrderBody = z
  .object({
    symbol: z.string().min(1),
    side: z.enum(["buy", "sell"]),
    type: z.enum(["market", "limit", "stop", "take_profit"]),
    size: decimal,
    price: decimal.optional(),
    triggerPx: decimal.optional(),
    reduceOnly: z.boolean().default(false),
    leverage: z.number().int().min(1).max(100).optional(),
    tp: decimal.optional(),
    sl: decimal.optional(),
  })
  .refine((o) => o.type !== "limit" || !!o.price, { message: "Limit orders need a price", path: ["price"] })
  .refine((o) => (o.type !== "stop" && o.type !== "take_profit") || !!o.triggerPx, {
    message: "Stop / take-profit orders need a trigger price",
    path: ["triggerPx"],
  });

export const TpSlBody = z.object({ tp: decimal.nullable().optional(), sl: decimal.nullable().optional() });

export const CandlesQuery = z.object({
  interval: z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]).default("15m"),
  limit: z.coerce.number().int().min(10).max(1000).default(300),
});

export const PayoutTypedDataQuery = z.object({ accountId: z.string().min(1), amount: z.string().regex(/^\d+$/).optional() });
export const PayoutBody = z.object({
  accountId: z.string().min(1),
  amount: z.string().regex(/^\d+$/), // usd6 gross profit to withdraw
  nonce: z.string().min(8).max(100),
  deadline: z.string().regex(/^\d+$/),
  signature: hex,
});

export const ClaimTypedDataQuery = z.object({ amount: z.string().regex(/^\d+$/).optional() });
export const ClaimBody = z.object({
  amount: z.string().regex(/^\d+$/), // usd6
  nonce: z.string().min(8).max(100),
  deadline: z.string().regex(/^\d+$/),
  signature: hex,
});

export const LeaderboardOptInBody = z.object({
  optIn: z.boolean(),
  handle: z.string().regex(/^[a-zA-Z0-9_]{3,20}$/).optional(),
});

export const AdminTiersBody = z.object({
  tiers: z.array(
    z.object({ id: z.string().min(1), name: z.string().min(1), accountSize: z.string().regex(/^\d+$/), price: z.string().regex(/^\d+$/), enabled: z.boolean() }),
  ),
});
export const AdminPausesBody = z.object({
  sales: z.boolean().optional(),
  trading: z.boolean().optional(),
  payouts: z.boolean().optional(),
  claims: z.boolean().optional(),
});
export const AdminBanBody = z.object({ address, banned: z.boolean(), reason: z.string().max(500).optional() });
export const AdminPayoutDecisionBody = z.object({ approve: z.boolean(), reason: z.string().max(500).optional() });

export { address as AddressSchema };
