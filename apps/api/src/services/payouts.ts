import type { Payout, Prisma, RewardClaim } from "@prisma/client";
import {
  PAYOUT_TYPES,
  max,
  traderShare,
  usdToTokenUnits,
  type PayoutBody,
  type PayoutDTO,
  type PayoutEligibilityDTO,
  type PayoutFeedItemDTO,
  type TypedDataPayload,
} from "@stewra/shared";
import type { z } from "zod";
import type { AppContext } from "../context.js";
import { DAY_MS, nowSec } from "../lib/clock.js";
import { ApiError, badRequest, conflict, notFound } from "../lib/errors.js";
import type { Job } from "../lib/queue.js";
import { dec, padNum, toDec } from "../lib/util.js";
import type { AccState } from "../engine/engine.js";
import { LA, cr, dr, ledgerBalances, postTxn } from "./ledger.js";
import type { SessionUser } from "./challenges.js";
import { consumeSigNonce, issueSigNonce, sigDomain, verifyTyped } from "./sig.js";

const OPEN_STATUSES = ["PENDING", "REVIEW", "APPROVED", "BROADCAST"] as const;
type Tx = Prisma.TransactionClient;

interface Eligibility {
  dto: PayoutEligibilityDTO;
  acc: AccState | null;
  profit: bigint;
  share: bigint;
}

/** Common shape of Payout / RewardClaim rows for the shared on-chain worker. */
type OutRow = Pick<Payout, "id" | "status" | "amount" | "txHash" | "prevTxHashes" | "txNonce" | "maxFeePerGas" | "maxPriorityFeePerGas" | "sentBlock" | "attempts"> & {
  to: `0x${string}`;
};

export class PayoutService {
  private walletCache: { at: number; v: bigint | null } | null = null;
  private running = false;

  constructor(private ctx: AppContext) {}

  async enqueue(job: Job) {
    await this.ctx.queue.push(job);
    // paper mode: process promptly (no chain latency to wait for)
    if (this.ctx.config.mode === "paper") setImmediate(() => void this.runOnce());
  }

  payoutDTO(p: Payout): PayoutDTO {
    return {
      id: p.id,
      accountId: p.accountId,
      grossProfit: p.grossProfit.toString(),
      amount: p.amount.toString(),
      status: p.status,
      txHash: p.txHash,
      failReason: p.failReason,
      createdAt: p.createdAt.toISOString(),
      confirmedAt: p.confirmedAt?.toISOString() ?? null,
      simulated: p.simulated,
    };
  }

  // ---------------------------------------------------------------- eligibility

  private async sumSince(where: Prisma.PayoutWhereInput, sinceMs: number) {
    const agg = await this.ctx.prisma.payout.aggregate({
      where: { ...where, createdAt: { gt: new Date(sinceMs) }, status: { notIn: ["FAILED", "REJECTED"] } },
      _sum: { amount: true },
    });
    return agg._sum.amount ?? 0n;
  }

  async evaluate(user: SessionUser, accountId: string): Promise<Eligibility> {
    const { engine, prisma, settings, config, clock } = this.ctx;
    const live = engine.get(accountId);
    const now = clock.now();
    const split = settings.fees.profitSplitBps;
    const base: PayoutEligibilityDTO = {
      accountId,
      eligible: false,
      reasons: [],
      profit: "0",
      traderShare: "0",
      profitSplitBps: split,
      minUsd: config.payoutMinUsd.toString(),
      nextEligibleAt: null,
    };
    if (!live || live.userId !== user.id) {
      const row = await prisma.account.findUnique({ where: { id: accountId } });
      if (!row || row.userId !== user.id) throw notFound("Account not found");
      base.reasons.push("Account is not an active funded account");
      return { dto: base, acc: null, profit: 0n, share: 0n };
    }
    const acc = live;
    const reasons: string[] = [];
    if (acc.kind !== "FUNDED" || acc.status !== "FUNDED") reasons.push("Payouts are only available on funded accounts");
    const u = await prisma.user.findUnique({ where: { id: user.id } });
    if (!u || u.isBanned) reasons.push("Account is not in good standing");
    if (acc.positions.size > 0) reasons.push("Close all positions before requesting a payout");
    const since = acc.lastPayoutAt ?? acc.fundedAt ?? acc.createdAt;
    const next = since + config.payoutMinDays * DAY_MS;
    if (now < next) reasons.push(`Payouts are available every ${config.payoutMinDays} days`);
    const c = engine.calc(acc);
    const profit = max(0n, c.equity - acc.startingBalance);
    const share = traderShare(profit, split);
    if (share < config.payoutMinUsd) reasons.push(`Minimum payout is $${(config.payoutMinUsd / 1_000_000n).toString()} (trader share)`);
    const r = engine.evaluate(acc, c.equity);
    if (!r.metrics.consistencyOk) reasons.push("Consistency rule not met: no single day may exceed the allowed share of profit");
    const open = await prisma.payout.count({ where: { accountId, status: { in: [...OPEN_STATUSES] } } });
    if (open > 0) reasons.push("A payout for this account is already in progress");
    const userSum = await this.sumSince({ userId: user.id }, now - DAY_MS);
    if (userSum + share > config.userDailyPayoutLimit) reasons.push("Daily payout limit for this wallet reached");
    const globalSum = await this.sumSince({}, now - DAY_MS);
    if (globalSum + share > config.globalDailyPayoutLimit) reasons.push("Global daily payout limit reached, try again later");
    if (settings.pauses.payouts) reasons.push("Payouts are temporarily paused");
    const dto: PayoutEligibilityDTO = {
      ...base,
      eligible: reasons.length === 0,
      reasons,
      profit: profit.toString(),
      traderShare: share.toString(),
      nextEligibleAt: new Date(next).toISOString(),
    };
    return { dto, acc, profit, share };
  }

  async eligibility(user: SessionUser, accountId: string) {
    return (await this.evaluate(user, accountId)).dto;
  }

  async typedData(user: SessionUser, accountId: string, amount?: string): Promise<TypedDataPayload<"PayoutRequest">> {
    const ev = await this.evaluate(user, accountId);
    const { nonce, deadline } = await issueSigNonce(this.ctx, user.address, "payout");
    return {
      domain: sigDomain(this.ctx),
      types: PAYOUT_TYPES,
      primaryType: "PayoutRequest",
      message: { wallet: user.address, accountId, amount: amount ?? ev.profit.toString(), nonce, deadline: deadline.toString() },
    };
  }

  // ---------------------------------------------------------------- request

  async request(user: SessionUser, body: z.output<typeof PayoutBody>): Promise<PayoutDTO> {
    const { prisma, engine, config, clock } = this.ctx;
    if (BigInt(body.deadline) < BigInt(nowSec(clock))) throw badRequest("Signature deadline passed", "EXPIRED");
    const amount = BigInt(body.amount);
    const ok = await verifyTyped(
      {
        address: user.address,
        domain: sigDomain(this.ctx),
        types: PAYOUT_TYPES,
        primaryType: "PayoutRequest",
        message: { wallet: user.address, accountId: body.accountId, amount, nonce: body.nonce, deadline: BigInt(body.deadline) },
        signature: body.signature as `0x${string}`,
      },
      this.ctx,
    );
    if (!ok) throw badRequest("Invalid signature", "BAD_SIGNATURE");

    const payout = await engine.withLock(body.accountId, async () => {
      const ev = await this.evaluate(user, body.accountId);
      if (!ev.dto.eligible || !ev.acc) throw new ApiError(409, "NOT_ELIGIBLE", ev.dto.reasons.join("; ") || "Not eligible", ev.dto);
      if (amount !== ev.profit) throw badRequest(`Amount must equal the full withdrawable profit (${ev.profit.toString()})`, "AMOUNT_MISMATCH");
      const acc = ev.acc;
      const review = ev.share > config.manualReviewThreshold;
      const now = clock.now();
      return prisma.$transaction(async (tx) => {
        await consumeSigNonce(tx, this.ctx, body.nonce, user.address, "payout");
        const p = await tx.payout.create({
          data: {
            userId: user.id,
            accountId: acc.id,
            grossProfit: ev.profit,
            amount: ev.share,
            wallet: user.address.toLowerCase(),
            status: review ? "REVIEW" : "PENDING",
            sigNonce: body.nonce,
            simulated: config.mode === "paper",
            createdAt: new Date(now),
          },
        });
        await engine.applyPayoutReset(tx, acc, ev.profit);
        await postTxn(tx, { ref: `payout:${p.id}`, memo: "Funded payout requested", lines: [dr(LA.PAYOUT_RESERVE, ev.share), cr(LA.PAYOUTS_PAYABLE, ev.share)] });
        await tx.auditLog.create({
          data: { action: "payout_requested", actor: user.address.toLowerCase(), data: { payoutId: p.id, accountId: acc.id, gross: ev.profit.toString(), share: ev.share.toString(), review } },
        });
        return p;
      });
    });
    if (payout.status === "PENDING") await this.enqueue({ kind: "payout", id: payout.id });
    const acc = engine.get(body.accountId);
    if (acc) engine.emit("account", { accountId: acc.id, userId: acc.userId, force: true });
    return this.payoutDTO(payout);
  }

  async list(user: SessionUser) {
    const rows = await this.ctx.prisma.payout.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((p) => this.payoutDTO(p));
  }

  feedItem(p: Payout & { account: { number: number } }): PayoutFeedItemDTO {
    return {
      id: p.id,
      label: `Trader #${padNum(p.account.number)}`,
      amount: p.amount.toString(),
      txHash: p.txHash,
      simulated: p.simulated,
      createdAt: (p.confirmedAt ?? p.createdAt).toISOString(),
    };
  }

  async feed(): Promise<PayoutFeedItemDTO[]> {
    const rows = await this.ctx.prisma.payout.findMany({
      where: { status: "CONFIRMED" },
      orderBy: { confirmedAt: "desc" },
      take: 50,
      include: { account: { select: { number: true } } },
    });
    return rows.map((r) => this.feedItem(r));
  }

  // ---------------------------------------------------------------- reserve / balances

  /** Company USDC balance: on-chain (live, cached 30s) or the simulated paper wallet (ledger). */
  async walletBalance(): Promise<bigint | null> {
    const { config, chain, prisma } = this.ctx;
    if (config.mode === "paper") return (await ledgerBalances(prisma)).byAccount[LA.WALLET_USDC] ?? 0n;
    if (!chain || !config.usdcAddress) return null;
    if (this.walletCache && Date.now() - this.walletCache.at < 30_000) return this.walletCache.v;
    try {
      const units = await chain.erc20Balance(config.usdcAddress, config.companyWallet);
      const v = units; // USDC base units == usd6 when decimals == 6
      const usd6 = config.usdcDecimals === 6 ? v : (v * 1_000_000n) / 10n ** BigInt(config.usdcDecimals);
      this.walletCache = { at: Date.now(), v: usd6 };
      return usd6;
    } catch (err) {
      this.ctx.log.warn({ err: String(err) }, "wallet balance read failed");
      return this.walletCache?.v ?? null;
    }
  }

  /** Owed = open payouts + trader share of every funded account's current positive profit. */
  async owedTotal(): Promise<bigint> {
    const { prisma, engine, settings } = this.ctx;
    const agg = await prisma.payout.aggregate({ where: { status: { in: [...OPEN_STATUSES] } }, _sum: { amount: true } });
    let owed = agg._sum.amount ?? 0n;
    for (const acc of engine.active.values()) {
      if (acc.kind !== "FUNDED") continue;
      const profit = engine.calc(acc).equity - acc.startingBalance;
      owed += traderShare(profit, settings.fees.profitSplitBps);
    }
    return owed;
  }

  async reserveStatus() {
    const [owed, wallet, bal] = await Promise.all([this.owedTotal(), this.walletBalance(), ledgerBalances(this.ctx.prisma)]);
    const reserve = bal.byAccount[LA.PAYOUT_RESERVE] ?? 0n;
    const ok = wallet === null ? true : owed <= reserve + wallet;
    return { ok, owed, reserve, wallet };
  }

  /** Periodic solvency guard: auto-pause payouts (and alert) when owed > reserve + available USDC. */
  async checkReserve() {
    const rs = await this.reserveStatus();
    if (!rs.ok) await this.autoPause("Owed payouts exceed reserve + available USDC", { owed: rs.owed.toString(), reserve: rs.reserve.toString(), wallet: String(rs.wallet) });
    return rs;
  }

  async autoPause(reason: string, data: Record<string, unknown>) {
    const { settings, log } = this.ctx;
    if (settings.autoPause.payouts) return;
    await settings.set("autoPause", { ...settings.autoPause, payouts: reason });
    log.error({ reason, ...data }, "ALERT: payouts auto-paused");
    await this.ctx.audit("payouts_auto_paused", { reason, ...data }, "system");
  }

  // ---------------------------------------------------------------- worker

  /** Re-queue rows that still need work (boot + periodic). */
  async requeueOpen() {
    const { prisma } = this.ctx;
    const [ps, cs] = await Promise.all([
      prisma.payout.findMany({ where: { status: { in: ["PENDING", "APPROVED"] } }, select: { id: true } }),
      prisma.rewardClaim.findMany({ where: { status: { in: ["PENDING", "APPROVED"] } }, select: { id: true } }),
    ]);
    for (const p of ps) await this.ctx.queue.push({ kind: "payout", id: p.id });
    for (const c of cs) await this.ctx.queue.push({ kind: "claim", id: c.id });
  }

  /** Drain the queue once (also used by tests). */
  async runOnce() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.ctx.queue.size();
      for (let i = 0; i < n; i++) {
        const job = await this.ctx.queue.pop();
        if (!job) break;
        try {
          await this.process(job);
        } catch (err) {
          this.ctx.log.error({ err, job }, "payout job failed");
        }
      }
      if (this.ctx.config.mode === "live") await this.monitorBroadcasts();
    } finally {
      this.running = false;
    }
  }

  private async process(job: Job) {
    const { prisma, settings, config } = this.ctx;
    const row = job.kind === "payout" ? await prisma.payout.findUnique({ where: { id: job.id } }) : await prisma.rewardClaim.findUnique({ where: { id: job.id } });
    if (!row) return;
    if (row.status === "PENDING") {
      const paused = job.kind === "payout" ? settings.pauses.payouts : settings.pauses.claims;
      if (paused) return; // stays PENDING; re-queued by requeueOpen after unpause
      if (job.kind === "payout") {
        const rs = await this.reserveStatus();
        if (!rs.ok) {
          await this.autoPause("Owed payouts exceed reserve + available USDC", { owed: rs.owed.toString(), reserve: rs.reserve.toString(), wallet: String(rs.wallet) });
          return;
        }
      }
      const moved = await this.setStatus(job.kind, row.id, "PENDING", { status: "APPROVED" });
      if (!moved) return;
    } else if (row.status !== "APPROVED") {
      return;
    }
    if (config.mode === "paper") {
      await this.confirm(job.kind, row.id, null, true);
      return;
    }
    await this.broadcast(job.kind, row.id);
  }

  private async setStatus(kind: Job["kind"], id: string, from: string, data: Record<string, unknown>) {
    const r =
      kind === "payout"
        ? await this.ctx.prisma.payout.updateMany({ where: { id, status: from as Payout["status"] }, data })
        : await this.ctx.prisma.rewardClaim.updateMany({ where: { id, status: from as RewardClaim["status"] }, data });
    return r.count === 1;
  }

  private outRow(kind: Job["kind"], r: Payout | RewardClaim): OutRow {
    return { ...r, to: (kind === "payout" ? (r as Payout).wallet : (r as RewardClaim).address) as `0x${string}` };
  }

  /** Live: send USDC from the company wallet (trader's / holder's own wallet only). */
  private async broadcast(kind: Job["kind"], id: string) {
    const { chain, config, prisma } = this.ctx;
    if (!chain || !chain.canSend || !config.usdcAddress) return; // stays APPROVED until a wallet is configured
    // claim the row atomically so a duplicate job can never double-send
    const claimed = await this.setStatus(kind, id, "APPROVED", { status: "BROADCAST" });
    if (!claimed) return;
    const row = kind === "payout" ? await prisma.payout.findUniqueOrThrow({ where: { id } }) : await prisma.rewardClaim.findUniqueOrThrow({ where: { id } });
    const out = this.outRow(kind, row);
    try {
      const sent = await chain.sendErc20(config.usdcAddress, out.to, usdToTokenUnits(out.amount, config.usdcDecimals));
      const data = {
        txHash: sent.hash,
        txNonce: sent.nonce,
        maxFeePerGas: toDec(sent.maxFeePerGas),
        maxPriorityFeePerGas: toDec(sent.maxPriorityFeePerGas),
        sentBlock: sent.sentBlock,
        attempts: out.attempts + 1,
      };
      if (kind === "payout") await prisma.payout.update({ where: { id }, data });
      else await prisma.rewardClaim.update({ where: { id }, data });
      await this.ctx.audit(`${kind}_broadcast`, { id, txHash: sent.hash, nonce: sent.nonce }, "system");
    } catch (err) {
      // Never auto-retry an ambiguous send (it may have reached the mempool): park as FAILED for admin review.
      const failReason = `send error: ${String(err).slice(0, 300)}`;
      if (kind === "payout") await prisma.payout.update({ where: { id }, data: { status: "FAILED", failReason } });
      else await prisma.rewardClaim.update({ where: { id }, data: { status: "FAILED", failReason } });
      await this.ctx.audit(`${kind}_send_error`, { id, error: failReason }, "system");
      this.ctx.log.error({ id, kind }, "payout send failed; parked for admin review");
    }
  }

  /** Live: confirm / fail / gas-bump broadcast transactions. */
  async monitorBroadcasts() {
    const { chain, prisma, config } = this.ctx;
    if (!chain || !config.usdcAddress) return;
    const rows: [Job["kind"], Payout | RewardClaim][] = [
      ...(await prisma.payout.findMany({ where: { status: "BROADCAST", txHash: { not: null } } })).map((r) => ["payout", r] as [Job["kind"], Payout]),
      ...(await prisma.rewardClaim.findMany({ where: { status: "BROADCAST", txHash: { not: null } } })).map((r) => ["claim", r] as [Job["kind"], RewardClaim]),
    ];
    outer: for (const [kind, r] of rows) {
      const out = this.outRow(kind, r);
      try {
        // an earlier (replaced) hash may be the one that got mined
        for (const h of out.prevTxHashes) {
          const st = await chain.txStatus(h as `0x${string}`, out.sentBlock ?? 0n, 1_000_000);
          if (st === "confirmed") {
            await this.confirm(kind, out.id, h, false);
            continue outer;
          }
        }
        const st = await chain.txStatus(out.txHash as `0x${string}`, out.sentBlock ?? 0n, config.gasBumpBlocks);
        if (st === "confirmed") await this.confirm(kind, out.id, out.txHash, false);
        else if (st === "reverted") {
          const data = { status: "FAILED" as const, failReason: "transaction reverted" };
          if (kind === "payout") await prisma.payout.update({ where: { id: out.id }, data });
          else await prisma.rewardClaim.update({ where: { id: out.id }, data });
          await this.ctx.audit(`${kind}_reverted`, { id: out.id, txHash: out.txHash }, "system");
        } else if (st === "stuck" && out.txNonce !== null && out.maxFeePerGas && out.maxPriorityFeePerGas) {
          const sent = await chain.sendErc20(config.usdcAddress, out.to, usdToTokenUnits(out.amount, config.usdcDecimals), {
            nonce: out.txNonce,
            maxFeePerGas: dec(out.maxFeePerGas),
            maxPriorityFeePerGas: dec(out.maxPriorityFeePerGas),
          });
          const data = {
            txHash: sent.hash,
            prevTxHashes: [...out.prevTxHashes, out.txHash!],
            maxFeePerGas: toDec(sent.maxFeePerGas),
            maxPriorityFeePerGas: toDec(sent.maxPriorityFeePerGas),
            sentBlock: sent.sentBlock,
            attempts: out.attempts + 1,
          };
          if (kind === "payout") await prisma.payout.update({ where: { id: out.id }, data });
          else await prisma.rewardClaim.update({ where: { id: out.id }, data });
          await this.ctx.audit(`${kind}_gas_bumped`, { id: out.id, old: out.txHash, new: sent.hash }, "system");
        }
      } catch (err) {
        this.ctx.log.warn({ err: String(err), id: out.id }, "broadcast monitor error");
      }
    }
  }

  /** Mark CONFIRMED and post the settlement ledger entry (payable -> wallet). */
  private async confirm(kind: Job["kind"], id: string, txHash: string | null, simulated: boolean) {
    const { prisma, clock } = this.ctx;
    const done = await prisma.$transaction(async (tx) => {
      if (kind === "payout") {
        await tx.$queryRaw`SELECT id FROM "Payout" WHERE id = ${id} FOR UPDATE`;
        const p = await tx.payout.findUniqueOrThrow({ where: { id } });
        if (p.status === "CONFIRMED") return null;
        await tx.payout.update({ where: { id }, data: { status: "CONFIRMED", txHash, simulated, confirmedAt: new Date(clock.now()) } });
        await postTxn(tx, { ref: `payout:${id}`, memo: simulated ? "Payout settled (paper)" : `Payout settled ${txHash}`, lines: [dr(LA.PAYOUTS_PAYABLE, p.amount), cr(LA.WALLET_USDC, p.amount)] });
        return p;
      }
      await tx.$queryRaw`SELECT id FROM "RewardClaim" WHERE id = ${id} FOR UPDATE`;
      const c = await tx.rewardClaim.findUniqueOrThrow({ where: { id } });
      if (c.status === "CONFIRMED") return null;
      await tx.rewardClaim.update({ where: { id }, data: { status: "CONFIRMED", txHash, simulated, confirmedAt: new Date(clock.now()) } });
      await postTxn(tx, { ref: `claim:${id}`, memo: simulated ? "Claim settled (paper)" : `Claim settled ${txHash}`, lines: [dr(LA.REWARDS_PAYABLE, c.amount), cr(LA.WALLET_USDC, c.amount)] });
      return c;
    });
    if (!done) return;
    await this.ctx.audit(`${kind}_confirmed`, { id, txHash, simulated }, "system");
    if (kind === "payout") {
      const p = await prisma.payout.findUnique({ where: { id }, include: { account: { select: { number: true } } } });
      if (p) {
        this.ctx.hub.broadcast({ type: "payout", data: this.feedItem(p) });
        this.ctx.stats.invalidate();
      }
    }
  }

  // ---------------------------------------------------------------- admin

  async adminList(status?: string) {
    const rows = await this.ctx.prisma.payout.findMany({
      where: status ? { status: status as Payout["status"] } : {},
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { user: { select: { address: true } }, account: { select: { number: true } } },
    });
    return rows.map((p) => ({ ...this.payoutDTO(p), wallet: p.wallet, accountNumber: p.account.number, reviewNote: p.reviewNote }));
  }

  /** Approve (REVIEW/FAILED -> APPROVED, queued) or reject (-> REJECTED, profit restored, ledger reversed). */
  async decide(admin: string, id: string, approve: boolean, reason?: string) {
    const { prisma, engine } = this.ctx;
    const p = await prisma.payout.findUnique({ where: { id } });
    if (!p) throw notFound("Payout not found");
    if (p.status !== "REVIEW" && p.status !== "FAILED") throw conflict(`Payout is ${p.status}, nothing to decide`);
    if (approve) {
      const ok = await this.setStatus("payout", id, p.status, { status: "APPROVED", decidedBy: admin, reviewNote: reason ?? null, failReason: null });
      if (!ok) throw conflict("Payout changed, retry");
      await this.ctx.audit("payout_approved", { id, reason }, admin);
      await this.enqueue({ kind: "payout", id });
    } else {
      await engine.withLock(p.accountId, () =>
        prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Payout" WHERE id = ${id} FOR UPDATE`;
          const fresh = await tx.payout.findUniqueOrThrow({ where: { id } });
          if (fresh.status !== "REVIEW" && fresh.status !== "FAILED") throw conflict("Payout changed, retry");
          await tx.payout.update({ where: { id }, data: { status: "REJECTED", decidedBy: admin, reviewNote: reason ?? null } });
          await engine.applyPayoutRestore(tx, p.accountId, p.grossProfit);
          await postTxn(tx, { ref: `payout:${id}`, memo: "Payout rejected (reversal)", lines: [dr(LA.PAYOUTS_PAYABLE, p.amount), cr(LA.PAYOUT_RESERVE, p.amount)] });
        }),
      );
      await this.ctx.audit("payout_rejected", { id, reason }, admin);
    }
    const after = await prisma.payout.findUniqueOrThrow({ where: { id } });
    return this.payoutDTO(after);
  }
}

export type { Tx };
