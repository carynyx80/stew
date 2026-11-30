import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  fallback,
  http,
  type Hash,
  type PublicClient,
  type WalletClient,
  type Account as ViemAccount,
  type Chain,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ERC20_ABI, elysiumChain } from "@stewra/shared";
import type { Config } from "../config.js";
import type { Logger } from "../lib/logger.js";

/** Minimal Uniswap-V2 router ABI used by the buyback worker. */
export const ROUTER_ABI = [
  {
    type: "function",
    name: "getAmountsOut",
    stateMutability: "view",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "path", type: "address[]" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "swapExactTokensForTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      { name: "path", type: "address[]" },
      { name: "to", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
] as const;

export interface SentTx {
  hash: Hash;
  nonce: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  sentBlock: bigint;
}

/**
 * On-chain access. The company private key is read ONLY here, ONLY from process.env, and is never
 * stored on any object that could be serialized/logged (the viem Account keeps it in a closure).
 */
export class ChainService {
  readonly chain: Chain;
  readonly publicClient: PublicClient;
  private wallet: WalletClient | null = null;
  private account: ViemAccount | null = null;
  private nextNonce: number | null = null;
  private nonceLock: Promise<unknown> = Promise.resolve();

  constructor(
    private config: Config,
    private log: Logger,
  ) {
    this.chain = defineChain({
      ...elysiumChain,
      id: config.chainId,
      rpcUrls: { default: { http: config.rpcUrls } },
    });
    // fallback transport = automatic failover across RPC_URLS
    const transport = fallback(
      config.rpcUrls.map((u) => http(u, { timeout: 10_000, retryCount: 1 })),
      { rank: false, retryCount: 2 },
    );
    this.publicClient = createPublicClient({ chain: this.chain, transport }) as PublicClient;
    const pk = process.env.COMPANY_WALLET_PRIVATE_KEY?.trim();
    if (config.mode === "live" && pk) {
      try {
        const acct = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`);
        if (acct.address.toLowerCase() !== config.companyWallet.toLowerCase()) {
          log.error("COMPANY_WALLET_PRIVATE_KEY does not match COMPANY_WALLET_ADDRESS; on-chain sends disabled");
        } else {
          this.account = acct;
          this.wallet = createWalletClient({ account: acct, chain: this.chain, transport });
        }
      } catch {
        log.error("COMPANY_WALLET_PRIVATE_KEY is malformed; on-chain sends disabled");
      }
    } else if (config.mode === "live") {
      log.warn("COMPANY_WALLET_PRIVATE_KEY not set: payouts / claims / buybacks will stay queued");
    }
  }

  get canSend() {
    return !!this.wallet && !!this.account;
  }

  async erc20Balance(token: `0x${string}`, owner: `0x${string}`): Promise<bigint> {
    return this.publicClient.readContract({ address: token, abi: ERC20_ABI, functionName: "balanceOf", args: [owner] });
  }

  private withNonceLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.nonceLock.then(fn, fn);
    this.nonceLock = next.catch(() => undefined);
    return next;
  }

  /** Send a contract call with managed nonce. `replace` re-sends at the same nonce with +20% fees. */
  async send(
    to: `0x${string}`,
    data: `0x${string}`,
    replace?: { nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  ): Promise<SentTx> {
    if (!this.wallet || !this.account) throw new Error("wallet not configured");
    const wallet = this.wallet;
    const account = this.account;
    return this.withNonceLock(async () => {
      const fees = await this.publicClient.estimateFeesPerGas().catch(async () => {
        const gp = await this.publicClient.getGasPrice();
        return { maxFeePerGas: gp * 2n, maxPriorityFeePerGas: gp / 10n };
      });
      let maxFeePerGas = fees.maxFeePerGas ?? 0n;
      let maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? 0n;
      let nonce: number;
      if (replace) {
        nonce = replace.nonce;
        const bumpFee = (replace.maxFeePerGas * 120n) / 100n + 1n;
        const bumpTip = (replace.maxPriorityFeePerGas * 120n) / 100n + 1n;
        maxFeePerGas = maxFeePerGas > bumpFee ? maxFeePerGas : bumpFee;
        maxPriorityFeePerGas = maxPriorityFeePerGas > bumpTip ? maxPriorityFeePerGas : bumpTip;
      } else {
        const pending = await this.publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
        nonce = this.nextNonce !== null && this.nextNonce > pending ? this.nextNonce : pending;
      }
      const sentBlock = await this.publicClient.getBlockNumber();
      const hash = await wallet.sendTransaction({
        account,
        chain: this.chain,
        to,
        data,
        nonce,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });
      if (!replace) this.nextNonce = nonce + 1;
      return { hash, nonce, maxFeePerGas, maxPriorityFeePerGas, sentBlock };
    });
  }

  async sendErc20(token: `0x${string}`, to: `0x${string}`, amount: bigint, replace?: Parameters<ChainService["send"]>[2]) {
    const data = encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [to, amount] });
    return this.send(token, data, replace);
  }

  /**
   * Check a broadcast tx: "confirmed" | "reverted" | "pending" (and whether it is stuck long enough to bump).
   */
  async txStatus(hash: Hash, sentBlock: bigint, bumpAfterBlocks: number): Promise<"confirmed" | "reverted" | "pending" | "stuck"> {
    try {
      const r = await this.publicClient.getTransactionReceipt({ hash });
      return r.status === "success" ? "confirmed" : "reverted";
    } catch {
      const head = await this.publicClient.getBlockNumber();
      return head - sentBlock >= BigInt(bumpAfterBlocks) ? "stuck" : "pending";
    }
  }

  get address() {
    return this.account?.address ?? null;
  }

  logInfo(msg: string, data?: Record<string, unknown>) {
    this.log.info(data ?? {}, msg);
  }
}
