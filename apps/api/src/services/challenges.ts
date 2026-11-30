import { randomInt } from "node:crypto";
import type { ChallengeIntent, Prisma } from "@prisma/client";
import {
  PX_ONE,
  USD_ONE,
  discountedPrice,
  splitFee,
  tokenUnitsToUsd,
  usdToTokenUnits,
  utcDayKey,
  type ChallengeIntentDTO,
  type CreateIntentBody,
  type PayToken,
} from "@stewra/shared";
import type { z } from "zod";
import type { AppContext } from "../context.js";
import { ROUTER_ABI } from "../chain/chain.js";
import { badRequest, conflict, forbidden, notFound, unavailable } from "../lib/errors.js";
import { dec, newId, toDec } from "../lib/util.js";
import { LA, cr, dr, postTxn } from "./ledger.js";

export interface SessionUser {
  id: string;
  address: `0x${string}`;
}

const PAPER_TOKEN = "paper-usdc";

export class ChallengeService {
  constructor(private ctx: AppContext) {}

  intentDTO(i: ChallengeIntent): ChallengeIntentDTO {
    return {
      id: i.id,
      tierId: i.tierId,
      payWith: i.payWith,
      amountUnits: dec(i.amountUnits).toString(),
      tokenAddress: (i.tokenAddress as `0x${string}` | null) ?? null,
      tokenDecimals: i.tokenDecimals,
      priceUsd: i.priceUsd.toString(),
      to: this.ctx.config.companyWallet,
      status: i.status,
      confirmations: i.confirmations,
      requiredConfirmations: i.simulated ? 0 : this.ctx.config.depositConfirmations,
      txHash: i.txHash,
      accountId: i.accountId,
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
      mode: this.ctx.config.mode,
    };
  }

  private async quoteStewraUnits(priceUsd: bigint): Promise<bigint> {
    const { config, chain } = this.ctx;
    if (config.mode === "live" && chain && config.dexRouter && config.usdcAddress && config.stewraAddress) {
      try {
        const amounts = await chain.publicClient.readContract({
          address: config.dexRouter,
          abi: ROUTER_ABI,
          functionName: "getAmountsOut",
          args: [usdToTokenUnits(priceUsd, config.usdcDecimals), [config.usdcAddress, config.stewraAddress]],
        });
        const out = amounts[amounts.length - 1];
        if (out && out > 0n) return out;
      } catch (err) {
        this.ctx.log.warn({ err: String(err) }, "router quote failed, falling back to STEWRA_USD_PRICE");
      }
    }
    if (!config.stewraUsdPrice || config.stewraUsdPrice <= 0n) throw unavailable("Paying with STEWRA is not available right now");
    // tokens = usd / price ; usd6 -> token base units
    return (priceUsd * 10n ** BigInt(config.stewraDecimals) * PX_ONE) / (config.stewraUsdPrice * USD_ONE);
  }

  async createIntent(user: SessionUser, body: z.output<typeof CreateIntentBody>): Promise<ChallengeIntentDTO> {
    const { prisma, settings, config, clock } = this.ctx;
    if (settings.pauses.sales) throw unavailable("Challenge sales are paused", "SALES_PAUSED");
    const u = await prisma.user.findUnique({ where: { id: user.id } });
    if (!u || u.isBanned) throw forbidden("This wallet is banned");
    const tier = settings.tier(body.tierId);
    if (!tier || !tier.enabled) throw badRequest("Unknown or disabled tier");
    if (settings.rules.oneActivePerTierPerWallet) {
      const active = await prisma.account.count({ where: { userId: user.id, tierId: tier.id, kind: "CHALLENGE", status: "ACTIVE" } });
      if (active > 0) throw conflict("You already have an active challenge on this tier", "ONE_ACTIVE_PER_TIER");
    }
    const now = clock.now();
    const payWith: PayToken = body.payWith;
    // reuse an existing unexpired pending intent for the same tier/token
    const existing = await prisma.challengeIntent.findFirst({
      where: { userId: user.id, tierId: tier.id, payWith, status: "PENDING", expiresAt: { gt: new Date(now) } },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return this.intentDTO(existing);
    const recent = await prisma.challengeIntent.count({ where: { userId: user.id, createdAt: { gt: new Date(now - 3_600_000) } } });
    if (recent >= 20) throw conflict("Too many checkout attempts, try again later", "RATE_LIMIT");

    let priceUsd = BigInt(tier.price);
    let base: bigint;
    let tokenAddress: string | null;
    let decimals: number;
    let noiseMax: bigint;
    if (payWith === "USDC") {
      decimals = config.usdcDecimals;
      tokenAddress = config.usdcAddress?.toLowerCase() ?? null;
      base = usdToTokenUnits(priceUsd, decimals);
      // sub-cent unique-ifier: up to 0.009999 USDC
      noiseMax = decimals >= 6 ? 10n ** BigInt(decimals - 2) - 1n : 0n;
    } else {
      if (config.mode === "live" && !config.stewraAddress) throw unavailable("STEWRA token not configured");
      priceUsd = discountedPrice(priceUsd, settings.fees.stewraDiscountBps);
      decimals = config.stewraDecimals;
      tokenAddress = config.stewraAddress?.toLowerCase() ?? null;
      base = await this.quoteStewraUnits(priceUsd);
      noiseMax = decimals > 6 ? 10n ** BigInt(decimals - 6) - 1n : 0n;
    }
    let amount = base;
    for (let attempt = 0; attempt < 20; attempt++) {
      const noise = noiseMax > 0n ? BigInt(randomInt(1, Number(noiseMax > 1_000_000_000n ? 1_000_000_000n : noiseMax) + 1)) : 0n;
      amount = base + noise;
      const clash = await prisma.challengeIntent.count({
        where: { sender: user.address.toLowerCase(), payWith, amountUnits: toDec(amount), status: { in: ["PENDING", "CONFIRMING", "EXPIRED"] } },
      });
      if (clash === 0) break;
    }
    const row = await prisma.challengeIntent.create({
      data: {
        userId: user.id,
        tierId: tier.id,
        payWith,
        priceUsd,
        accountSize: BigInt(tier.accountSize),
        amountUnits: toDec(amount),
        tokenAddress,
        tokenDecimals: decimals,
        sender: user.address.toLowerCase(),
        simulated: config.mode === "paper",
        expiresAt: new Date(now + config.intentTtlMinutes * 60_000),
        createdAt: new Date(now),
      },
    });
    return this.intentDTO(row);
  }

  async getIntent(user: SessionUser, id: string): Promise<ChallengeIntentDTO> {
    const i = await this.ctx.prisma.challengeIntent.findUnique({ where: { id } });
    if (!i || i.userId !== user.id) throw notFound("Intent not found");
    return this.intentDTO(await this.expireIfNeeded(i));
  }

  async listMine(user: SessionUser): Promise<ChallengeIntentDTO[]> {
    const rows = await this.ctx.prisma.challengeIntent.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50 });
    return rows.map((r) => this.intentDTO(r));
  }

  private async expireIfNeeded(i: ChallengeIntent) {
    if (i.status === "PENDING" && i.expiresAt.getTime() < this.ctx.clock.now()) {
      return this.ctx.prisma.challengeIntent.update({ where: { id: i.id }, data: { status: "EXPIRED" } });
    }
    return i;
  }

  async expireStale() {
    await this.ctx.prisma.challengeIntent.updateMany({
      where: { status: "PENDING", expiresAt: { lt: new Date(this.ctx.clock.now()) } },
      data: { status: "EXPIRED" },
    });
  }

  /** Paper mode: simulate the fake-USDC deposit and run the exact same activation path as live. */
  async paperPay(user: SessionUser, id: string): Promise<ChallengeIntentDTO> {
    const { prisma, config, clock } = this.ctx;
    if (config.mode !== "paper") throw forbidden("Paper payments are only available in paper mode");
    const i = await prisma.challengeIntent.findUnique({ where: { id } });
    if (!i || i.userId !== user.id) throw notFound("Intent not found");
    if (i.status === "ACTIVATED") return this.intentDTO(i);
    if (i.status === "EXPIRED" || i.expiresAt.getTime() < clock.now()) throw conflict("Intent expired, create a new one", "EXPIRED");
    if (this.ctx.settings.pauses.sales) throw unavailable("Challenge sales are paused", "SALES_PAUSED");
    const dep = await prisma.deposit.upsert({
      where: { txHash_logIndex: { txHash: `paper:${i.id}`, logIndex: 0 } },
      create: {
        txHash: `paper:${i.id}`,
        logIndex: 0,
        blockNumber: 0n,
        blockHash: "paper",
        token: i.tokenAddress ?? PAPER_TOKEN,
        from: i.sender,
        to: config.companyWallet.toLowerCase(),
        amountUnits: i.amountUnits,
        status: "CONFIRMED",
        intentId: i.id,
        simulated: true,
        createdAt: new Date(clock.now()),
      },
      update: {},
    });
    await this.activateFromDeposit(dep.id);
    const after = await prisma.challengeIntent.findUniqueOrThrow({ where: { id } });
    return this.intentDTO(after);
  }

  /** Find the intent a confirmed deposit pays for (sender + token + exact amount). */
  async matchIntent(tx: Prisma.TransactionClient, dep: { from: string; token: string; amountUnits: Prisma.Decimal; intentId: string | null }) {
    if (dep.intentId) return tx.challengeIntent.findUnique({ where: { id: dep.intentId } });
    const tokenIsUsdc = this.ctx.config.usdcAddress && dep.token === this.ctx.config.usdcAddress.toLowerCase();
    return tx.challengeIntent.findFirst({
      where: {
        sender: dep.from.toLowerCase(),
        payWith: tokenIsUsdc ? "USDC" : "STEWRA",
        amountUnits: dep.amountUnits,
        // late payments to an expired (never activated) intent still activate: the money was received
        status: { in: ["PENDING", "CONFIRMING", "EXPIRED"] },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * THE activation path (paper and live). Idempotent per deposit. In one DB transaction:
   *  account creation, ledger (wallet <- revenue, then fee split), holder RewardStream, intent/deposit status.
   */
  async activateFromDeposit(depositId: string): Promise<string | null> {
    const { prisma, settings, config, clock, log } = this.ctx;
    const now = clock.now();
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Deposit" WHERE id = ${depositId} FOR UPDATE`;
      const dep = await tx.deposit.findUnique({ where: { id: depositId } });
      if (!dep || dep.status === "ACTIVATED" || dep.status === "ORPHANED") return null;
      const intent = await this.matchIntent(tx, dep);
      if (!intent) {
        await tx.deposit.update({ where: { id: dep.id }, data: { status: "UNMATCHED" } });
        await tx.auditLog.create({ data: { action: "deposit_unmatched", data: { depositId: dep.id, txHash: dep.txHash, from: dep.from, amount: dec(dep.amountUnits).toString() } } });
        return null;
      }
      await tx.$queryRaw`SELECT id FROM "ChallengeIntent" WHERE id = ${intent.id} FOR UPDATE`;
      const fresh = await tx.challengeIntent.findUniqueOrThrow({ where: { id: intent.id } });
      if (fresh.status === "ACTIVATED") {
        await tx.deposit.update({ where: { id: dep.id }, data: { status: "UNMATCHED", intentId: fresh.id } });
        return null;
      }
      const isUsdc = fresh.payWith === "USDC";
      // revenue booked: USDC -> actual units received (exact on-chain amount); STEWRA -> quoted USD value
      const revenue = isUsdc ? tokenUnitsToUsd(dec(dep.amountUnits), fresh.tokenDecimals) : fresh.priceUsd;
      const size = fresh.accountSize;
      const accountId = newId();
      await tx.account.create({
        data: {
          id: accountId,
          userId: fresh.userId,
          tierId: fresh.tierId,
          kind: "CHALLENGE",
          phase: 1,
          status: "ACTIVE",
          startingBalance: size,
          balance: size,
          dayStartEquity: size,
          dayKey: utcDayKey(now),
          highWaterMark: size,
          intentId: fresh.id,
          createdAt: new Date(now),
        },
      });
      const split = splitFee(revenue, settings.feeSplit);
      const ref = `intent:${fresh.id}`;
      await postTxn(tx, {
        ref,
        memo: `Challenge ${fresh.tierId} paid in ${fresh.payWith}${dep.simulated ? " (paper)" : ""}`,
        lines: [dr(isUsdc ? LA.WALLET_USDC : LA.TREASURY_STEWRA, revenue), cr(LA.CHALLENGE_REVENUE, revenue)],
      });
      await postTxn(tx, {
        ref,
        memo: "Challenge fee split",
        lines: [
          dr(LA.CHALLENGE_REVENUE, revenue),
          cr(LA.HOLDER_POOL, split.holders),
          cr(LA.BUYBACK_POOL, split.buyback),
          cr(LA.PAYOUT_RESERVE, split.reserve),
          cr(LA.OPERATIONS, split.operations),
        ],
      });
      let stream = null;
      if (split.holders > 0n) {
        stream = await tx.rewardStream.create({
          data: {
            amount: split.holders,
            startAt: new Date(now),
            endAt: new Date(now + config.rewardStreamSeconds * 1000),
            source: "challenge",
            ref,
          },
        });
      }
      await tx.challengeIntent.update({
        where: { id: fresh.id },
        data: { status: "ACTIVATED", accountId, activatedAt: new Date(now), txHash: dep.simulated ? null : dep.txHash },
      });
      await tx.deposit.update({ where: { id: dep.id }, data: { status: "ACTIVATED", intentId: fresh.id } });
      await tx.auditLog.create({ data: { action: "challenge_activated", actor: fresh.sender, data: { intentId: fresh.id, accountId, revenue: revenue.toString(), simulated: dep.simulated } } });
      return { accountId, stream, userId: fresh.userId, intentId: fresh.id };
    });
    if (!result) return null;
    log.info({ accountId: result.accountId, intentId: result.intentId }, "challenge activated");
    if (result.stream) this.ctx.rewards.addStream(result.stream);
    await this.ctx.engine.addAccount(result.accountId);
    const intent = await prisma.challengeIntent.findUnique({ where: { id: result.intentId } });
    if (intent) this.ctx.hub.sendToUser(result.userId, { type: "intent", data: this.intentDTO(intent) });
    return result.accountId;
  }

  /** Live: user hint that a tx was sent; checked immediately by the watcher. */
  async txHint(user: SessionUser, id: string, txHash: `0x${string}`): Promise<ChallengeIntentDTO> {
    const { prisma, watcher } = this.ctx;
    const i = await prisma.challengeIntent.findUnique({ where: { id } });
    if (!i || i.userId !== user.id) throw notFound("Intent not found");
    if (i.status !== "ACTIVATED") {
      await prisma.challengeIntent.update({ where: { id }, data: { txHash } });
      if (watcher) await watcher.checkTx(txHash).catch((err) => this.ctx.log.warn({ err: String(err) }, "tx hint check failed"));
    }
    return this.intentDTO(await prisma.challengeIntent.findUniqueOrThrow({ where: { id } }));
  }
}
