import { fmtPx, fmtSz, formatFixed, USD_DECIMALS } from "@stewra/shared";

/** usd6 string|bigint -> "$1,234.56" */
export function usdFmt(v: string | bigint | null | undefined, opts: { sign?: boolean; decimals?: number } = {}): string {
  if (v === null || v === undefined || v === "") return "—";
  const b = typeof v === "bigint" ? v : BigInt(v);
  const d = opts.decimals ?? 2;
  const step = 10n ** BigInt(USD_DECIMALS - d);
  const neg = b < 0n;
  const a = neg ? -b : b;
  const rounded = ((a + step / 2n) / step) * step;
  const [i, f = ""] = formatFixed(rounded, USD_DECIMALS, d).split(".");
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const s = `$${int}${d > 0 ? "." + f.slice(0, d).padEnd(d, "0") : ""}`;
  if (neg) return `-${s}`;
  return opts.sign && b > 0n ? `+${s}` : s;
}

/** usd6 -> plain number (DISPLAY ONLY, e.g. animations). Never use for money math. */
export function usdToNumber(v: string | bigint | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  return Number(typeof v === "bigint" ? v : BigInt(v)) / 1e6;
}

export function pxFmt(v: string | bigint | null | undefined, maxFrac = 4): string {
  if (v === null || v === undefined || v === "") return "—";
  const s = fmtPx(typeof v === "bigint" ? v : BigInt(v));
  const [i, f = ""] = s.split(".");
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = f.slice(0, maxFrac).padEnd(2, "0");
  return `${int}.${frac}`;
}

export function szFmt(v: string | bigint | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  return fmtSz(typeof v === "bigint" ? v : BigInt(v));
}

export function bpsFmt(bps: number, decimals = 1): string {
  return `${(bps / 100).toFixed(decimals)}%`;
}

export function shortAddr(a?: string | null): string {
  if (!a) return "";
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function accountLabel(n: number): string {
  return `#${n.toString().padStart(4, "0")}`;
}
