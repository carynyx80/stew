"use client";
import { XIcon } from "@/components/ui/XLink";
import { X_URL } from "@/lib/social";
import { motion, useScroll, useTransform } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { useRef } from "react";
import { ELYSIUM_CHAIN_ID, explorerAddress } from "@stewra/shared";
import { Logo } from "@/components/ui/Logo";
import { env } from "@/lib/env";
import { shortAddr } from "@/lib/format";
import { useConfig } from "./data";
import { WordReveal, useSafeReducedMotion } from "./motion";
import { EnterAppButton } from "./transition";

export function FinalCta() {
  const ref = useRef<HTMLElement>(null);
  const reduced = useSafeReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] });
  const scale = useTransform(scrollYProgress, [0, 1], [0.86, 1]);
  const radius = useTransform(scrollYProgress, [0, 1], [64, 0]);

  return (
    <section ref={ref} className="relative bg-paper">
      <motion.div
        style={reduced ? undefined : { scale, borderTopLeftRadius: radius, borderTopRightRadius: radius }}
        className="relative origin-bottom overflow-hidden bg-lemon px-4 py-24 md:px-6 md:py-40"
      >
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-10 md:flex-row md:items-end md:justify-between">
          <h2 className="font-display text-[15vw] font-black uppercase leading-[0.84] tracking-tightest md:text-[9vw] 2xl:text-[10rem]">
            <span className="block">
              <WordReveal text="Your" inView />
            </span>
            <span className="block">
              <WordReveal text="move." inView delay={0.1} />
            </span>
          </h2>
          <div className="flex flex-col items-start gap-4">
            <p className="max-w-xs text-base text-ink/75">The markets are open right now. They&apos;ll still be open at 3am.</p>
            <EnterAppButton size="xl" variant="ink" />
          </div>
        </div>
      </motion.div>
    </section>
  );
}

export function Footer() {
  const { config } = useConfig();
  const wallet = config?.companyWallet ?? env.companyWallet;

  return (
    <footer className="relative overflow-hidden bg-ink px-4 pb-8 pt-16 text-paper md:px-6 md:pt-24">
      <div className="mx-auto max-w-7xl">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Logo variant="full" size={40} tone="light" glow />
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-paper/60">
              24/7 stocks, gold and index prop challenges on simulated capital. Real USDC payouts. Built on Elysium.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-ink-line px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-paper/60">
              <span className="h-1.5 w-1.5 rounded-full bg-lemon" /> Built on Elysium · chain {config?.chainId ?? ELYSIUM_CHAIN_ID}
            </div>
          </div>
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/40">Community</div>
            <ul className="mt-4 space-y-2 text-sm">
              <li>
                <a href={X_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-paper/80 hover:text-lemon">
                  <XIcon className="h-3.5 w-3.5" /> Follow on X <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </li>
              <li>
                <a href="#" className="inline-flex items-center gap-1 text-paper/80 hover:text-lemon">
                  Telegram <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </li>
            </ul>
          </div>
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-paper/40">Transparency</div>
            <ul className="mt-4 space-y-2 text-sm">
              <li>
                <a href={explorerAddress(wallet)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-paper/80 hover:text-lemon">
                  Company wallet <span className="num text-paper/50">{shortAddr(wallet)}</span> <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </li>
              <li>
                <a href="#holders" className="text-paper/80 hover:text-lemon">
                  Buybacks &amp; burns
                </a>
              </li>
              <li>
                <a href="#faq" className="text-paper/80 hover:text-lemon">
                  FAQ
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div
          aria-hidden
          className="mt-16 select-none font-display text-[16.5vw] font-black uppercase leading-[0.8] tracking-tightest text-paper md:mt-24 2xl:text-[14rem]"
        >
          STEWRA
        </div>

        <div className="mt-8 flex flex-col gap-4 border-t border-ink-line pt-6 text-[11px] leading-relaxed text-paper/40 md:flex-row md:justify-between">
          <p className="max-w-3xl">
            Risk disclaimer: STEWRA challenges are skill evaluations on simulated accounts. No real trades are placed and no client funds are invested. Challenge fees
            are payments for an evaluation service, not deposits or investments. Past performance of any trader is not indicative of future results. $STEWRA is not
            an investment product and holder rewards depend on challenge sales. Nothing here is financial advice.
          </p>
          <p className="shrink-0">© STEWRA</p>
        </div>
      </div>
    </footer>
  );
}
