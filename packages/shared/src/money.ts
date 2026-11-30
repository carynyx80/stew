/**
 * Fixed-point money math. NEVER use floats for money.
 *  - USD amounts: bigint with 6 decimals (USDC base units).  1 USD = 1_000_000n
 *  - Prices:      bigint with 8 decimals.                    1.0  = 100_000_000n
 *  - Sizes:       bigint with 8 decimals (base asset units).  1.0  = 100_000_000n
 *  - BPS:         plain number/bigint, 10_000 = 100%.
 */
export const USD_DECIMALS = 6;
export const PX_DECIMALS = 8;
export const SZ_DECIMALS = 8;
export const USD_ONE = 10n ** 6n;
export const PX_ONE = 10n ** 8n;
export const SZ_ONE = 10n ** 8n;
export const BPS_ONE = 10_000n;
/** px(1e8) * sz(1e8) = 1e16 -> usd(1e6): divide by 1e10 */
const NOTIONAL_DIV = 10n ** 10n;

/** Parse a decimal string ("123.456", "-1.2", "1e-3" not supported) to a scaled bigint. Truncates extra precision toward zero. */
export function parseFixed(value: string | number | bigint, decimals: number): bigint {
  if (typeof value === "bigint") return value * 10n ** BigInt(decimals);
  let s = typeof value === "number" ? numberToPlain(value) : value.trim();
  if (!/^-?\d*(\.\d*)?$/.test(s) || s === "" || s === "-" || s === ".") throw new Error(`Invalid decimal: ${value}`);
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  const [int = "0", frac = ""] = s.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const out = BigInt(int || "0") * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
  return neg ? -out : out;
}

function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Invalid number: ${n}`);
  // toFixed(12) avoids exponent notation for typical market values
  return Math.abs(n) < 1e21 ? n.toFixed(12) : BigInt(Math.trunc(n)).toString();
}

/** Format a scaled bigint to a decimal string, trimming trailing zeros (keeps at least `minFrac`). */
export function formatFixed(value: bigint, decimals: number, minFrac = 0): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const int = abs / base;
  let frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, "0");
  return `${neg ? "-" : ""}${int.toString()}${frac ? "." + frac : ""}`;
}

export const usd = (v: string | number | bigint) => parseFixed(v, USD_DECIMALS);
export const px = (v: string | number | bigint) => parseFixed(v, PX_DECIMALS);
export const sz = (v: string | number | bigint) => parseFixed(v, SZ_DECIMALS);
export const fmtUsd = (v: bigint, minFrac = 2) => formatFixed(roundTo(v, USD_DECIMALS, 2), USD_DECIMALS, minFrac);
export const fmtPx = (v: bigint) => formatFixed(v, PX_DECIMALS);
export const fmtSz = (v: bigint) => formatFixed(v, SZ_DECIMALS);

/** Round a scaled value to `places` decimals (half away from zero). */
export function roundTo(v: bigint, decimals: number, places: number): bigint {
  if (places >= decimals) return v;
  const step = 10n ** BigInt(decimals - places);
  const half = step / 2n;
  const r = v >= 0n ? ((v + half) / step) * step : -(((-v + half) / step) * step);
  return r;
}

/** Notional USD (1e6) of size (1e8) at price (1e8). Always non-negative for positive inputs. */
export function notional(price: bigint, size: bigint): bigint {
  return (abs(price) * abs(size)) / NOTIONAL_DIV;
}

/** PnL in USD (1e6). side: 1 long, -1 short. */
export function pnl(entry: bigint, exit: bigint, size: bigint, side: 1 | -1): bigint {
  return ((exit - entry) * abs(size) * BigInt(side)) / NOTIONAL_DIV;
}

export function mulBps(amount: bigint, bps: bigint | number): bigint {
  return (amount * BigInt(bps)) / BPS_ONE;
}

export function abs(v: bigint): bigint {
  return v < 0n ? -v : v;
}
export function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}
export function max(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/** Ratio a/b expressed in bps (integer). b must be non-zero. */
export function ratioBps(a: bigint, b: bigint): bigint {
  if (b === 0n) return 0n;
  return (a * BPS_ONE) / b;
}

/** Convert USD (1e6) to token base units with `tokenDecimals` (e.g. USDC 6 -> unchanged). */
export function usdToTokenUnits(amount: bigint, tokenDecimals: number): bigint {
  if (tokenDecimals === USD_DECIMALS) return amount;
  if (tokenDecimals > USD_DECIMALS) return amount * 10n ** BigInt(tokenDecimals - USD_DECIMALS);
  return amount / 10n ** BigInt(USD_DECIMALS - tokenDecimals);
}
export function tokenUnitsToUsd(amount: bigint, tokenDecimals: number): bigint {
  if (tokenDecimals === USD_DECIMALS) return amount;
  if (tokenDecimals > USD_DECIMALS) return amount / 10n ** BigInt(tokenDecimals - USD_DECIMALS);
  return amount * 10n ** BigInt(USD_DECIMALS - tokenDecimals);
}
