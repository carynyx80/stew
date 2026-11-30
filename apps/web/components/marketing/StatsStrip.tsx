"use client";
import { usdToNumber } from "@/lib/format";
import { moneyFmt, useStats } from "./data";
import { CountUp, Reveal } from "./motion";

const nf = new Intl.NumberFormat("en-US");

/** Real numbers from /stats (or the live socket). Pre-launch: honest dashes. */
export function StatsStrip() {
  const stats = useStats();
  const cells: { label: string; value: number | null; format: (n: number) => string; note: string }[] = [
    {
      label: "Paid to traders",
      value: stats ? usdToNumber(stats.totalPaidToTraders) : null,
      format: (n) => moneyFmt(n, 0),
      note: "USDC, on-chain",
    },
    {
      label: "Pass rate",
      value: stats ? stats.passRateBps / 100 : null,
      format: (n) => `${n.toFixed(1)}%`,
      note: "of finished challenges",
    },
    {
      label: "Challenges sold",
      value: stats ? stats.challengesSold : null,
      format: (n) => nf.format(Math.round(n)),
      note: "all tiers",
    },
    {
      label: "Paid to holders",
      value: stats ? usdToNumber(stats.holderRewardsAccrued) : null,
      format: (n) => moneyFmt(n, 0),
      note: "streamed to $STEWRA",
    },
  ];

  return (
    <section aria-label="Live stats" className="relative bg-paper px-4 pb-6 md:px-6">
      <Reveal className="mx-auto max-w-7xl">
        <div className="grid grid-cols-2 overflow-hidden rounded-[28px] border border-paper-line bg-paper lg:grid-cols-4">
          {cells.map((c, i) => (
            <div
              key={c.label}
              className={`relative p-5 md:p-8 ${i % 2 === 1 ? "border-l border-paper-line" : ""} ${i >= 2 ? "border-t border-paper-line lg:border-t-0" : ""} ${
                i === 2 ? "lg:border-l" : ""
              }`}
            >
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/50 md:text-[11px]">{c.label}</div>
              <div className="num mt-3 truncate text-[26px] font-semibold leading-none tracking-tight md:text-5xl">
                {c.value !== null ? <CountUp value={c.value} format={c.format} /> : <span className="text-ink/25">—</span>}
              </div>
              <div className="mt-2 text-xs text-ink/50">{c.value !== null ? c.note : "Goes live at launch"}</div>
            </div>
          ))}
        </div>
        {stats?.mode === "paper" && (
          <p className="mt-3 text-center font-mono text-[11px] uppercase tracking-[0.16em] text-ink/50">
            Paper mode: figures reflect simulated payouts while we test in public.
          </p>
        )}
      </Reveal>
    </section>
  );
}
