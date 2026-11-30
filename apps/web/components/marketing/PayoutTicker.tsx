"use client";
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { useMemo } from "react";
import { explorerTx, type PayoutFeedItemDTO } from "@stewra/shared";
import { useLive } from "@/lib/ws";
import { isArray, usdCompact, useApiData } from "./data";
import { LiveDot, useSafeReducedMotion } from "./motion";

function Item({ p }: { p: PayoutFeedItemDTO }) {
  const body = (
    <>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-lemon font-display text-[11px] font-black text-ink">$</span>
      <span className="whitespace-nowrap text-sm text-paper/70 md:text-base">
        <span className="font-semibold text-paper">{p.label}</span> got paid{" "}
        <span className="num font-semibold text-lemon">{usdCompact(p.amount)}</span>
      </span>
      {p.simulated ? (
        <span className="rounded-full border border-ink-line px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-paper/40">sim</span>
      ) : p.txHash ? (
        <ArrowUpRight className="h-4 w-4 text-paper/40 transition-colors group-hover:text-lemon" />
      ) : null}
    </>
  );
  const cls = "group flex shrink-0 items-center gap-3 rounded-full border border-ink-line bg-ink-2 py-2 pl-2 pr-4";
  if (p.txHash && !p.simulated) {
    return (
      <a href={explorerTx(p.txHash)} target="_blank" rel="noreferrer" className={`${cls} hover:border-lemon/40`} aria-label={`${p.label} got paid ${usdCompact(p.amount)}, view transaction`}>
        {body}
      </a>
    );
  }
  return <div className={cls}>{body}</div>;
}

/** Anonymized payout marquee: /payouts/feed merged with live socket pushes. */
export function PayoutTicker() {
  const reduced = useSafeReducedMotion();
  const live = useLive().feed;
  const fetched = useApiData<PayoutFeedItemDTO[]>("/payouts/feed", isArray, 60_000);

  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: PayoutFeedItemDTO[] = [];
    for (const p of [...live, ...(fetched ?? [])]) {
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    return out.slice(0, 30);
  }, [live, fetched]);

  // Repeat short lists so the marquee track is always wider than the viewport.
  const loop = useMemo(() => {
    if (!items.length) return [];
    const reps = Math.max(1, Math.ceil(8 / items.length));
    return Array.from({ length: reps }, () => items).flat();
  }, [items]);

  return (
    <section aria-label="Recent payouts" className="relative overflow-hidden bg-ink py-5 text-paper md:py-6">
      <div className="mx-auto mb-4 flex max-w-7xl items-center gap-2 px-4 font-mono text-[11px] uppercase tracking-[0.18em] text-paper/50 md:px-6">
        <LiveDot /> Live payouts
      </div>
      {items.length === 0 ? (
        <div className="mx-auto max-w-7xl px-4 md:px-6">
          <div className="flex flex-col gap-1 rounded-full border border-dashed border-ink-line px-5 py-3 text-sm text-paper/60 sm:flex-row sm:items-center sm:gap-3">
            <span className="font-semibold text-paper">No payouts yet.</span>
            <span>The first one lands here, with its on-chain transaction, the moment it&apos;s sent.</span>
          </div>
        </div>
      ) : reduced ? (
        <div className="flex gap-3 overflow-x-auto px-4 pb-1 md:px-6">
          {items.map((p) => (
            <Item key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <div className="relative [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]">
          <motion.div
            className="flex w-max gap-3 pr-3"
            animate={{ x: ["0%", "-50%"] }}
            transition={{ duration: Math.max(20, loop.length * 4), repeat: Infinity, ease: "linear" }}
          >
            {[0, 1].map((half) =>
              loop.map((p, i) => (
                <div key={`${half}-${i}-${p.id}`} aria-hidden={half === 1 || i >= items.length} className="flex">
                  <Item p={p} />
                </div>
              )),
            )}
          </motion.div>
        </div>
      )}
    </section>
  );
}
