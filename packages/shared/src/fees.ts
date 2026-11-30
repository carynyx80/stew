export interface FeeSplitConfig {
  holderShareBps: number; // default 3000
  buybackBps: number; // default 1000
  reserveBps: number; // default 3000
}

export const DEFAULT_FEE_SPLIT: FeeSplitConfig = { holderShareBps: 3000, buybackBps: 1000, reserveBps: 3000 };

export interface FeeSplit {
  holders: bigint;
  buyback: bigint;
  reserve: bigint;
  operations: bigint;
}

/** Split a challenge fee (USD 1e6). Operations receives the exact remainder so parts always sum to the fee. */
export function splitFee(amount: bigint, cfg: FeeSplitConfig): FeeSplit {
  const total = cfg.holderShareBps + cfg.buybackBps + cfg.reserveBps;
  if (total > 10_000) throw new Error("Fee split bps exceed 100%");
  if (amount < 0n) throw new Error("Negative fee");
  const holders = (amount * BigInt(cfg.holderShareBps)) / 10_000n;
  const buyback = (amount * BigInt(cfg.buybackBps)) / 10_000n;
  const reserve = (amount * BigInt(cfg.reserveBps)) / 10_000n;
  return { holders, buyback, reserve, operations: amount - holders - buyback - reserve };
}

/** Trader's share of profit (USD 1e6) */
export function traderShare(profit: bigint, profitSplitBps: number): bigint {
  if (profit <= 0n) return 0n;
  return (profit * BigInt(profitSplitBps)) / 10_000n;
}

/** Apply a $STEWRA payment discount to a USD price */
export function discountedPrice(price: bigint, discountBps: number): bigint {
  return price - (price * BigInt(discountBps)) / 10_000n;
}
