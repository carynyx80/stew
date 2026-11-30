import type { Prisma, PrismaClient } from "@prisma/client";
import { newId } from "../lib/util.js";

/**
 * Double-entry ledger. Account codes:
 *  Assets (debit-normal):   company_wallet_usdc, treasury_stewra
 *  Liabilities/equity/revenue (credit-normal): challenge_revenue, holder_rewards_pool, buyback_pool,
 *     payout_reserve, operations, payouts_payable, rewards_payable, owner_capital
 */
export const LA = {
  WALLET_USDC: "company_wallet_usdc",
  TREASURY_STEWRA: "treasury_stewra",
  CHALLENGE_REVENUE: "challenge_revenue",
  HOLDER_POOL: "holder_rewards_pool",
  BUYBACK_POOL: "buyback_pool",
  PAYOUT_RESERVE: "payout_reserve",
  OPERATIONS: "operations",
  PAYOUTS_PAYABLE: "payouts_payable",
  REWARDS_PAYABLE: "rewards_payable",
  OWNER_CAPITAL: "owner_capital",
} as const;

export const DEBIT_NORMAL = new Set<string>([LA.WALLET_USDC, LA.TREASURY_STEWRA]);

export interface LedgerLine {
  account: string;
  side: "DEBIT" | "CREDIT";
  amount: bigint;
}

type Tx = Prisma.TransactionClient | PrismaClient;

export const dr = (account: string, amount: bigint): LedgerLine => ({ account, side: "DEBIT", amount });
export const cr = (account: string, amount: bigint): LedgerLine => ({ account, side: "CREDIT", amount });

/** Post a balanced transaction. Zero-amount lines are dropped; throws if unbalanced. */
export async function postTxn(tx: Tx, opts: { ref?: string; memo?: string; lines: LedgerLine[]; at?: Date }): Promise<string> {
  const lines = opts.lines.filter((l) => l.amount !== 0n);
  let d = 0n;
  let c = 0n;
  for (const l of lines) {
    if (l.amount < 0n) throw new Error(`Negative ledger amount on ${l.account}`);
    if (l.side === "DEBIT") d += l.amount;
    else c += l.amount;
  }
  if (d !== c) throw new Error(`Unbalanced ledger txn: debits ${d} != credits ${c}`);
  const txnId = newId();
  if (lines.length === 0) return txnId;
  await tx.ledgerEntry.createMany({
    data: lines.map((l) => ({
      txnId,
      account: l.account,
      side: l.side,
      amount: l.amount,
      ref: opts.ref ?? null,
      memo: opts.memo ?? null,
      ...(opts.at ? { createdAt: opts.at } : {}),
    })),
  });
  return txnId;
}

export interface LedgerBalances {
  /** natural balance per account (debit-normal: debits - credits; credit-normal: credits - debits) */
  byAccount: Record<string, bigint>;
  totalDebits: bigint;
  totalCredits: bigint;
}

export async function ledgerBalances(tx: Tx): Promise<LedgerBalances> {
  const rows = await tx.ledgerEntry.groupBy({ by: ["account", "side"], _sum: { amount: true } });
  const byAccount: Record<string, bigint> = {};
  let totalDebits = 0n;
  let totalCredits = 0n;
  for (const r of rows) {
    const amt = r._sum.amount ?? 0n;
    const sign = (r.side === "DEBIT") === DEBIT_NORMAL.has(r.account) ? 1n : -1n;
    byAccount[r.account] = (byAccount[r.account] ?? 0n) + sign * amt;
    if (r.side === "DEBIT") totalDebits += amt;
    else totalCredits += amt;
  }
  for (const k of Object.values(LA)) byAccount[k] ??= 0n;
  return { byAccount, totalDebits, totalCredits };
}

/** Transactions whose debits != credits (should always be empty). */
export async function unbalancedTxns(tx: Tx): Promise<string[]> {
  const rows = await tx.$queryRaw<{ txnId: string }[]>`
    SELECT "txnId" FROM "LedgerEntry"
    GROUP BY "txnId"
    HAVING SUM(CASE WHEN side = 'DEBIT' THEN amount ELSE -amount END) <> 0`;
  return rows.map((r) => r.txnId);
}
