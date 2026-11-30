import { decodeEventLog, parseAbiItem, type Log } from "viem";
import { ERC20_ABI } from "@stewra/shared";
import type { AppContext } from "../context.js";
import { dec, toDec } from "../lib/util.js";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const CURSOR_ID = "deposits";
const MAX_RANGE = 2_000n;
const REORG_WINDOW = 20n;

/**
 * Live-mode deposit watcher:
 *  - getLogs(Transfer to company wallet) for USDC and STEWRA from the saved ChainCursor (resumable)
 *  - re-scans the last 20 blocks every pass (reorg safety); deposits are idempotent by (txHash, logIndex)
 *  - waits DEPOSIT_CONFIRMATIONS, re-verifies the log via its receipt (block hash) before activation;
 *    if the log disappeared, the deposit is marked ORPHANED
 *  - RPC failover comes from the viem fallback transport over RPC_URLS
 */
export class ChainWatcher {
  private running = false;
  constructor(private ctx: AppContext) {}

  private tokens(): `0x${string}`[] {
    const t: `0x${string}`[] = [];
    if (this.ctx.config.usdcAddress) t.push(this.ctx.config.usdcAddress);
    if (this.ctx.config.stewraAddress) t.push(this.ctx.config.stewraAddress);
    return t;
  }

  async runOnce() {
    if (this.running || !this.ctx.chain) return;
    this.running = true;
    try {
      await this.scan();
      await this.processPending();
    } catch (err) {
      this.ctx.log.warn({ err: String(err) }, "chain watcher pass failed");
    } finally {
      this.running = false;
    }
  }

  private async scan() {
    const { chain, prisma, config } = this.ctx;
    if (!chain) return;
    const tokens = this.tokens();
    if (!tokens.length) return;
    const head = await chain.publicClient.getBlockNumber();
    const cur = await prisma.chainCursor.findUnique({ where: { id: CURSOR_ID } });
    let from = cur ? cur.blockNumber + 1n : (config.watchStartBlock ?? (head > 1000n ? head - 1000n : 0n));
    // always re-scan the reorg window
    from = from > REORG_WINDOW ? from - REORG_WINDOW : 0n;
    if (from > head) return;
    let to = from + MAX_RANGE;
    if (to > head) to = head;
    const logs = await chain.publicClient.getLogs({
      address: tokens,
      event: TRANSFER,
      args: { to: config.companyWallet },
      fromBlock: from,
      toBlock: to,
    });
    for (const l of logs) await this.upsertLog(l);
    await prisma.chainCursor.upsert({ where: { id: CURSOR_ID }, create: { id: CURSOR_ID, blockNumber: to }, update: { blockNumber: to } });
  }

  private async upsertLog(l: Log<bigint, number, false, typeof TRANSFER>) {
    if (l.transactionHash === null || l.logIndex === null || l.blockNumber === null || l.blockHash === null) return;
    const args = l.args as { from?: `0x${string}`; to?: `0x${string}`; value?: bigint };
    if (!args.from || args.value === undefined) return;
    await this.ctx.prisma.deposit.upsert({
      where: { txHash_logIndex: { txHash: l.transactionHash, logIndex: l.logIndex } },
      create: {
        txHash: l.transactionHash,
        logIndex: l.logIndex,
        blockNumber: l.blockNumber,
        blockHash: l.blockHash,
        token: l.address.toLowerCase(),
        from: args.from.toLowerCase(),
        to: (args.to ?? this.ctx.config.companyWallet).toLowerCase(),
        amountUnits: toDec(args.value),
        status: "SEEN",
        createdAt: new Date(this.ctx.clock.now()),
      },
      update: { blockNumber: l.blockNumber, blockHash: l.blockHash },
    });
  }

  /** Check confirmations, verify against reorgs, then activate. */
  private async processPending() {
    const { chain, prisma, config, challenges } = this.ctx;
    if (!chain) return;
    const head = await chain.publicClient.getBlockNumber();
    const pending = await prisma.deposit.findMany({ where: { status: { in: ["SEEN", "CONFIRMED"] }, simulated: false }, take: 200 });
    for (const d of pending) {
      const confs = Number(head - d.blockNumber + 1n);
      // reorg check: the log must still be in a canonical block with the same hash
      const ok = await this.logStillCanonical(d.txHash as `0x${string}`, d.logIndex, d.blockHash);
      if (!ok) {
        await prisma.deposit.update({ where: { id: d.id }, data: { status: "ORPHANED" } });
        await prisma.auditLog.create({ data: { action: "deposit_orphaned", data: { depositId: d.id, txHash: d.txHash } } });
        continue;
      }
      // reflect progress on the matching intent
      const intent = await prisma.challengeIntent.findFirst({
        where: { sender: d.from, amountUnits: d.amountUnits, status: { in: ["PENDING", "CONFIRMING", "EXPIRED"] } },
      });
      if (confs < config.depositConfirmations) {
        if (intent) await prisma.challengeIntent.update({ where: { id: intent.id }, data: { status: "CONFIRMING", confirmations: confs, txHash: d.txHash } });
        continue;
      }
      if (d.status === "SEEN") await prisma.deposit.update({ where: { id: d.id }, data: { status: "CONFIRMED" } });
      if (intent) await prisma.challengeIntent.update({ where: { id: intent.id }, data: { confirmations: confs } });
      await challenges.activateFromDeposit(d.id);
    }
  }

  private async logStillCanonical(txHash: `0x${string}`, logIndex: number, blockHash: string): Promise<boolean> {
    try {
      const r = await this.ctx.chain!.publicClient.getTransactionReceipt({ hash: txHash });
      if (r.status !== "success") return false;
      if (r.blockHash.toLowerCase() !== blockHash.toLowerCase()) {
        // re-included in another block: still valid if the log is there
        return r.logs.some((l) => l.logIndex === logIndex);
      }
      return r.logs.some((l) => l.logIndex === logIndex);
    } catch {
      return false;
    }
  }

  /** POST /challenges/intent/:id/tx hint: ingest that tx's transfers to the company wallet now. */
  async checkTx(hash: `0x${string}`) {
    const { chain, config } = this.ctx;
    if (!chain) return;
    const r = await chain.publicClient.getTransactionReceipt({ hash });
    const tokens = new Set(this.tokens().map((t) => t.toLowerCase()));
    for (const l of r.logs) {
      if (!tokens.has(l.address.toLowerCase())) continue;
      try {
        const ev = decodeEventLog({ abi: ERC20_ABI, data: l.data, topics: l.topics });
        if (ev.eventName !== "Transfer") continue;
        const a = ev.args as { from: `0x${string}`; to: `0x${string}`; value: bigint };
        if (a.to.toLowerCase() !== config.companyWallet.toLowerCase()) continue;
        await this.ctx.prisma.deposit.upsert({
          where: { txHash_logIndex: { txHash: hash, logIndex: l.logIndex } },
          create: {
            txHash: hash,
            logIndex: l.logIndex,
            blockNumber: l.blockNumber,
            blockHash: l.blockHash,
            token: l.address.toLowerCase(),
            from: a.from.toLowerCase(),
            to: a.to.toLowerCase(),
            amountUnits: toDec(a.value),
            status: "SEEN",
            createdAt: new Date(this.ctx.clock.now()),
          },
          update: {},
        });
      } catch {
        /* not a transfer */
      }
    }
    await this.processPending();
  }

  /** used by admin overview */
  async depositSummary() {
    const rows = await this.ctx.prisma.deposit.groupBy({ by: ["status"], _count: true });
    return Object.fromEntries(rows.map((r) => [r.status, r._count]));
  }
}

export { dec };
