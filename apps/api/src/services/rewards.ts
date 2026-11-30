import { randomBytes } from "node:crypto";
import type { Prisma, RewardClaim, RewardStream as RewardStreamRow } from "@prisma/client";
import { parseAbiItem } from "viem";
import {
  CLAIM_TYPES,
  DEAD_ADDRESS,
  REWARD_INDEX_SCALE,
  advanceIndex,
  earnedSince,
  emissionPerSecondScaled,
  holderRatePerSecondScaled,
  streamReleased,
  type ClaimBody,
  type RewardClaimDTO,
  type RewardStream,
  type RewardsMeDTO,
  type TypedDataPayload,
} from "@stewra/shared";
import type { z } from "zod";
import type { AppContext } from "../context.js";
import { nowSec } from "../lib/clock.js";
import { badRequest, forbidden, unavailable } from "../lib/errors.js";
import { KeyedMutex, dec, toDec } from "../lib/util.js";
import { LA, cr, dr, postTxn } from "./ledger.js";
import type { SessionUser } from "./challenges.js";
import { consumeSigNonce, issueSigNonce, sigDomain, verifyTyped } from "./sig.js";

const STATE_KEY = "reward_state";
const HOLDERS_CURSOR = "stewra_holders";
const ZERO = "0x0000000000000000000000000000000000000000";
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

interface RewardState {
  index: bigint;
  lastSec: number;
  /** usd6 released but not yet distributable (rounding dust / no holders) */
  carry: bigint;
}

type Tx = Prisma.TransactionClient;

/**
 * Holder revenue share. Holder-pool amounts stream linearly (RewardStream) and are distributed
 * pro-rata to eligible $STEWRA balances via a global index (shared advanceIndex / earnedSince).
 * Balances are normalized to 1e9 sub-units per whole token so the 1e18 index keeps micro-dollar
 * precision even for a large supply; leftover dust is carried forward, never lost.
 */
export class RewardsService {
  private streams: RewardStream[] = [];
  private state: RewardState = { index: 0n, lastSec: 0, carry: 0n };
  private totalEligible = 0n; // normalized units
  private totalEligibleRaw = 0n; // token base units
  private lastSnapshotAt: Date | null = null;
  private mutex = new KeyedMutex();
  private readonly divisor: bigint;

  constructor(private ctx: AppContext) {
    const d = ctx.config.stewraDecimals;
    this.divisor = d > 9 ? 10n ** BigInt(d - 9) : 1n;
  }

  private norm(raw: bigint) {
    return raw / this.divisor;
  }

  async load() {
    const { prisma, clock } = this.ctx;
    const rows = await prisma.rewardStream.findMany();
    this.streams = rows.map(toStream);
    const st = await prisma.setting.findUnique({ where: { key: STATE_KEY } });
    if (st && st.value && typeof st.value === "object") {
      const v = st.value as Record<string, string | number>;
      this.state = { index: BigInt(v.index ?? 0), lastSec: Number(v.lastSec ?? nowSec(clock)), carry: BigInt(v.carry ?? 0) };
    } else {
      const first = this.streams.reduce((m, s) => Math.min(m, s.startSec), nowSec(clock));
      this.state = { index: 0n, lastSec: first, carry: 0n };
    }
    await this.recomputeTotals();
    const snap = await prisma.holderSnapshot.findFirst({ orderBy: { takenAt: "desc" } });
    this.lastSnapshotAt = snap?.takenAt ?? null;
  }

  addStream(row: RewardStreamRow) {
    this.streams.push(toStream(row));
  }

  private async recomputeTotals() {
    const agg = await this.ctx.prisma.holderBalance.findMany({ select: { balance: true } });
    let raw = 0n;
    let n = 0n;
    for (const h of agg) {
      const b = dec(h.balance);
      raw += b;
      n += this.norm(b);
    }
    this.totalEligibleRaw = raw;
    this.totalEligible = n;
  }

  /** Released usd6 between two instants across all streams. */
  releasedBetween(fromSec: number, toSec: number) {
    let r = 0n;
    for (const s of this.streams) r += streamReleased(s, fromSec, toSec);
    return r;
  }

  totalReleased(atSec = nowSec(this.ctx.clock)) {
    let r = 0n;
    for (const s of this.streams) r += streamReleased(s, s.startSec, atSec);
    return r;
  }

  emissionScaled(atSec = nowSec(this.ctx.clock)) {
    return emissionPerSecondScaled(this.streams, atSec);
  }

  /** Pure: state advanced to `atSec` (not persisted). */
  private advanced(atSec: number): RewardState {
    const s = this.state;
    if (atSec <= s.lastSec) return s;
    const pool = this.releasedBetween(s.lastSec, atSec) + s.carry;
    if (this.totalEligible <= 0n) return { index: s.index, lastSec: atSec, carry: pool };
    const index = advanceIndex(s.index, pool, this.totalEligible);
    const distributed = ((index - s.index) * this.totalEligible) / REWARD_INDEX_SCALE;
    return { index, lastSec: atSec, carry: pool - distributed };
  }

  private async persistState(tx: Tx | null, st: RewardState) {
    this.state = st;
    const value = { index: st.index.toString(), lastSec: st.lastSec, carry: st.carry.toString() };
    const db = tx ?? this.ctx.prisma;
    await db.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value }, update: { value } });
  }

  /**
   * Change holder balances (snapshot or paper faucet). Each changed holder is checkpointed at the
   * current index BEFORE the balance changes, then totals are recomputed.
   */
  async applyBalances(updates: Map<string, bigint>, opts: { paper: boolean; snapshot: boolean }) {
    await this.mutex.run("rewards", async () => {
      const { prisma, clock } = this.ctx;
      const st = this.advanced(nowSec(clock));
      await prisma.$transaction(async (tx) => {
        await this.persistState(tx, st);
        for (const [addrRaw, bal] of updates) {
          const address = addrRaw.toLowerCase();
          const h = await tx.holderBalance.findUnique({ where: { address } });
          if (!h) {
            if (bal <= 0n) continue;
            await tx.holderBalance.create({ data: { address, balance: toDec(bal), rewardIndex: toDec(st.index), paper: opts.paper } });
            continue;
          }
          const earned = earnedSince(this.norm(dec(h.balance)), st.index, dec(h.rewardIndex));
          await tx.holderBalance.update({
            where: { address },
            data: { balance: toDec(bal), rewardIndex: toDec(st.index), accrued: h.accrued + earned },
          });
        }
      });
      await this.recomputeTotals();
      if (opts.snapshot) {
        const count = await prisma.holderBalance.count({ where: { balance: { gt: 0 } } });
        const snap = await prisma.holderSnapshot.create({
          data: { takenAt: new Date(clock.now()), totalEligible: toDec(this.totalEligibleRaw), holderCount: count, rewardIndex: toDec(st.index), simulated: opts.paper },
        });
        this.lastSnapshotAt = snap.takenAt;
      }
    });
  }

  private excluded(): Set<string> {
    const c = this.ctx.config;
    return new Set([c.companyWallet.toLowerCase(), DEAD_ADDRESS.toLowerCase(), ZERO, ...c.lpExclude]);
  }

  /** Paper: seed demo holders so accrual is demonstrable. Idempotent. */
  async seedPaperHolders() {
    const count = await this.ctx.prisma.holderBalance.count();
    if (count > 0) return;
    const one = 10n ** BigInt(this.ctx.config.stewraDecimals);
    const updates = new Map<string, bigint>();
    const amounts = [250_000n, 120_000n, 80_000n, 40_000n, 10_000n];
    for (const a of amounts) updates.set(`0x${randomBytes(20).toString("hex")}`, a * one);
    await this.applyBalances(updates, { paper: true, snapshot: true });
  }

  /** Paper faucet: top the caller up to PAPER_FAUCET_STEWRA demo tokens. */
  async paperFaucet(user: SessionUser): Promise<RewardsMeDTO> {
    if (this.ctx.config.mode !== "paper") throw forbidden("The faucet is only available in paper mode");
    const target = this.ctx.config.paperFaucetStewra * 10n ** BigInt(this.ctx.config.stewraDecimals);
    const h = await this.ctx.prisma.holderBalance.findUnique({ where: { address: user.address.toLowerCase() } });
    if (!h || dec(h.balance) < target) await this.applyBalances(new Map([[user.address.toLowerCase(), target]]), { paper: true, snapshot: false });
    return this.me(user.address);
  }

  /** Periodic snapshot (every HOLDER_SNAPSHOT_MS). Live: enumerate holders from Transfer logs + balanceOf. */
  async snapshot() {
    const { config, chain, prisma, log } = this.ctx;
    if (config.mode === "paper" || !chain || !config.stewraAddress) {
      // paper: balances only change via faucet; still record a snapshot row with fresh totals
      await this.applyBalances(new Map(), { paper: true, snapshot: true });
      return;
    }
    const token = config.stewraAddress;
    try {
      const head = await chain.publicClient.getBlockNumber();
      const cur = await prisma.chainCursor.findUnique({ where: { id: HOLDERS_CURSOR } });
      let from = cur ? cur.blockNumber + 1n : (config.stewraStartBlock ?? 0n);
      const seen = new Set<string>();
      // bounded catch-up per pass
      for (let i = 0; i < 10 && from <= head; i++) {
        const to = from + 5_000n > head ? head : from + 5_000n;
        const logs = await chain.publicClient.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to });
        for (const l of logs) {
          const a = l.args as { from?: string; to?: string };
          if (a.from) seen.add(a.from.toLowerCase());
          if (a.to) seen.add(a.to.toLowerCase());
        }
        await prisma.chainCursor.upsert({ where: { id: HOLDERS_CURSOR }, create: { id: HOLDERS_CURSOR, blockNumber: to }, update: { blockNumber: to } });
        from = to + 1n;
      }
      const known = await prisma.holderBalance.findMany({ select: { address: true } });
      for (const k of known) seen.add(k.address);
      const excluded = this.excluded();
      const updates = new Map<string, bigint>();
      const list = [...seen];
      for (let i = 0; i < list.length; i += 20) {
        const chunk = list.slice(i, i + 20);
        const bals = await Promise.all(chunk.map((a) => (excluded.has(a) ? Promise.resolve(0n) : chain.erc20Balance(token, a as `0x${string}`))));
        chunk.forEach((a, j) => updates.set(a, bals[j]!));
      }
      await this.applyBalances(updates, { paper: false, snapshot: true });
    } catch (err) {
      log.warn({ err: String(err) }, "holder snapshot failed");
    }
  }

  async me(address: string): Promise<RewardsMeDTO> {
    const now = this.ctx.clock.now();
    const st = this.advanced(Math.floor(now / 1000));
    const h = await this.ctx.prisma.holderBalance.findUnique({ where: { address: address.toLowerCase() } });
    const bal = h ? dec(h.balance) : 0n;
    const accrued = h ? h.accrued + earnedSince(this.norm(bal), st.index, dec(h.rewardIndex)) : 0n;
    const emission = this.emissionScaled(Math.floor(now / 1000));
    return {
      balance: bal.toString(),
      tokenDecimals: this.ctx.config.stewraDecimals,
      shareBps: this.totalEligibleRaw > 0n ? Number((bal * 10_000n) / this.totalEligibleRaw) : 0,
      ratePerSecondScaled: holderRatePerSecondScaled(bal, this.totalEligibleRaw, emission).toString(),
      accrued: accrued.toString(),
      claimed: (h?.claimed ?? 0n).toString(),
      asOf: now,
      lastSnapshotAt: this.lastSnapshotAt?.toISOString() ?? null,
    };
  }

  async typedData(user: SessionUser, amount?: string): Promise<TypedDataPayload<"RewardClaim">> {
    const me = await this.me(user.address);
    const amt = amount ?? me.accrued;
    const { nonce, deadline } = await issueSigNonce(this.ctx, user.address, "claim");
    return {
      domain: sigDomain(this.ctx),
      types: CLAIM_TYPES,
      primaryType: "RewardClaim",
      message: { wallet: user.address, amount: amt, nonce, deadline: deadline.toString() },
    };
  }

  claimDTO(c: RewardClaim): RewardClaimDTO {
    return { id: c.id, amount: c.amount.toString(), status: c.status, txHash: c.txHash, createdAt: c.createdAt.toISOString(), simulated: c.simulated };
  }

  async claim(user: SessionUser, body: z.output<typeof ClaimBody>): Promise<RewardClaimDTO> {
    const { prisma, settings, config, clock } = this.ctx;
    if (settings.pauses.claims) throw unavailable("Reward claims are paused", "CLAIMS_PAUSED");
    const u = await prisma.user.findUnique({ where: { id: user.id } });
    if (!u || u.isBanned) throw forbidden("This wallet is banned");
    const amount = BigInt(body.amount);
    if (amount < config.minClaimUsd) throw badRequest(`Minimum claim is ${config.minClaimUsd / 1_000_000n} USD`, "BELOW_MIN");
    if (BigInt(body.deadline) < BigInt(nowSec(clock))) throw badRequest("Signature deadline passed", "EXPIRED");
    const ok = await verifyTyped({
      address: user.address,
      domain: sigDomain(this.ctx),
      types: CLAIM_TYPES,
      primaryType: "RewardClaim",
      message: { wallet: user.address, amount, nonce: body.nonce, deadline: BigInt(body.deadline) },
      signature: body.signature as `0x${string}`,
    }, this.ctx);
    if (!ok) throw badRequest("Invalid signature", "BAD_SIGNATURE");

    const claim = await this.mutex.run("rewards", async () => {
      const st = this.advanced(nowSec(clock));
      return prisma.$transaction(async (tx) => {
        await consumeSigNonce(tx, this.ctx, body.nonce, user.address, "claim");
        const address = user.address.toLowerCase();
        await tx.$queryRaw`SELECT id FROM "HolderBalance" WHERE address = ${address} FOR UPDATE`;
        const h = await tx.holderBalance.findUnique({ where: { address } });
        if (!h) throw badRequest("No rewards to claim", "NOTHING");
        await this.persistState(tx, st);
        const accrued = h.accrued + earnedSince(this.norm(dec(h.balance)), st.index, dec(h.rewardIndex));
        if (amount > accrued) throw badRequest("Amount exceeds accrued rewards", "EXCEEDS");
        await tx.holderBalance.update({
          where: { address },
          data: { rewardIndex: toDec(st.index), accrued: accrued - amount, claimed: h.claimed + amount },
        });
        const c = await tx.rewardClaim.create({
          data: { userId: user.id, address, amount, sigNonce: body.nonce, simulated: config.mode === "paper", createdAt: new Date(clock.now()) },
        });
        await postTxn(tx, { ref: `claim:${c.id}`, memo: "Holder reward claim requested", lines: [dr(LA.HOLDER_POOL, amount), cr(LA.REWARDS_PAYABLE, amount)] });
        await tx.auditLog.create({ data: { action: "claim_requested", actor: address, data: { claimId: c.id, amount: amount.toString() } } });
        return c;
      });
    });
    await this.ctx.payouts.enqueue({ kind: "claim", id: claim.id });
    return this.claimDTO(claim);
  }

  /** Restore a failed claim back to the holder's accrued balance (inside tx). */
  async restoreClaim(tx: Tx, c: RewardClaim) {
    await tx.holderBalance.update({ where: { address: c.address }, data: { accrued: { increment: c.amount }, claimed: { decrement: c.amount } } });
  }

  async listClaims(user: SessionUser) {
    const rows = await this.ctx.prisma.rewardClaim.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((r) => this.claimDTO(r));
  }

  get summary() {
    return { totalEligible: this.totalEligibleRaw, index: this.state.index, carry: this.state.carry, streams: this.streams.length };
  }
}

function toStream(r: RewardStreamRow): RewardStream {
  return { amount: r.amount, startSec: Math.floor(r.startAt.getTime() / 1000), endSec: Math.floor(r.endAt.getTime() / 1000) };
}
