import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

export const newId = () => randomUUID();
export const randomNonce = (bytes = 16) => randomBytes(bytes).toString("hex");

/** Prisma Decimal (integer valued) -> bigint */
export function dec(v: Prisma.Decimal | string | number | bigint | null | undefined): bigint {
  if (v === null || v === undefined) return 0n;
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  if (typeof v === "string") return BigInt(v.split(".")[0]!);
  return BigInt(v.toFixed(0));
}
/** bigint -> Prisma Decimal input */
export const toDec = (v: bigint) => new Prisma.Decimal(v.toString());

export const s = (v: bigint) => v.toString();
export const sOrNull = (v: bigint | null | undefined) => (v === null || v === undefined ? null : v.toString());
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function pnlFromJson(j: unknown): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  if (j && typeof j === "object") {
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      try {
        out[k] = BigInt(String(v));
      } catch {
        /* ignore malformed */
      }
    }
  }
  return out;
}
export function pnlToJson(p: Record<string, bigint>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) out[k] = v.toString();
  return out;
}

/** Simple keyed async mutex: serializes work per key. */
export class KeyedMutex {
  private chains = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => {
      if (this.chains.get(key) === tail) this.chains.delete(key);
    });
    return next;
  }
}

export const lower = (a: string) => a.toLowerCase();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const padNum = (n: number) => n.toString().padStart(4, "0");
