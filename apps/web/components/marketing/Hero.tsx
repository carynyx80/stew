"use client";
import { motion, useScroll, useTransform } from "framer-motion";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usdToNumber } from "@/lib/format";
import { BendChart } from "./BendChart";
import { loadCandles, moneyFmt, priceFmt, useMids, useStats } from "./data";
import { CountUp, EASE_OUT, LiveDot, WordReveal, useSafeReducedMotion } from "./motion";
import { EnterAppButton } from "./transition";

const SYMBOLS = [
  { symbol: "NVDA", label: "NVIDIA" },
  { symbol: "GOLD", label: "Gold" },
] as const;
type Sym = (typeof SYMBOLS)[number]["symbol"];

export function Hero() {
  const reduced = useSafeReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const headY = useTransform(scrollYProgress, [0, 1], [0, -140]);
  const headO = useTransform(scrollYProgress, [0, 0.7], [1, 0.15]);
  const chartY = useTransform(scrollYProgress, [0, 1], [0, 60]);

  const [sym, setSym] = useState<Sym>("NVDA");
  const [candles, setCandles] = useState<Record<string, number[] | "error">>({});
  const mids = useMids();
  const stats = useStats();

  useEffect(() => {
    let alive = true;
    if (candles[sym]) return;
    loadCandles(sym, 200).then((rows) => {
      if (!alive) return;
      const closes = rows.map((r) => Number(r.c)).filter((n) => Number.isFinite(n) && n > 0);
      setCandles((c) => ({ ...c, [sym]: closes.length > 1 ? closes : "error" }));
    });
    return () => {
      alive = false;
    };
  }, [sym, candles]);

  const series = candles[sym];
  const closes = Array.isArray(series) ? series : [];
  const live = mids[sym] ?? null;
  const last = live ?? closes[closes.length - 1] ?? null;
  const first = closes[0] ?? null;
  const changePct = last !== null && first ? ((last - first) / first) * 100 : null;

  const paidOut = stats ? usdToNumber(stats.totalPaidToTraders) + usdToNumber(stats.totalPaidToHolders) : null;

  return (
    <section ref={ref} id="top" className="relative overflow-hidden bg-paper pb-10 pt-28 md:pb-16 md:pt-36">
      {/* faint grid backdrop */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.5] [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(10,10,10,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(10,10,10,0.05) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />

      <motion.div style={reduced ? undefined : { y: headY, opacity: headO }} className="relative mx-auto max-w-7xl px-4 md:px-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: EASE_OUT }}
          className="mb-6 flex flex-wrap items-center gap-2 md:mb-8"
        >
          <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-paper">
            <LiveDot /> Open 24/7
          </span>
          <span className="rounded-full border border-paper-line px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-ink/60">
            Stocks · Gold · Indexes
          </span>
          <span className="hidden rounded-full border border-paper-line px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-ink/60 sm:inline-flex">
            On Elysium
          </span>
        </motion.div>

        <h1 className="font-display font-black uppercase leading-[0.86] tracking-tightest text-ink text-[10.4vw] sm:text-[9.6vw] lg:text-[8.6vw] 2xl:text-[9.5rem]">
          <span className="sr-only">Pass the challenge. Get paid.</span>
          <span aria-hidden className="block">
            <WordReveal text="PASS THE" />
          </span>
          <span aria-hidden className="block">
            <WordReveal text="CHALLENGE." delay={0.16} />
          </span>
          <span aria-hidden className="block">
            <WordReveal text="GET PAID." delay={0.3} highlight={[1]} />
          </span>
        </h1>

        <div className="mt-8 flex flex-col gap-6 md:mt-10 md:flex-row md:items-end md:justify-between">
          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.6 }}
            className="max-w-md text-base leading-relaxed text-ink/70 md:text-lg"
          >
            Buy a challenge, trade simulated capital on live Hyperliquid prices, and get real USDC payouts when you pass.
            NVIDIA at 3am Sunday? Gold on a holiday? <span className="font-semibold text-ink">Open.</span>
          </motion.p>
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 200, damping: 18, delay: 0.75 }}
            className="flex flex-wrap items-center gap-4"
          >
            <EnterAppButton size="xl" />
            <a href="#challenges" className="group inline-flex items-center gap-2 text-sm font-semibold text-ink/70 hover:text-ink">
              See challenges
              <ArrowDown className="h-4 w-4 transition-transform group-hover:translate-y-0.5" />
            </a>
          </motion.div>
        </div>
      </motion.div>

      {/* Live chart */}
      <motion.div
        style={reduced ? undefined : { y: chartY }}
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, ease: EASE_OUT, delay: 0.5 }}
        className="relative mx-auto mt-12 max-w-7xl px-4 md:mt-16 md:px-6"
      >
        <div className="relative overflow-hidden rounded-[28px] border border-paper-line bg-paper-2 md:rounded-[36px]">
          <div className="relative z-10 flex flex-col gap-4 p-5 md:flex-row md:items-start md:justify-between md:p-7">
            <div>
              <div className="relative inline-flex rounded-full bg-paper p-1 shadow-[inset_0_0_0_1px_#E6E8DE]" role="tablist" aria-label="Chart market">
                {SYMBOLS.map((s) => (
                  <button
                    key={s.symbol}
                    role="tab"
                    aria-selected={sym === s.symbol}
                    onClick={() => setSym(s.symbol)}
                    className={`relative rounded-full px-4 py-1.5 font-display text-xs font-bold uppercase tracking-tight transition-colors ${
                      sym === s.symbol ? "text-lemon" : "text-ink/60 hover:text-ink"
                    }`}
                  >
                    {sym === s.symbol && (
                      <motion.span layoutId="hero-sym" className="absolute inset-0 rounded-full bg-ink" transition={{ type: "spring", stiffness: 400, damping: 32 }} />
                    )}
                    <span className="relative">{s.symbol}</span>
                  </button>
                ))}
              </div>
              <div className="mt-4 flex items-baseline gap-3">
                <span className="num text-3xl font-semibold tracking-tight md:text-5xl">{last !== null ? `$${priceFmt(last)}` : "—"}</span>
                {changePct !== null && (
                  <span className={`num text-sm font-semibold ${changePct < 0 ? "text-loss" : "text-ink"}`}>
                    {changePct >= 0 ? "+" : ""}
                    {changePct.toFixed(2)}%
                  </span>
                )}
              </div>
              <p className="mt-1 flex items-center gap-2 text-xs text-ink/50">
                <LiveDot className="scale-75" />
                {SYMBOLS.find((s) => s.symbol === sym)?.label} · live from Hyperliquid · 5m
              </p>
            </div>

            {/* paid-out counter */}
            <div className="w-full rounded-3xl bg-lemon p-5 shadow-glow md:w-auto md:min-w-[280px]">
              <div className="flex items-center justify-between gap-6">
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink/70">Paid out so far</span>
                <LiveDot color="bg-ink" />
              </div>
              <div className="num mt-2 text-4xl font-semibold tracking-tight md:text-5xl">
                {paidOut !== null ? <CountUp value={paidOut} format={(n) => moneyFmt(n, 0)} duration={2.2} /> : "—"}
              </div>
              <p className="mt-1 text-xs text-ink/70">
                {paidOut !== null ? "USDC to traders + $STEWRA holders, on-chain" : "Live counter starts at launch. No made-up numbers."}
              </p>
            </div>
          </div>

          <div className="relative h-[260px] md:h-[380px]">
            {closes.length > 1 ? (
              <BendChart key={sym} closes={closes} live={live} reduced={reduced} className="absolute inset-0" />
            ) : (
              <div className="absolute inset-0 grid place-items-center">
                {series === "error" ? (
                  <p className="text-sm text-ink/50">Chart feed unavailable right now. Prices load straight from Hyperliquid when it is.</p>
                ) : (
                  <div className="h-[2px] w-40 overflow-hidden rounded-full bg-paper-line">
                    <motion.div className="h-full w-1/3 bg-ink" animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }} />
                  </div>
                )}
              </div>
            )}
            {!reduced && closes.length > 1 && (
              <span className="pointer-events-none absolute bottom-4 left-5 hidden font-mono text-[10px] uppercase tracking-[0.18em] text-ink/40 md:block">
                Move your cursor over the line
              </span>
            )}
          </div>
        </div>
      </motion.div>
    </section>
  );
}
