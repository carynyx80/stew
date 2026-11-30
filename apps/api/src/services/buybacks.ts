import type { Buyback } from "@prisma/client";
import { DEAD_ADDRESS, ERC20_ABI, PX_ONE, USD_ONE, usdToTokenUnits, type BuybackDTO } from "@stewra/shared";
import { encodeFunctionData } from "viem";
import type { AppContext } from "../context.js";
import { ROUTER_ABI } from "../chain/chain.js";
import { dec, toDec } from "../lib/util.js";
import { LA, cr, dr, ledgerBalances, postTxn } from "./ledger.js";

/**
 * Scheduled buyback & burn: swaps the buyback_pool USDC for STEWRA via a Uniswap-V2-style router
 * (swapExactTokensForTokens with a slippage guard), then transfers the received STEWRA to 0x…dEaD.
 * Paper mode simulates the swap at STEWRA_USD_PRICE.
 */
export class BuybackService {
  private running = false;
  constructor(private ctx: AppContext) {}

  dto(b: Buyback): BuybackDTO {
    return {
      id: b.id,
      usdcSpent: b.usdcSpent.toString(),
      stewraBurned: dec(b.stewraBurned).toString(),
      swapTxHash: b.swapTxHash,
      burnTxHash: b.burnTxHash,
      status: b.status,
      simulated: b.simulated,
      createdAt: b.createdAt.toISOString(),
    };
  }

  async list(): Promise<BuybackDTO[]> {
    const rows = await this.ctx.prisma.buyback.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((b) => this.dto(b));
  }

  async runOnce(): Promise<BuybackDTO | null> {
    if (this.running) return null;
    this.running = true;
    try {
      return await this.run();
    } catch (err) {
      this.ctx.log.error({ err }, "buyback failed");
      return null;
    } finally {
      this.running = false;
    }
  }

  private async run(): Promise<BuybackDTO | null> {
    const { prisma, config, clock, chain } = this.ctx;
    const pool = (await ledgerBalances(prisma)).byAccount[LA.BUYBACK_POOL] ?? 0n;
    if (pool < config.buybackMinUsd) return null;
    if (config.mode === "paper") {
      const price = config.stewraUsdPrice ?? PX_ONE / 100n;
      const burned = (pool * 10n ** BigInt(config.stewraDecimals) * PX_ONE) / (price * USD_ONE);
      const b = await prisma.$transaction(async (tx) => {
        const row = await tx.buyback.create({
          data: { usdcSpent: pool, stewraBurned: toDec(burned), status: "CONFIRMED", simulated: true, createdAt: new Date(clock.now()) },
        });
        await postTxn(tx, { ref: `buyback:${row.id}`, memo: "Buyback & burn (paper)", lines: [dr(LA.BUYBACK_POOL, pool), cr(LA.WALLET_USDC, pool)] });
        return row;
      });
      await this.ctx.audit("buyback", { id: b.id, usdc: pool.toString(), simulated: true }, "system");
      this.ctx.stats.invalidate();
      return this.dto(b);
    }
    if (!chain || !chain.canSend || !config.dexRouter || !config.usdcAddress || !config.stewraAddress) return null;
    const usdc = config.usdcAddress;
    const stewra = config.stewraAddress;
    const router = config.dexRouter;
    const amountIn = usdToTokenUnits(pool, config.usdcDecimals);
    const row = await prisma.buyback.create({ data: { usdcSpent: pool, stewraBurned: toDec(0n), status: "PENDING", createdAt: new Date(clock.now()) } });
    const wait = (hash: `0x${string}`) => chain.publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
    try {
      const allowance = await chain.publicClient.readContract({ address: usdc, abi: ERC20_ABI, functionName: "allowance", args: [config.companyWallet, router] });
      if (allowance < amountIn) {
        const ap = await chain.send(usdc, encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [router, amountIn] }));
        const r = await wait(ap.hash);
        if (r.status !== "success") throw new Error("approve reverted");
      }
      const amounts = await chain.publicClient.readContract({ address: router, abi: ROUTER_ABI, functionName: "getAmountsOut", args: [amountIn, [usdc, stewra]] });
      const quoted = amounts[amounts.length - 1] ?? 0n;
      const minOut = (quoted * BigInt(10_000 - config.buybackSlippageBps)) / 10_000n;
      const before = await chain.erc20Balance(stewra, config.companyWallet);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
      const sw = await chain.send(
        router,
        encodeFunctionData({ abi: ROUTER_ABI, functionName: "swapExactTokensForTokens", args: [amountIn, minOut, [usdc, stewra], config.companyWallet, deadline] }),
      );
      const sr = await wait(sw.hash);
      if (sr.status !== "success") throw new Error("swap reverted");
      await prisma.$transaction(async (tx) => {
        await tx.buyback.update({ where: { id: row.id }, data: { swapTxHash: sw.hash } });
        await postTxn(tx, { ref: `buyback:${row.id}`, memo: `Buyback swap ${sw.hash}`, lines: [dr(LA.BUYBACK_POOL, pool), cr(LA.WALLET_USDC, pool)] });
      });
      const after = await chain.erc20Balance(stewra, config.companyWallet);
      const received = after - before;
      if (received <= 0n) throw new Error("no STEWRA received");
      const burn = await chain.sendErc20(stewra, DEAD_ADDRESS, received);
      const br = await wait(burn.hash);
      if (br.status !== "success") throw new Error("burn transfer reverted");
      const done = await prisma.buyback.update({ where: { id: row.id }, data: { burnTxHash: burn.hash, stewraBurned: toDec(received), status: "CONFIRMED" } });
      await this.ctx.audit("buyback", { id: row.id, swap: sw.hash, burn: burn.hash, usdc: pool.toString(), burned: received.toString() }, "system");
      this.ctx.stats.invalidate();
      return this.dto(done);
    } catch (err) {
      await prisma.buyback.update({ where: { id: row.id }, data: { status: "FAILED", failReason: String(err).slice(0, 300) } });
      await this.ctx.audit("buyback_failed", { id: row.id, error: String(err).slice(0, 300) }, "system");
      throw err;
    }
  }
}
