"use client";
import { motion } from "framer-motion";
import { ArrowUpRight, Flame } from "lucide-react";
import { useEffect, useRef } from "react";
import { explorerTx, formatFixed, splitFee, type BuybackDTO, type StatsDTO } from "@stewra/shared";
import { Logo } from "@/components/ui/Logo";
import { usdFmt } from "@/lib/format";
import { isArray, useApiData, useConfig, useStats } from "./data";
import { EASE_OUT, Eyebrow, LiveDot, Reveal, WordReveal, useSafeReducedMotion } from "./motion";

const MAX_EXTRAPOLATE_MS = 10 * 60_000;

/** STEWRA base units (18 dp) -> "1,234.56" */
function tokenFmt(v: string | null | undefined, decimals = 18): string {
  if (!v) return "—";
  try {
    const [i, f = ""] = formatFixed(BigInt(v), decimals).split(".");
    return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${f ? "." + f.slice(0, 2).padEnd(2, "0") : ""}`;
  } catch {
    return "—";
  }
}

/** accrued + emission * elapsed, re-rendered every frame by writing to the DOM directly. */
function StreamingCounter({ stats }: { stats: StatsDTO }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useSafeReducedMotion();

  useEffect(() => {
    let base: bigint;
    let rate: bigint;
    try {
      base = BigInt(stats.holderRewardsAccrued);
      rate = BigInt(stats.holderEmissionPerSecondScaled);
    } catch {
      return;
    }
    const t0 = Date.parse(stats.updatedAt);
    const anchor = Number.isFinite(t0) ? t0 : Date.now();
    const paint = () => {
      const elapsed = Math.max(0, Math.min(MAX_EXTRAPOLATE_MS, Date.now() - anchor));
      const v = base + (rate * BigInt(Math.floor(elapsed))) / 1_000_000n / 1000n;
      if (ref.current) ref.current.textContent = usdFmt(v, { decimals: 4 });
    };
    paint();
    if (rate === 0n) return;
    if (reduced) {
      const id = setInterval(paint, 1000);
      return () => clearInterval(id);
    }
    let raf = 0;
    const loop = () => {
      paint();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [stats.holderRewardsAccrued, stats.holderEmissionPerSecondScaled, stats.updatedAt, reduced]);

  return <span ref={ref}>{usdFmt(stats.holderRewardsAccrued, { decimals: 4 })}</span>;
}

export function Holders() {
  const stats = useStats();
  const { fees, tiers, config } = useConfig();
  const buybacks = useApiData<BuybackDTO[]>("/buybacks", isArray, 60_000);
  const reduced = useSafeReducedMotion();

  const opsBps = Math.max(0, 10_000 - fees.holderShareBps - fees.buybackBps - fees.reserveBps);
  const segments = [
    { key: "holders", label: "$STEWRA holders", bps: fees.holderShareBps, cls: "bg-lemon text-ink", note: "streamed live, claim any time" },
    { key: "buyback", label: "Buyback & burn", bps: fees.buybackBps, cls: "bg-lemon-light text-ink", note: "market-bought, sent to dead address" },
    { key: "reserve", label: "Payout reserve", bps: fees.reserveBps, cls: "bg-paper text-ink", note: "backs trader payouts" },
    { key: "ops", label: "Operations", bps: opsBps, cls: "bg-ink-4 text-paper", note: "data, infra, team" },
  ].filter((s) => s.bps > 0);

  const exampleTier = tiers[Math.min(1, tiers.length - 1)];
  const example = splitFee(BigInt(exampleTier.price), fees);
  const rows = (buybacks ?? []).filter((b) => b.status !== "FAILED").slice(0, 6);
  const hasRate = stats ? stats.holderEmissionPerSecondScaled !== "0" : false;

  return (
    <section id="holders" className="relative scroll-mt-20 overflow-hidden bg-ink px-4 py-24 text-paper md:px-6 md:py-36">
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 h-[600px] w-[900px] -translate-x-1/2 rounded-full bg-lemon/10 blur-[120px]" />
      <div className="relative mx-auto max-w-7xl">
        <motion.div
          aria-hidden
          initial={{ opacity: 0, scale: 0.7, rotate: -10 }}
          whileInView={{ opacity: 1, scale: 1, rotate: 0 }}
          viewport={{ once: true, amount: 0.6 }}
          animate={reduced ? undefined : { y: [0, -10, 0] }}
          transition={
            reduced
              ? { duration: 0 }
              : { type: "spring", stiffness: 120, damping: 14, y: { duration: 5, repeat: Infinity, ease: "easeInOut" } }
          }
          className="absolute right-0 top-0 hidden rounded-[26%] shadow-[0_0_90px_rgba(212,255,58,0.35)] xl:block"
        >
          <Logo variant="mark" size={148} />
        </motion.div>
        <Eyebrow dark>$STEWRA holders</Eyebrow>
        <h2 className="mt-5 max-w-4xl font-display text-[11vw] font-black uppercase leading-[0.88] tracking-tightest sm:text-6xl lg:text-7xl">
          <WordReveal text="Every challenge pays holders." inView />
        </h2>

        {/* live counter */}
        <Reveal className="mt-12 md:mt-16">
          <div className="rounded-[32px] border border-ink-line bg-ink-2 p-6 md:p-10">
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50">
              <LiveDot /> Paid to $STEWRA holders · streaming
            </div>
            <div className="num mt-4 break-all text-[11vw] font-semibold leading-none tracking-tight text-lemon sm:text-7xl lg:text-8xl">
              {stats ? <StreamingCounter stats={stats} /> : <span className="text-paper/20">—</span>}
            </div>
            <p className="mt-4 max-w-xl text-sm text-paper/60">
              {stats
                ? hasRate
                  ? "Ticking in real time. Fees stream to holders over 7 days, pro-rata to balance, claimable in USDC."
                  : "Streams resume with the next challenge sale. Claimable in USDC, pro-rata to balance."
                : "The counter starts with the first challenge sale. Until then: nothing to show, and we won't pretend otherwise."}
            </p>
            {stats && stats.mode === "paper" && <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-paper/40">Paper mode: simulated rewards</p>}
          </div>
        </Reveal>

        <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          {/* fee split */}
          <Reveal>
            <div className="h-full rounded-[32px] border border-ink-line bg-ink-2 p-6 md:p-10">
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50">Where every fee goes</div>
              <div className="mt-6 flex h-16 w-full gap-1 overflow-hidden rounded-2xl md:h-20">
                {segments.map((s, i) => (
                  <motion.div
                    key={s.key}
                    className={`flex items-end overflow-hidden rounded-xl p-2 md:p-3 ${s.cls}`}
                    initial={{ flexGrow: 0.0001 }}
                    whileInView={{ flexGrow: s.bps }}
                    viewport={{ once: true, amount: 0.6 }}
                    transition={reduced ? { duration: 0 } : { duration: 1.1, ease: EASE_OUT, delay: 0.1 + i * 0.12 }}
                    style={{ flexBasis: 0 }}
                  >
                    <span className="num text-xs font-bold md:text-sm">{s.bps / 100}%</span>
                  </motion.div>
                ))}
              </div>
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {segments.map((s) => (
                  <li key={s.key} className="flex items-start gap-3">
                    <span className={`mt-1 h-3 w-3 shrink-0 rounded-[4px] ${s.cls.split(" ")[0]}`} />
                    <span>
                      <span className="block text-sm font-semibold">
                        {s.label} <span className="num text-paper/50">{s.bps / 100}%</span>
                      </span>
                      <span className="block text-xs text-paper/50">{s.note}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-6 rounded-2xl bg-ink-3 p-4 text-sm text-paper/70">
                Example: a <span className="num font-semibold text-paper">{usdFmt(exampleTier.price, { decimals: 0 })}</span> challenge sends{" "}
                <span className="num font-semibold text-lemon">{usdFmt(example.holders)}</span> to holders and{" "}
                <span className="num font-semibold text-lemon-light">{usdFmt(example.buyback)}</span> to buyback &amp; burn.
                {!config && <span className="text-paper/40"> (default split; live config loads at launch)</span>}
              </p>
            </div>
          </Reveal>

          {/* buybacks */}
          <Reveal delay={0.08}>
            <div className="h-full rounded-[32px] border border-ink-line bg-ink-2 p-6 md:p-10">
              <div className="flex items-center justify-between gap-4">
                <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50">Buyback &amp; burn</div>
                {stats && stats.totalBurned !== "0" && (
                  <div className="flex items-center gap-1.5 text-xs text-paper/60">
                    <Flame className="h-3.5 w-3.5 text-lemon" />
                    <span className="num font-semibold text-paper">{tokenFmt(stats.totalBurned)}</span> burned
                  </div>
                )}
              </div>
              {rows.length === 0 ? (
                <div className="mt-6 rounded-2xl border border-dashed border-ink-line p-6 text-sm text-paper/60">
                  <Flame className="mb-3 h-6 w-6 text-lemon" />
                  <span className="font-semibold text-paper">No burns yet.</span> The first buyback runs after launch, and every one is listed here with
                  its swap and burn transactions.
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-ink-line">
                  {rows.map((b) => {
                    const tx = b.burnTxHash || b.swapTxHash;
                    return (
                      <li key={b.id} className="flex items-center justify-between gap-3 py-3.5">
                        <div className="min-w-0">
                          <div className="num text-sm font-semibold">
                            {tokenFmt(b.stewraBurned)} <span className="text-paper/50">STEWRA</span>
                          </div>
                          <div className="num text-xs text-paper/50">
                            {b.createdAt.slice(0, 10)} · {usdFmt(b.usdcSpent)} spent
                            {b.status === "PENDING" ? " · pending" : ""}
                            {b.simulated ? " · sim" : ""}
                          </div>
                        </div>
                        {tx && !b.simulated ? (
                          <a
                            href={explorerTx(tx)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ink-line px-3 py-1.5 text-xs text-paper/70 hover:border-lemon/50 hover:text-lemon"
                          >
                            Tx <ArrowUpRight className="h-3.5 w-3.5" />
                          </a>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
