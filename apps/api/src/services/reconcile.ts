import { utcDayKey } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { LA, ledgerBalances, unbalancedTxns } from "./ledger.js";

export interface ReconcileResult {
  ok: boolean;
  internalOk: boolean;
  unbalancedTxns: string[];
  totalDebits: string;
  totalCredits: string;
  ledgerWalletUsdc: string;
  onchainWalletUsdc: string | null;
  inflightBroadcast: string;
  /** usd6 the chain is short versus the ledger (positive = missing funds) */
  deficit: string | null;
  issues: string[];
  at: string;
}

/**
 * Reconciliation (nightly + on demand):
 *  - internal: total debits == total credits and every txn balanced (both modes)
 *  - live: ledger company_wallet_usdc minus in-flight (BROADCAST) payouts must be <= on-chain USDC.
 *    A surplus (e.g. unmatched deposits or owner top-ups) is reported but tolerated.
 * Any mismatch auto-pauses payouts and claims.
 */
export class ReconcileService {
  last: ReconcileResult | null = null;
  private lastDay: string | null = null;
  constructor(private ctx: AppContext) {}

  async run(actor = "system"): Promise<ReconcileResult> {
    const { prisma, config, chain, settings, log } = this.ctx;
    const [bal, unbalanced] = await Promise.all([ledgerBalances(prisma), unbalancedTxns(prisma)]);
    const issues: string[] = [];
    const internalOk = bal.totalDebits === bal.totalCredits && unbalanced.length === 0;
    if (!internalOk) issues.push("Ledger does not balance internally");
    const ledgerWallet = bal.byAccount[LA.WALLET_USDC] ?? 0n;
    const [pi, ci] = await Promise.all([
      prisma.payout.aggregate({ where: { status: "BROADCAST" }, _sum: { amount: true } }),
      prisma.rewardClaim.aggregate({ where: { status: "BROADCAST" }, _sum: { amount: true } }),
    ]);
    const inflight = (pi._sum.amount ?? 0n) + (ci._sum.amount ?? 0n);
    let onchain: bigint | null = null;
    let deficit: bigint | null = null;
    if (config.mode === "live" && chain && config.usdcAddress) {
      try {
        const units = await chain.erc20Balance(config.usdcAddress, config.companyWallet);
        onchain = config.usdcDecimals === 6 ? units : (units * 1_000_000n) / 10n ** BigInt(config.usdcDecimals);
        deficit = ledgerWallet - inflight - onchain;
        if (deficit > 0n) issues.push(`On-chain USDC is short of the ledger by ${deficit} (usd6)`);
      } catch (err) {
        issues.push(`Could not read on-chain balance: ${String(err).slice(0, 120)}`);
      }
    }
    const mismatch = !internalOk || (deficit !== null && deficit > 0n);
    const res: ReconcileResult = {
      ok: !mismatch,
      internalOk,
      unbalancedTxns: unbalanced,
      totalDebits: bal.totalDebits.toString(),
      totalCredits: bal.totalCredits.toString(),
      ledgerWalletUsdc: ledgerWallet.toString(),
      onchainWalletUsdc: onchain === null ? null : onchain.toString(),
      inflightBroadcast: inflight.toString(),
      deficit: deficit === null ? null : deficit.toString(),
      issues,
      at: new Date(this.ctx.clock.now()).toISOString(),
    };
    this.last = res;
    this.lastDay = utcDayKey(this.ctx.clock.now());
    await this.ctx.audit("reconcile", res as unknown as Record<string, unknown>, actor);
    if (mismatch) {
      log.error({ issues }, "ALERT: reconciliation mismatch, pausing payouts and claims");
      await settings.set("autoPause", { payouts: "Reconciliation mismatch", claims: "Reconciliation mismatch" });
    }
    return res;
  }

  async maybeNightly() {
    if (this.lastDay !== utcDayKey(this.ctx.clock.now())) await this.run();
  }
}
