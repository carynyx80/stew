"use client";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "framer-motion";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { mulBps, traderShare, USD_ONE } from "@stewra/shared";
import { usdFmt } from "@/lib/format";
import { useConfig } from "./data";
import { Eyebrow, Reveal, WordReveal, useSafeReducedMotion } from "./motion";
import { EnterAppButton } from "./transition";

const SNAP = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 } as const;

function sizeLabel(usd6: bigint): string {
  const dollars = usd6 / USD_ONE;
  if (dollars >= 1000n && dollars % 1000n === 0n) return `$${dollars / 1000n}K`;
  return usdFmt(usd6, { decimals: 0 });
}

function bpsPct(bps: number): string {
  return `${bps % 100 === 0 ? bps / 100 : (bps / 100).toFixed(1)}%`;
}

export function ChallengePicker() {
  const { config, tiers, rules, profitSplitBps } = useConfig();
  const reduced = useSafeReducedMotion();
  const n = tiers.length;
  const [idx, setIdx] = useState(Math.min(1, n - 1));
  const [w, setW] = useState(0);
  const dragging = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const fillW = useTransform(x, (v) => v + 14);

  const stopAt = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * w);
  const nearest = (px: number) => (n <= 1 || !w ? 0 : Math.max(0, Math.min(n - 1, Math.round((px / w) * (n - 1)))));

  // keep index valid if config swaps tiers
  useEffect(() => {
    setIdx((i) => Math.min(i, n - 1));
  }, [n]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (dragging.current) return;
    const target = stopAt(idx);
    if (reduced) {
      x.set(target);
      return;
    }
    const c = animate(x, target, SNAP);
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, w, n, reduced]);

  const tier = tiers[Math.min(idx, n - 1)];
  const size = BigInt(tier.accountSize);
  const price = BigInt(tier.price);
  const target = mulBps(size, rules.profitTargetBps);
  const daily = mulBps(size, rules.maxDailyLossBps);
  const dd = mulBps(size, rules.maxDrawdownBps);
  const payout = traderShare(target, profitSplitBps);
  const multiple10 = price > 0n ? (payout * 10n) / price : 0n;
  const discount = config?.stewraDiscountBps ?? 0;
  const salesPaused = config?.pauses?.sales ?? false;

  const onTrackDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.handle) return;
    const r = e.currentTarget.getBoundingClientRect();
    setIdx(nearest(e.clientX - r.left));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") setIdx((i) => Math.min(n - 1, i + 1));
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") setIdx((i) => Math.max(0, i - 1));
    else if (e.key === "Home") setIdx(0);
    else if (e.key === "End") setIdx(n - 1);
    else return;
    e.preventDefault();
  };

  const rows = [
    { k: "Profit target", v: `+${bpsPct(rules.profitTargetBps)}`, sub: `+${usdFmt(target, { decimals: 0 })}` },
    { k: "Max daily loss", v: `−${bpsPct(rules.maxDailyLossBps)}`, sub: `−${usdFmt(daily, { decimals: 0 })}` },
    { k: `Max drawdown${rules.drawdownMode === "trailing" ? " (trailing)" : ""}`, v: `−${bpsPct(rules.maxDrawdownBps)}`, sub: `−${usdFmt(dd, { decimals: 0 })}` },
    { k: "Min trading days", v: String(rules.minTradingDays), sub: "any days, weekends count" },
    { k: "Time limit", v: "None", sub: "take as long as you need" },
  ];

  const slide = reduced
    ? { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0 } }
    : {
        initial: { y: "60%", opacity: 0 },
        animate: { y: "0%", opacity: 1 },
        exit: { y: "-60%", opacity: 0 },
        transition: { type: "spring" as const, stiffness: 380, damping: 30 },
      };

  return (
    <section id="challenges" className="relative scroll-mt-20 bg-paper-2 px-4 py-24 md:px-6 md:py-36">
      <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="flex flex-col">
          <Eyebrow>Challenges</Eyebrow>
          <h2 className="mt-5 font-display text-[11vw] font-black uppercase leading-[0.88] tracking-tightest sm:text-6xl lg:text-7xl">
            <WordReveal text="Pick your size." inView highlight={[2]} />
          </h2>
          <p className="mt-6 max-w-md text-base leading-relaxed text-ink/70 md:text-lg">
            One phase. One target. Drag the handle and watch what you could take home. Same rules on every tier.
          </p>

          {/* slider */}
          <div className="mt-12 select-none md:mt-auto md:pt-12">
            <div className="relative px-[14px]">
              <div ref={trackRef} className="relative h-7 cursor-pointer touch-none" onPointerDown={onTrackDown}>
                <div className="absolute inset-x-[-14px] top-1/2 h-3 -translate-y-1/2 rounded-full bg-paper-line" />
                <motion.div className="absolute left-[-14px] top-1/2 h-3 -translate-y-1/2 rounded-full bg-ink" style={{ width: fillW }} />
                {tiers.map((t, i) => (
                  <span
                    key={t.id}
                    className={`absolute top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${i <= idx ? "bg-lemon" : "bg-ink/25"}`}
                    style={{ left: n <= 1 ? 0 : `${(i / (n - 1)) * 100}%` }}
                  />
                ))}
                <motion.div
                  data-handle="1"
                  role="slider"
                  tabIndex={0}
                  aria-label="Challenge size"
                  aria-valuemin={0}
                  aria-valuemax={n - 1}
                  aria-valuenow={idx}
                  aria-valuetext={`${sizeLabel(size)} account for ${usdFmt(price, { decimals: 0 })}`}
                  onKeyDown={onKey}
                  drag="x"
                  dragConstraints={{ left: 0, right: w }}
                  dragElastic={0.06}
                  dragMomentum={false}
                  onDragStart={() => {
                    dragging.current = true;
                  }}
                  onDrag={() => {
                    const i = nearest(x.get());
                    if (i !== idx) setIdx(i);
                  }}
                  onDragEnd={() => {
                    dragging.current = false;
                    const i = nearest(x.get());
                    setIdx(i);
                    animate(x, stopAt(i), SNAP);
                  }}
                  style={{ x }}
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.94 }}
                  whileDrag={{ scale: 1.12 }}
                  className="absolute left-[-14px] top-1/2 z-10 -mt-[14px] grid h-7 w-7 cursor-grab place-items-center rounded-full bg-lemon shadow-[0_0_0_3px_#0A0A0A,0_8px_24px_rgba(10,10,10,0.25)] outline-none focus-visible:shadow-[0_0_0_3px_#0A0A0A,0_0_0_7px_rgba(212,255,58,0.6)] active:cursor-grabbing"
                >
                  <span data-handle="1" className="h-2 w-2 rounded-full bg-ink" />
                </motion.div>
              </div>
            </div>
            <div className="mt-5 flex justify-between">
              {tiers.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setIdx(i)}
                  className={`text-left transition-colors ${i === n - 1 ? "text-right" : i > 0 ? "text-center" : ""} ${i === idx ? "text-ink" : "text-ink/40 hover:text-ink/70"}`}
                >
                  <div className="font-display text-lg font-black uppercase tracking-tight md:text-2xl">{sizeLabel(BigInt(t.accountSize))}</div>
                  <div className="num text-xs">{usdFmt(t.price, { decimals: 0 })}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* readout */}
        <Reveal delay={0.1}>
          <div className="relative overflow-hidden rounded-[32px] bg-ink p-6 text-paper md:p-10">
            <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-lemon/20 blur-3xl" />
            <div className="relative flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50">{tier.name} account</div>
                <div className="relative mt-2 h-[1.05em] overflow-hidden font-display text-[15vw] font-black uppercase leading-none tracking-tightest sm:text-7xl md:text-8xl">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div key={tier.id} {...slide}>
                      {sizeLabel(size)}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50">Fee</div>
                <div className="relative mt-2 h-[1.15em] overflow-hidden text-3xl font-semibold md:text-4xl">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div key={tier.id} className="num" {...slide}>
                      {usdFmt(price, { decimals: 0 })}
                    </motion.div>
                  </AnimatePresence>
                </div>
                <div className="text-xs text-paper/50">one-time, USDC</div>
              </div>
            </div>

            <ul className="relative mt-8 divide-y divide-ink-line border-y border-ink-line">
              {rows.map((r) => (
                <li key={r.k} className="flex items-center justify-between gap-4 py-3.5">
                  <span className="flex items-center gap-2.5 text-sm text-paper/70">
                    <Check className="h-4 w-4 text-lemon" strokeWidth={3} />
                    {r.k}
                  </span>
                  <span className="text-right">
                    <span className="num block text-sm font-semibold md:text-base">{r.v}</span>
                    <span className="num block text-[11px] text-paper/40">{r.sub}</span>
                  </span>
                </li>
              ))}
            </ul>

            <div className="relative mt-6 rounded-3xl bg-lemon p-5 text-ink md:p-6">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink/60">Potential payout</div>
                  <div className="relative mt-1 h-[1.1em] overflow-hidden font-display text-4xl font-black tracking-tight md:text-5xl">
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.div key={tier.id} className="num" {...slide}>
                        {usdFmt(payout, { decimals: 0 })}
                      </motion.div>
                    </AnimatePresence>
                  </div>
                </div>
                {multiple10 > 0n && (
                  <div className="rounded-full bg-ink px-3 py-1.5 font-mono text-xs font-semibold text-lemon">
                    {(multiple10 / 10n).toString()}
                    {multiple10 % 10n ? `.${multiple10 % 10n}` : ""}× your fee
                  </div>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink/70">
                {bpsPct(profitSplitBps)} of a {bpsPct(rules.profitTargetBps)} gain on {usdFmt(size, { decimals: 0 })}, paid in USDC. Shown for hitting the target exactly; not a promise of profit.
              </p>
            </div>

            <div className="relative mt-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <EnterAppButton href={`/buy?tier=${encodeURIComponent(tier.id)}`} label={salesPaused ? "Enter App" : `Start ${sizeLabel(size)}`} />
              <span className="text-xs text-paper/50">
                {salesPaused ? "New challenge sales are paused right now." : discount > 0 ? `Pay with $STEWRA and save ${bpsPct(discount)}.` : "Pay in USDC on Elysium."}
              </span>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
