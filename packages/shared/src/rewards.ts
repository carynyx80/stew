/**
 * Holder rewards accrue per second, pro-rata to $STEWRA balances.
 *
 * Model: each holder-share amount is streamed linearly over `streamSeconds`.
 * A global index (USD 1e6 per token base unit, scaled by 1e18) increases as rewards
 * are distributed. A holder's accrued amount = balance * (index - holderIndexAtLastUpdate) / 1e18.
 */
export const REWARD_INDEX_SCALE = 10n ** 18n;
export const DEFAULT_STREAM_SECONDS = 7 * 24 * 3600;

export interface RewardStream {
  /** USD 1e6 total to stream */
  amount: bigint;
  startSec: number;
  endSec: number;
}

/** Amount of a stream released between [fromSec, toSec) */
export function streamReleased(s: RewardStream, fromSec: number, toSec: number): bigint {
  const a = Math.max(fromSec, s.startSec);
  const b = Math.min(toSec, s.endSec);
  if (b <= a) return 0n;
  const dur = BigInt(s.endSec - s.startSec);
  if (dur === 0n) return s.amount;
  // compute cumulative release at b and a to avoid rounding drift
  const cum = (t: number) => (s.amount * BigInt(Math.min(Math.max(t - s.startSec, 0), s.endSec - s.startSec))) / dur;
  return cum(b) - cum(a);
}

/** Current per-second emission (USD 1e6 per second, may be fractional so returned scaled by 1e6 => "micro-usd per sec * 1e6") */
export function emissionPerSecondScaled(streams: RewardStream[], nowSec: number): bigint {
  let total = 0n;
  for (const s of streams) {
    if (nowSec >= s.startSec && nowSec < s.endSec) {
      total += (s.amount * 1_000_000n) / BigInt(Math.max(1, s.endSec - s.startSec));
    }
  }
  return total;
}

/** New global index after distributing `released` over `totalEligible` token base units. */
export function advanceIndex(index: bigint, released: bigint, totalEligible: bigint): bigint {
  if (totalEligible <= 0n || released <= 0n) return index;
  return index + (released * REWARD_INDEX_SCALE) / totalEligible;
}

/** Rewards earned by a holder since their last checkpoint */
export function earnedSince(balance: bigint, index: bigint, holderIndex: bigint): bigint {
  if (balance <= 0n || index <= holderIndex) return 0n;
  return (balance * (index - holderIndex)) / REWARD_INDEX_SCALE;
}

/** A holder's current earning rate in USD 1e6 per second, scaled by 1e6 */
export function holderRatePerSecondScaled(balance: bigint, totalEligible: bigint, emissionScaled: bigint): bigint {
  if (totalEligible <= 0n) return 0n;
  return (emissionScaled * balance) / totalEligible;
}
