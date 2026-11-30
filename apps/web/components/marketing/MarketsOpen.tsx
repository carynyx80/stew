"use client";
import { motion, useScroll, useTransform } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { CATEGORY_LABELS, MARKET_BY_SYMBOL } from "@stewra/shared";
import { priceFmt, useMids, usePrevDay } from "./data";
import { Eyebrow, LiveDot, Reveal, WordReveal, useSafeReducedMotion } from "./motion";

const SHOW = ["NVDA", "TSLA", "AAPL", "GOLD", "SILVER", "SP500", "XYZ100", "BTC", "ETH"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pad(n: number) {
  return n.toString().padStart(2, "0");
}

/** Clock state set only after mount (no server/client time mismatch). */
function useNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function PriceCell({ symbol, price, prev }: { symbol: string; price: number | undefined; prev: number | undefined }) {
  const m = MARKET_BY_SYMBOL[symbol];
  const last = useRef<number | undefined>(undefined);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    if (price === undefined) return;
    const was = last.current;
    last.current = price;
    if (was === undefined || was === price) return;
    setFlash(price > was ? "up" : "down");
    const id = setTimeout(() => setFlash(null), 700);
    return () => clearTimeout(id);
  }, [price]);

  const chg = price !== undefined && prev ? ((price - prev) / prev) * 100 : null;

  return (
    <div className="group relative overflow-hidden rounded-3xl border border-paper-line bg-paper p-4 transition-colors hover:border-ink/20 md:p-6">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-display text-base font-black uppercase tracking-tight md:text-xl">{symbol}</div>
          <div className="truncate text-xs text-ink/50">{m?.name ?? symbol}</div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-lemon px-2 py-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-ink md:text-[10px]">
          <LiveDot color="bg-ink" className="scale-75" /> Open now
        </span>
      </div>
      <div className="mt-5 flex items-baseline justify-between gap-2 md:mt-8">
        <span
          className={`num rounded-md text-lg font-semibold tracking-tight transition-colors duration-500 md:text-2xl ${
            flash === "up" ? "bg-lemon-light" : flash === "down" ? "text-loss" : ""
          }`}
        >
          {price !== undefined ? `$${priceFmt(price)}` : <span className="text-ink/25">—</span>}
        </span>
        {chg !== null && (
          <span className={`num text-xs font-semibold ${chg < 0 ? "text-loss" : "text-ink/70"}`}>
            {chg >= 0 ? "+" : ""}
            {chg.toFixed(2)}%
          </span>
        )}
      </div>
      <div className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ink/35">{m ? CATEGORY_LABELS[m.category] : ""}</div>
    </div>
  );
}

export function MarketsOpen() {
  const now = useNow();
  const mids = useMids();
  const prev = usePrevDay();
  const reduced = useSafeReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const bigX = useTransform(scrollYProgress, [0, 1], ["8%", "-38%"]);

  const utcDay = now ? (now.getUTCDay() + 6) % 7 : -1; // Mon=0
  const isWeekend = utcDay >= 5;
  const utc = now ? `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}` : "--:--:--";
  const local = now ? `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` : "--:--:--";
  const tz = now ? Intl.DateTimeFormat().resolvedOptions().timeZone?.split("/").pop()?.replace(/_/g, " ") ?? "Local" : "Local";

  return (
    <section ref={ref} id="markets" className="relative scroll-mt-20 overflow-hidden bg-paper py-24 md:py-36">
      {/* scroll-linked giant type */}
      <motion.div
        aria-hidden
        style={reduced ? undefined : { x: bigX }}
        className="pointer-events-none absolute left-0 top-10 select-none whitespace-nowrap font-display text-[34vw] font-black uppercase leading-none tracking-tightest text-paper-2 md:top-6"
      >
        24/7 · 365 · 24/7
      </motion.div>

      <div className="relative mx-auto max-w-7xl px-4 md:px-6">
        <div className="flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <Eyebrow>Markets</Eyebrow>
            <h2 className="mt-5 font-display text-[11vw] font-black uppercase leading-[0.88] tracking-tightest sm:text-6xl lg:text-7xl">
              <WordReveal text="Markets never close." inView highlight={[2]} />
            </h2>
            <p className="mt-6 max-w-lg text-base leading-relaxed text-ink/70 md:text-lg">
              Stocks, gold and indexes trade around the clock as perpetuals on Hyperliquid. So do you. Earnings at midnight, gold
              on a Sunday, the S&amp;P on Christmas: it&apos;s all live.
            </p>
          </div>

          {/* clock */}
          <Reveal className="w-full shrink-0 lg:w-[460px]">
            <div className="rounded-[28px] bg-ink p-5 text-paper md:p-7">
              <div className="grid grid-cols-2 gap-6">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-paper/50">UTC</div>
                  <div className="num mt-1 text-2xl font-semibold tracking-tight sm:text-3xl md:text-4xl lg:text-[2.1rem]" suppressHydrationWarning>
                    {utc}
                  </div>
                </div>
                <div>
                  <div className="truncate font-mono text-[10px] uppercase tracking-[0.18em] text-paper/50">{tz}</div>
                  <div className="num mt-1 text-2xl font-semibold tracking-tight sm:text-3xl text-lemon md:text-4xl lg:text-[2.1rem]" suppressHydrationWarning>
                    {local}
                  </div>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-7 gap-1.5">
                {DAYS.map((d, i) => (
                  <div
                    key={d}
                    className={`rounded-xl py-2 text-center ${i === utcDay ? "bg-lemon text-ink" : i >= 5 ? "bg-lemon/15 text-lemon" : "bg-ink-3 text-paper/70"}`}
                  >
                    <div className="font-mono text-[10px] uppercase">{d}</div>
                    <div className="text-[9px] font-semibold uppercase opacity-80">open</div>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-sm text-paper/60">
                {now === null ? "Every day. Every hour." : isWeekend ? "It's the weekend. Wall Street is closed. STEWRA isn't." : "Weekends too. Yes, really."}
              </p>
            </div>
          </Reveal>
        </div>

        <div className="mt-12 grid grid-cols-2 gap-3 md:mt-16 md:gap-4 lg:grid-cols-3">
          {SHOW.map((s, i) => (
            <Reveal key={s} delay={(i % 3) * 0.06} y={20}>
              <PriceCell symbol={s} price={mids[s]} prev={prev[s]} />
            </Reveal>
          ))}
        </div>
        <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-ink/40">Mid prices, live from Hyperliquid. Your challenge fills at these prices, plus a small simulated spread.</p>
      </div>
    </section>
  );
}
