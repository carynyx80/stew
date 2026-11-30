"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { usdFmt } from "@/lib/format";
import { useConfig } from "./data";
import { EASE_OUT, Eyebrow, Reveal, WordReveal, useSafeReducedMotion } from "./motion";

function Item({ q, children, open, onToggle }: { q: string; children: ReactNode; open: boolean; onToggle: () => void }) {
  const reduced = useSafeReducedMotion();
  const id = useId();
  return (
    <div className="border-b border-paper-line">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex w-full items-center justify-between gap-6 py-6 text-left md:py-7"
        >
          <span className="font-display text-base font-bold uppercase tracking-tight md:text-xl">{q}</span>
          <motion.span
            animate={{ rotate: open ? 45 : 0, backgroundColor: open ? "#D4FF3A" : "#F7F8F2" }}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 400, damping: 25 }}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink"
          >
            <Plus className="h-5 w-5" />
          </motion.span>
        </button>
      </h3>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            role="region"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.45, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div className="max-w-2xl pb-7 pr-12 text-[15px] leading-relaxed text-ink/70 md:text-base">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Faq() {
  const { config, rules, profitSplitBps, fees } = useConfig();
  const [open, setOpen] = useState<number | null>(0);
  const pct = (bps: number) => `${bps / 100}%`;

  const items: { q: string; a: ReactNode }[] = [
    {
      q: "Is the trading real?",
      a: (
        <>
          No, and we say so up front. Challenge and funded accounts trade <strong className="text-ink">simulated capital</strong>, filled against live
          Hyperliquid prices with a small simulated spread. Nothing you do moves a real market. What is real: your payouts, in USDC, on-chain.
        </>
      ),
    },
    {
      q: "Are payouts really paid in USDC?",
      a: (
        <>
          Yes. Funded traders request a payout and receive {pct(profitSplitBps)} of their profit in USDC on Elysium, sent from the company wallet. Every payout
          transaction is public and linked in the live feed{config ? <>, with a minimum of {usdFmt(config.payoutMinUsd, { decimals: 0 })} and at least {config.payoutMinDays} days between payouts</> : ""}.
        </>
      ),
    },
    {
      q: "What are the rules?",
      a: (
        <>
          Reach +{pct(rules.profitTargetBps)} profit. Don&apos;t lose more than {pct(rules.maxDailyLossBps)} of your starting balance in one UTC day, or more than{" "}
          {pct(rules.maxDrawdownBps)} in total ({rules.drawdownMode} drawdown). Trade on at least {rules.minTradingDays} different days. There is no time limit.
          {rules.consistencyEnabled ? ` No single day can be more than ${pct(rules.consistencyMaxDayBps)} of your total profit.` : ""}
        </>
      ),
    },
    {
      q: "What happens if I break a rule?",
      a: "The account closes immediately and the reason is shown in your dashboard with the exact numbers. The challenge fee is not refunded. You can start a new challenge any time.",
    },
    {
      q: "Why can I trade stocks on a Sunday?",
      a: "STEWRA prices come from Hyperliquid perpetuals on stocks, gold, indexes and crypto, which trade 24/7. Weekend and overnight prices can move differently from the regular session. That is part of the game.",
    },
    {
      q: "What do $STEWRA holders get?",
      a: `${pct(fees.holderShareBps)} of every challenge fee streams to $STEWRA holders, pro-rata to balance, claimable in USDC. Another ${pct(fees.buybackBps)} buys $STEWRA on the market and burns it. ${pct(fees.reserveBps)} goes to the payout reserve.`,
    },
    {
      q: "Is this financial advice or an investment?",
      a: "No. A challenge is a paid skill evaluation on simulated capital. Most challenges are not passed. Only spend what you are comfortable losing, and check that using STEWRA is legal where you live.",
    },
  ];

  return (
    <section id="faq" className="relative scroll-mt-20 bg-paper px-4 py-24 md:px-6 md:py-36">
      <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <Eyebrow>FAQ</Eyebrow>
          <h2 className="mt-5 font-display text-[11vw] font-black uppercase leading-[0.88] tracking-tightest sm:text-6xl lg:text-7xl">
            <WordReveal text="Straight answers." inView />
          </h2>
          {config?.mode === "paper" && (
            <Reveal className="mt-8">
              <div className="rounded-3xl border-2 border-ink bg-lemon p-5">
                <div className="font-display text-sm font-black uppercase tracking-tight">Paper mode is on</div>
                <p className="mt-1 text-sm text-ink/75">
                  STEWRA is running in paper mode: challenge purchases and payouts are simulated while we test in public. No real USDC moves until live mode is switched
                  on.
                </p>
              </div>
            </Reveal>
          )}
        </div>
        <div className="border-t border-paper-line">
          {items.map((it, i) => (
            <Item key={it.q} q={it.q} open={open === i} onToggle={() => setOpen(open === i ? null : i)}>
              {it.a}
            </Item>
          ))}
        </div>
      </div>
    </section>
  );
}
