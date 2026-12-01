import type { StatsDTO } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { dec } from "../lib/util.js";
import { LA, ledgerBalances } from "./ledger.js";

export class StatsService {
  private cache: { at: number; v: StatsDTO } | null = null;
  constructor(private ctx: AppContext) {}

  invalidate() {
    this.cache = null;
  }

  async get(): Promise<StatsDTO> {
    if (this.cache && Date.now() - this.cache.at < 5_000) return this.cache.v;
    const v = await this.compute();
    this.cache = { at: Date.now(), v };
    return v;
  }

  private async compute(): Promise<StatsDTO> {
    const { prisma, rewards, payouts, config, clock } = this.ctx;
    const [sold, passed, failed, paid, claimed, burned, bal, owed, wallet, active, funded, holders] = await Promise.all([
      prisma.challengeIntent.count({ where: { status: "ACTIVATED" } }),
      prisma.account.count({ where: { kind: "CHALLENGE", status: "PASSED" } }),
      prisma.account.count({ where: { kind: "CHALLENGE", status: "FAILED" } }),
      prisma.payout.aggregate({ where: { status: "CONFIRMED" }, _sum: { amount: true } }),
      prisma.rewardClaim.aggregate({ where: { status: "CONFIRMED" }, _sum: { amount: true } }),
      prisma.buyback.findMany({ where: { status: "CONFIRMED" }, select: { stewraBurned: true } }),
      ledgerBalances(prisma),
      payouts.owedTotal(),
      payouts.walletBalance(),
      prisma.account.findMany({ where: { status: "ACTIVE" }, distinct: ["userId"], select: { userId: true } }),
      prisma.account.findMany({ where: { status: "FUNDED" }, distinct: ["userId"], select: { userId: true } }),
      prisma.holderBalance.aggregate({ where: { balance: { gt: 0 }, paper: config.mode === "paper" }, _count: { _all: true }, _sum: { balance: true } }),
    ]);
    const decided = passed + failed;
    const nowS = Math.floor(clock.now() / 1000);
    return {
      mode: config.mode,
      challengesSold: sold,
      passRateBps: decided > 0 ? Math.floor((passed * 10_000) / decided) : 0,
      totalPaidToTraders: (paid._sum.amount ?? 0n).toString(),
      totalPaidToHolders: (claimed._sum.amount ?? 0n).toString(),
      holderRewardsAccrued: rewards.totalReleased(nowS).toString(),
      holderEmissionPerSecondScaled: rewards.emissionScaled(nowS).toString(),
      totalBurned: burned.reduce((a, b) => a + dec(b.stewraBurned), 0n).toString(),
      reserveBalance: (bal.byAccount[LA.PAYOUT_RESERVE] ?? 0n).toString(),
      owedPayouts: owed.toString(),
      companyWalletBalance: wallet === null ? null : wallet.toString(),
      activeTraders: active.length,
      fundedTraders: funded.length,
      holderCount: holders._count._all,
      holderEligibleSupply: holders._sum.balance ? dec(holders._sum.balance).toString() : "0",
      updatedAt: new Date(clock.now()).toISOString(),
    };
  }
}
