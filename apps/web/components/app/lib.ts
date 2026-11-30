import { clsx, type ClassValue } from "clsx";
import { formatFixed, ratioBps, STALE_FEED_MS, usd, type MarketTickDTO } from "@stewra/shared";
import { api, ApiError } from "@/lib/api";

export function cn(...v: ClassValue[]) {
  return clsx(v);
}

/** The backend answered, but not with the STEWRA contract (wrong service or partial deploy). */
export class IncompatibleApiError extends Error {
  constructor() {
    super("The API response doesn't match the STEWRA contract.");
  }
}

/** GET a list endpoint; a non-array body means the backend doesn't speak the STEWRA contract. */
export async function apiList<T>(path: string): Promise<T[]> {
  const r = await api<unknown>(path);
  if (!Array.isArray(r)) throw new IncompatibleApiError();
  return r as T[];
}

/** True when an error means the API itself is unreachable (network / proxy failure), not a 4xx. */
export function isUnreachable(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof IncompatibleApiError) return true;
  if (err instanceof ApiError) return err.status >= 500 || err.status === 0;
  return true; // TypeError: Failed to fetch, etc.
}

export function errMsg(err: unknown): string {
  if (!err) return "";
  if (err instanceof ApiError) {
    // The API sends { error: CODE, message }; api() puts the human message on err.message.
    const hasServerMessage = !!err.body && typeof err.body === "object" && "message" in (err.body as object);
    if (err.status >= 500 && !hasServerMessage) return "Can't reach the STEWRA API right now.";
    return err.message;
  }
  if (err && typeof err === "object" && "shortMessage" in err && typeof (err as { shortMessage: unknown }).shortMessage === "string") {
    return (err as { shortMessage: string }).shortMessage;
  }
  if (err instanceof Error) {
    if (/user (rejected|denied)/i.test(err.message)) return "Request rejected in your wallet.";
    if (/failed to fetch|network/i.test(err.message)) return "Can't reach the STEWRA API right now.";
    return err.message.split("\n")[0];
  }
  return String(err);
}

export function isUserRejection(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /user (rejected|denied)|rejected the request/i.test(m);
}

/**
 * Records the first time an object identity was seen. Used to decide whether a WebSocket push
 * or a polled response is the more recent version of the same account.
 */
const seen = new WeakMap<object, number>();
export function seenAt(o: object): number {
  let t = seen.get(o);
  if (t === undefined) {
    t = Date.now();
    seen.set(o, t);
  }
  return t;
}

/** a / b in bps, clamped to 0..10000, as a number (display only). */
export function usedBps(a: string | bigint, b: string | bigint): number {
  const A = typeof a === "bigint" ? a : BigInt(a || "0");
  const B = typeof b === "bigint" ? b : BigInt(b || "0");
  if (B <= 0n) return 0;
  const r = Number(ratioBps(A < 0n ? 0n : A, B));
  return Math.max(0, Math.min(10_000, r));
}

/** Format token base units with grouping, `frac` decimals (truncated). */
export function tokenFmt(units: string | bigint | null | undefined, decimals: number, frac = 2): string {
  if (units === null || units === undefined || units === "") return "—";
  const b = typeof units === "bigint" ? units : BigInt(units);
  const s = formatFixed(b, decimals, frac);
  const [i, f = ""] = s.split(".");
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac > 0 ? `${int}.${f.slice(0, frac).padEnd(frac, "0")}` : int;
}

export const DECIMAL_RE = /^\d+(\.\d+)?$/;
export function isDecimal(s: string): boolean {
  return DECIMAL_RE.test(s.trim());
}

/** Human USD string ("249.50") -> usd6 string, or null when invalid. */
export function usdInputToUnits(s: string): string | null {
  if (!isDecimal(s)) return null;
  return usd(s.trim()).toString();
}

export function unitsToUsdInput(units: string): string {
  try {
    return formatFixed(BigInt(units), 6);
  } catch {
    return "";
  }
}

export function isTickStale(t: MarketTickDTO | undefined, now = Date.now()): boolean {
  if (!t || !t.mid) return true;
  return t.stale || (t.ts > 0 && now - t.ts > STALE_FEED_MS);
}

/** 24h change in bps vs prevDayPx (display only). */
export function changeBps(t: MarketTickDTO | undefined): number | null {
  if (!t?.mid || !t.prevDayPx) return null;
  const mid = BigInt(t.mid);
  const prev = BigInt(t.prevDayPx);
  if (prev === 0n) return null;
  return Number(((mid - prev) * 10_000n) / prev);
}

export function dateFmt(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined || iso === "") return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function dayFmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function pctFromBps(bps: number, decimals = 1): string {
  return `${(bps / 100).toFixed(decimals)}%`;
}

export function signedPct(bps: number, decimals = 2): string {
  const s = (bps / 100).toFixed(decimals);
  return bps > 0 ? `+${s}%` : `${s}%`;
}

export function randomNonce(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
