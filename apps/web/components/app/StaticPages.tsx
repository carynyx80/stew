"use client";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, BadgeCheck, ChartCandlestick, Copy, ExternalLink, Flame, HandCoins, ShoppingCart, Trophy } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { explorerAddress, formatFixed, MARKETS, CATEGORY_LABELS, type MarketCategory, type PublicConfigDTO, type StatsDTO } from "@stewra/shared";
import { api } from "@/lib/api";
import { env } from "@/lib/env";
import { Logo } from "@/components/ui/Logo";
import { shortAddr, usdFmt } from "@/lib/format";
import { useLive } from "@/lib/ws";
import { RulesExplainer } from "./ChallengesView";
import { useConfig, useMounted } from "./hooks";
import { pctFromBps, tokenFmt } from "./lib";
import { PageHeader } from "./states";
import { buttonCls, Card, CardTitle, Skeleton } from "./ui";

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <motion.section id={id} initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-40px" }} transition={{ duration: 0.35 }} className="scroll-mt-20">
      <Card>
        <CardTitle>{title}</CardTitle>
        <div className="space-y-3 text-sm leading-relaxed text-paper/80 [&_b]:text-paper [&_li]:pl-1">{children}</div>
      </Card>
    </motion.section>
  );
}

/** A config-driven value: shows "—" (never invented numbers) while the API is unreachable. */
function V({ children }: { children: ReactNode }) {
  return <span className="num rounded bg-ink-3 px-1.5 py-0.5 text-lemon">{children ?? "—"}</span>;
}

function FeeSplit({ cfg }: { cfg: PublicConfigDTO | undefined }) {
  if (!cfg) return <p className="text-muted">Fee split loads from the STEWRA API (currently unavailable).</p>;
  const f = cfg.fees;
  const ops = 10_000 - f.holderShareBps - f.buybackBps - f.reserveBps;
  const parts = [
    { label: "$STEWRA holders", bps: f.holderShareBps, cls: "bg-lemon" },
    { label: "Buyback & burn", bps: f.buybackBps, cls: "bg-lemon-dark" },
    { label: "Payout reserve", bps: f.reserveBps, cls: "bg-paper/70" },
    { label: "Operations", bps: ops, cls: "bg-ink-4" },
  ];
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-ink-4">
        {parts.map((p) => (
          <motion.div key={p.label} className={p.cls} initial={{ width: 0 }} whileInView={{ width: `${p.bps / 100}%` }} viewport={{ once: true }} transition={{ duration: 0.8 }} />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2 text-xs">
            <span className={`h-2.5 w-2.5 rounded-sm ${p.cls}`} />
            <span className="text-muted">{p.label}</span>
            <span className="num ml-auto text-paper">{pctFromBps(p.bps, 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  { icon: ShoppingCart, title: "Buy a challenge", body: "Pick an account size and pay once in USDC (or $STEWRA at a discount) on Elysium." },
  { icon: ChartCandlestick, title: "Trade 24/7", body: "Stocks, gold, indexes and crypto, priced live from Hyperliquid. Simulated capital, real prices." },
  { icon: BadgeCheck, title: "Pass the rules", body: "Hit the profit target without breaking daily loss or drawdown, over the minimum trading days." },
  { icon: HandCoins, title: "Get paid", body: "Your funded account pays out your share of profits in real USDC, straight to your wallet." },
];

export function HowItWorksView() {
  const cfg = useConfig();
  const c = cfg.data;
  return (
    <>
      <PageHeader eyebrow="How it works" title="Pass the challenge. Get paid." sub="STEWRA is a 24/7 prop trading firm on Elysium. Here is the whole journey." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((s, i) => (
          <motion.div key={s.title} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }}>
            <Card className="h-full">
              <div className="mb-3 flex items-center justify-between">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-lemon text-ink">
                  <s.icon className="h-5 w-5" />
                </div>
                <span className="font-display text-3xl font-black text-ink-4">0{i + 1}</span>
              </div>
              <div className="font-display text-base font-medium text-paper">{s.title}</div>
              <p className="mt-1 text-sm text-muted">{s.body}</p>
            </Card>
          </motion.div>
        ))}
      </div>
      <div className="space-y-5">
        <RulesExplainer cfg={c} />
        <Section title="Payouts">
          <p>
            Once funded, you keep <V>{c ? pctFromBps(c.profitSplitBps, 0) : null}</V> of the profit you make. A payout becomes available after{" "}
            <V>{c ? `${c.payoutMinDays} days` : null}</V> and once eligible profit reaches <V>{c ? usdFmt(c.payoutMinUsd) : null}</V>.
          </p>
          <p>You request a payout by signing a gasless EIP-712 message. USDC is sent from the STEWRA company wallet to your wallet on Elysium. Large or unusual payouts may be reviewed manually.</p>
        </Section>
        <Section title="Where the challenge fee goes">
          <FeeSplit cfg={c} />
        </Section>
        <Section title="Markets">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(Object.keys(CATEGORY_LABELS) as MarketCategory[]).map((cat) => (
              <div key={cat} className="rounded-xl border border-ink-line bg-ink p-3">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{CATEGORY_LABELS[cat]}</div>
                <div className="text-paper">{MARKETS.filter((m) => m.category === cat).map((m) => m.symbol).join(" · ")}</div>
              </div>
            ))}
          </div>
        </Section>
        <div className="flex flex-wrap gap-3">
          <Link href="/buy" className={buttonCls("primary", "lg")}>
            Start a challenge <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/docs" className={buttonCls("outline", "lg")}>
            Read the docs
          </Link>
        </div>
      </div>
    </>
  );
}

const DOC_TOC = [
  ["getting-started", "Getting started"],
  ["rules", "Rules in detail"],
  ["execution", "Execution & pricing"],
  ["payouts", "Payouts"],
  ["fees", "Fees & revenue share"],
  ["paper", "Paper mode"],
  ["risk", "Risk disclosures"],
] as const;

export function DocsView() {
  const cfg = useConfig();
  const c = cfg.data;
  const r = c?.rules;
  return (
    <>
      <PageHeader eyebrow="Docs" title="Documentation" sub="Everything about challenges, rules, execution and payouts. Numbers shown in lemon come live from the platform config." />
      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Docs sections" className="lg:sticky lg:top-8 lg:self-start">
          <ul className="flex gap-1 overflow-x-auto lg:flex-col [scrollbar-width:none]">
            {DOC_TOC.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block whitespace-nowrap rounded-lg px-3 py-1.5 text-sm text-muted transition-colors hover:bg-ink-3 hover:text-paper">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-5">
          <Section id="getting-started" title="Getting started">
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Connect a wallet (MetaMask, Rabby, Coinbase Wallet or WalletConnect) and sign the sign-in message. No gas is needed to sign in.</li>
              <li>Add the Elysium network (chain {env.chainId}, gas token HYPE). The app will prompt your wallet to add or switch to it.</li>
              <li>Buy a challenge on the Buy page. The transfer goes straight to the STEWRA company wallet and your account activates after confirmations.</li>
              <li>Trade from the Trade page. Watch the live rules panel: it turns amber and then red as you approach a limit.</li>
            </ol>
          </Section>
          <Section id="rules" title="Rules in detail">
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <b>Profit target:</b> <V>{r ? pctFromBps(r.profitTargetBps, 0) : null}</V> of starting balance.
                {r?.phase2Enabled ? (
                  <>
                    {" "}A second phase follows with a <V>{pctFromBps(r.phase2ProfitTargetBps, 0)}</V> target.
                  </>
                ) : (
                  " Single phase."
                )}
              </li>
              <li>
                <b>Max daily loss:</b> <V>{r ? pctFromBps(r.maxDailyLossBps, 0) : null}</V> of starting balance, measured from equity at 00:00 UTC (including open positions). Touching it fails the account immediately.
              </li>
              <li>
                <b>Max drawdown:</b> <V>{r ? pctFromBps(r.maxDrawdownBps, 0) : null}</V>, mode <V>{r?.drawdownMode ?? null}</V>. Static: the floor is fixed at starting balance minus the limit. Trailing: the floor rises with your equity high-water mark until it reaches the starting balance.
              </li>
              <li>
                <b>Minimum trading days:</b> <V>{r?.minTradingDays ?? null}</V> distinct UTC days with at least one fill.
              </li>
              <li>
                <b>Consistency:</b>{" "}
                {r ? r.consistencyEnabled ? <>your best day may not be more than <V>{pctFromBps(r.consistencyMaxDayBps, 0)}</V> of total profit.</> : "not enforced." : <V>{null}</V>}
              </li>
              <li>
                <b>Scalping guard:</b> trades closed within <V>{r ? `${r.minHoldSeconds}s` : null}</V> are flagged; more than <V>{r?.maxScalpTradesPerDay ?? null}</V> per day leads to order rejection.
              </li>
              <li>
                <b>Hedging:</b> {r ? (r.hedgeDetectionEnabled ? "opposite positions across your accounts are detected and treated as a breach." : "not monitored.") : <V>{null}</V>}
              </li>
              <li>To lock in a pass, close all positions once every condition is met.</li>
              <li>{c?.rules.oneActivePerTierPerWallet ? "One active challenge per tier per wallet." : "Multiple challenges per tier are allowed."}</li>
            </ul>
          </Section>
          <Section id="execution" title="Execution & pricing">
            <p>
              Prices stream live from Hyperliquid (including HIP-3 stock, commodity and index markets). Market orders fill at mid plus a simulated spread of <V>{r ? `${r.spreadBps} bps` : null}</V> and slippage of{" "}
              <V>{r ? `${r.slippageBpsPer10k} bps per $10k` : null}</V> notional. Funding is applied hourly using the live Hyperliquid rate.
            </p>
            <p>
              Order types: market, limit, stop and take-profit, with optional TP/SL attached and reduce-only. Leverage is capped per market. Maintenance margin is <V>{r ? pctFromBps(r.maintenanceMarginBps, 0) : null}</V> of initial margin; below it the position is liquidated.
            </p>
            <p>
              <b>Stale feed protection:</b> if a market stops ticking for more than 10 seconds the feed is marked paused. New risk is blocked (close-only), and stale prices never trigger a rule breach.
            </p>
          </Section>
          <Section id="payouts" title="Payouts">
            <p>
              Funded accounts keep <V>{c ? pctFromBps(c.profitSplitBps, 0) : null}</V> of profits. Minimum <V>{c ? usdFmt(c.payoutMinUsd) : null}</V>, first payout after <V>{c ? `${c.payoutMinDays} days` : null}</V>. You sign an EIP-712 request; the
              server checks eligibility, then sends USDC on Elysium. Some payouts go through manual review before they are sent.
            </p>
          </Section>
          <Section id="fees" title="Fees & revenue share">
            <FeeSplit cfg={c} />
            <p>
              Paying with $STEWRA gives a <V>{c ? pctFromBps(c.stewraDiscountBps, 0) : null}</V> discount. Holder rewards stream per second and can be claimed once above <V>{c ? usdFmt(c.minClaimUsd) : null}</V>.
            </p>
          </Section>
          <Section id="paper" title="Paper mode">
            <p>
              When the platform runs in paper mode (currently: <V>{c?.mode ?? null}</V>), challenges are free, payments are simulated and payouts or claims are tagged <b>simulated</b>. Prices and rules are identical to live mode.
            </p>
          </Section>
          <Section id="risk" title="Risk disclosures">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>All trading on STEWRA uses simulated capital. You do not own or trade the underlying assets.</li>
              <li>Challenge fees are non-refundable, including when an account fails a rule.</li>
              <li>Payouts depend on the company reserve and may be delayed, reviewed or refused in cases of abuse, rule violations or sanctions.</li>
              <li>$STEWRA is a utility token. Holder rewards depend on challenge sales and can fall to zero. Nothing here is investment advice.</li>
              <li>Smart contracts, wallets, bridges and the Elysium network carry technical risk. Only use funds you can afford to lose.</li>
              <li>Availability may be restricted in some jurisdictions. You are responsible for complying with local laws.</li>
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}

function CopyAddr({ addr }: { addr: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard?.writeText(addr).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 text-xs text-muted hover:text-paper"
      aria-label="Copy address"
    >
      <Copy className="h-3.5 w-3.5" /> {ok ? "Copied" : "Copy"}
    </button>
  );
}

export function TokenView() {
  const mounted = useMounted();
  const cfg = useConfig();
  const live = useLive();
  const statsQ = useQuery({ queryKey: ["stats"], queryFn: () => api<StatsDTO>("/stats"), refetchInterval: 30_000 });
  const rawStats = live.stats ?? statsQ.data;
  // only trust stats that match the STEWRA contract
  const stats = rawStats && typeof rawStats.totalPaidToHolders === "string" && typeof rawStats.holderEmissionPerSecondScaled === "string" && typeof rawStats.totalBurned === "string" ? rawStats : null;
  const c = cfg.data;
  const token = c?.stewraTokenAddress ?? (env.stewraTokenAddress || null);
  return (
    <>
      <PageHeader
        eyebrow="$STEWRA"
        title={
          <span className="flex items-center gap-3">
            <Logo variant="mark" size={44} glow priority />
            Own a piece of every challenge
          </span>
        } sub="$STEWRA holders earn a share of every challenge fee, paid live in USDC. Another share buys back and burns the token." />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <div className="text-[11px] uppercase tracking-wider text-muted">Paid to holders</div>
          <div className="num mt-1 text-2xl text-lemon">{stats ? usdFmt(stats.totalPaidToHolders) : mounted && statsQ.isError ? "—" : <Skeleton className="h-8 w-28" />}</div>
        </Card>
        <Card>
          <div className="text-[11px] uppercase tracking-wider text-muted">Streamed to holders</div>
          <div className="num mt-1 text-2xl text-paper">{stats ? usdFmt(stats.holderRewardsAccrued) : "—"}</div>
        </Card>
        <Card>
          <div className="text-[11px] uppercase tracking-wider text-muted">Total burned</div>
          <div className="num mt-1 flex items-center gap-1.5 text-2xl text-paper">
            <Flame className="h-5 w-5 text-lemon" />
            {stats ? tokenFmt(stats.totalBurned, 18, 0) : "—"}
          </div>
        </Card>
        <Card>
          <div className="text-[11px] uppercase tracking-wider text-muted">Holder emission</div>
          <div className="num mt-1 text-2xl text-paper">{stats ? `$${formatFixed(BigInt(stats.holderEmissionPerSecondScaled) * 3600n, 12, 2).replace(/(\.\d{2})\d+$/, "$1")}/h` : "—"}</div>
        </Card>
      </div>
      {statsQ.isError && !stats ? <p className="-mt-2 mb-5 text-xs text-muted">Can&apos;t reach the STEWRA API for live token stats.</p> : null}
      <div className="space-y-5">
        <Section title="Token">
          {token ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-line bg-ink p-3">
              <span className="text-xs text-muted">Contract on Elysium</span>
              <span className="num break-all text-paper">
                <span className="hidden sm:inline">{token}</span>
                <span className="sm:hidden">{shortAddr(token)}</span>
              </span>
              <CopyAddr addr={token} />
              <a href={explorerAddress(token)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-lemon hover:underline">
                Explorer <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ) : (
            <p className="text-muted">The token contract address has not been published yet{cfg.isError ? " (or the API is unreachable)" : ""}.</p>
          )}
        </Section>
        <Section title="Utility">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <b>Revenue share:</b> <V>{c ? pctFromBps(c.fees.holderShareBps, 0) : null}</V> of every challenge fee streams to holders, pro rata to balance, per second.
            </li>
            <li>
              <b>Discount:</b> pay for challenges in $STEWRA and save <V>{c ? pctFromBps(c.stewraDiscountBps, 0) : null}</V>.
            </li>
            <li>
              <b>Buyback &amp; burn:</b> <V>{c ? pctFromBps(c.fees.buybackBps, 0) : null}</V> of fees buys $STEWRA on the market and sends it to the dead address.
            </li>
          </ul>
        </Section>
        <Section title="Revenue share mechanics">
          <p>
            Each fee&apos;s holder share is streamed linearly over a period (default 7 days) into a global reward index. Your accrued rewards equal your balance multiplied by the index growth since your last checkpoint. Balances are snapshotted regularly, so
            rewards start flowing shortly after you buy.
          </p>
          <p>Rewards are in USDC. Claim them on the Holder Rewards page by signing a gasless message once above the minimum claim amount.</p>
          <FeeSplit cfg={c} />
        </Section>
        <div className="flex flex-wrap gap-3">
          <Link href="/rewards" className={buttonCls("primary", "lg")}>
            <Trophy className="h-4 w-4" /> View my rewards
          </Link>
        </div>
      </div>
    </>
  );
}
