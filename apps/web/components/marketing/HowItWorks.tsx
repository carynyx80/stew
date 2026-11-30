"use client";
import { AnimatePresence, motion, useMotionValueEvent, useScroll, useTransform } from "framer-motion";
import { BadgeDollarSign, ShoppingBag, Target, Wallet } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { mulBps, traderShare } from "@stewra/shared";
import { usdFmt } from "@/lib/format";
import { useConfig } from "./data";
import { Eyebrow, useSafeReducedMotion } from "./motion";

interface Step {
  n: string;
  title: string;
  body: string;
  icon: ReactNode;
  visual: ReactNode;
}

function Pill({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <span className={`num inline-flex items-center rounded-full px-3 py-1.5 text-xs font-semibold ${dark ? "bg-ink text-lemon" : "bg-paper text-ink"}`}>{children}</span>
  );
}

export function HowItWorks() {
  const ref = useRef<HTMLElement>(null);
  const reduced = useSafeReducedMotion();
  const { tiers, rules, profitSplitBps, config } = useConfig();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const [active, setActive] = useState(0);
  const bar = useTransform(scrollYProgress, [0, 1], ["0%", "100%"]);

  const tier = tiers[Math.min(1, tiers.length - 1)];
  const size = BigInt(tier.accountSize);
  const target = mulBps(size, rules.profitTargetBps);
  const share = traderShare(target, profitSplitBps);
  const pct = (bps: number) => `${bps / 100}%`;

  const steps: Step[] = [
    {
      n: "01",
      title: "Buy",
      body: `Pick a challenge from ${usdFmt(tiers[0].price, { decimals: 0 })}. Pay once in USDC on Elysium and your simulated account opens the moment the transfer confirms.`,
      icon: <ShoppingBag className="h-5 w-5" />,
      visual: (
        <div className="flex flex-wrap gap-2">
          {tiers.map((t) => (
            <Pill key={t.id} dark={t.id === tier.id}>
              {usdFmt(t.accountSize, { decimals: 0 })} · {usdFmt(t.price, { decimals: 0 })}
            </Pill>
          ))}
        </div>
      ),
    },
    {
      n: "02",
      title: "Pass",
      body: `Hit +${pct(rules.profitTargetBps)} without losing ${pct(rules.maxDailyLossBps)} in a day or ${pct(rules.maxDrawdownBps)} overall. Trade on at least ${rules.minTradingDays} days. No time limit, no weekends off.`,
      icon: <Target className="h-5 w-5" />,
      visual: (
        <div className="flex flex-wrap gap-2">
          <Pill dark>Target +{pct(rules.profitTargetBps)}</Pill>
          <Pill>Daily −{pct(rules.maxDailyLossBps)}</Pill>
          <Pill>Max −{pct(rules.maxDrawdownBps)}</Pill>
          <Pill>{rules.minTradingDays}+ days</Pill>
        </div>
      ),
    },
    {
      n: "03",
      title: "Get funded",
      body: "Pass and you get a funded account with the same rules and no profit target. Keep trading the same live markets, 24/7.",
      icon: <Wallet className="h-5 w-5" />,
      visual: (
        <div className="flex flex-wrap gap-2">
          <Pill dark>Funded {usdFmt(size, { decimals: 0 })}</Pill>
          <Pill>No target</Pill>
          <Pill>Same rules</Pill>
        </div>
      ),
    },
    {
      n: "04",
      title: "Get paid",
      body: `Request a payout and receive ${pct(profitSplitBps)} of your profit in USDC, sent on-chain to your wallet${
        config ? ` (min ${usdFmt(config.payoutMinUsd, { decimals: 0 })}, every ${config.payoutMinDays} days)` : ""
      }. Every transaction is public.`,
      icon: <BadgeDollarSign className="h-5 w-5" />,
      visual: (
        <div className="flex flex-wrap gap-2">
          <Pill dark>
            +{usdFmt(target, { decimals: 0 })} profit → {usdFmt(share, { decimals: 0 })} to you
          </Pill>
          <Pill>USDC · on-chain</Pill>
        </div>
      ),
    },
  ];

  useMotionValueEvent(scrollYProgress, "change", (v) => {
    const i = Math.min(steps.length - 1, Math.max(0, Math.floor(v * steps.length * 0.999)));
    if (i !== active) setActive(i);
  });

  const step = steps[active];

  return (
    <section ref={ref} id="how" className="relative scroll-mt-0 bg-paper-2" style={{ height: `${steps.length * 85 + 40}vh` }}>
      <div className="sticky top-0 flex h-[100svh] flex-col overflow-hidden px-4 pb-8 pt-24 md:px-6 md:pt-28">
        <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col">
          <div className="flex items-center justify-between gap-4">
            <Eyebrow>How it works</Eyebrow>
            <span className="num text-sm text-ink/50">
              {step.n} / {steps.length.toString().padStart(2, "0")}
            </span>
          </div>

          {/* step tabs */}
          <div className="mt-6 grid grid-cols-4 gap-2">
            {steps.map((s, i) => (
              <div key={s.n} className="min-w-0">
                <div className="h-1 overflow-hidden rounded-full bg-paper-line">
                  <motion.div
                    className="h-full rounded-full bg-ink"
                    initial={false}
                    animate={{ width: i <= active ? "100%" : "0%" }}
                    transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 200, damping: 30 }}
                  />
                </div>
                <div className={`mt-2 truncate font-display text-[10px] font-bold uppercase tracking-tight sm:text-xs ${i === active ? "text-ink" : "text-ink/35"}`}>
                  {s.title}
                </div>
              </div>
            ))}
          </div>

          <div className="relative mt-8 flex-1 md:mt-12">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={step.n}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 60, filter: "blur(8px)" }}
                animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -60, filter: "blur(8px)" }}
                transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 220, damping: 26 }}
                className="grid h-full content-start gap-8 lg:grid-cols-[1.3fr_1fr] lg:content-center lg:gap-16"
              >
                <div>
                  <div className="flex items-end gap-4">
                    <span className="font-display text-[26vw] font-black leading-[0.8] tracking-tightest text-lemon [-webkit-text-stroke:2px_#0A0A0A] sm:text-[9rem] lg:text-[12rem]">
                      {step.n}
                    </span>
                  </div>
                  <h3 className="mt-4 font-display text-[12vw] font-black uppercase leading-[0.9] tracking-tightest sm:text-6xl lg:text-8xl">{step.title}</h3>
                </div>
                <div className="lg:pt-10">
                  <div className="grid h-11 w-11 place-items-center rounded-2xl bg-ink text-lemon">{step.icon}</div>
                  <p className="mt-5 max-w-md text-base leading-relaxed text-ink/75 md:text-lg">{step.body}</p>
                  <div className="mt-6 rounded-3xl bg-lemon/40 p-4">{step.visual}</div>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="mt-6 h-[2px] w-full overflow-hidden rounded-full bg-paper-line" aria-hidden>
            <motion.div className="h-full bg-ink" style={{ width: bar }} />
          </div>
        </div>
      </div>
      {/* Screen-reader / no-JS friendly list */}
      <ol className="sr-only">
        {steps.map((s) => (
          <li key={s.n}>
            {s.title}: {s.body}
          </li>
        ))}
      </ol>
    </section>
  );
}
