"use client";
import { motion } from "framer-motion";
import { ArrowUpRight, CalendarCheck, Clock, XCircle } from "lucide-react";
import Link from "next/link";
import type { AccountDTO, TierConfig } from "@stewra/shared";
import { accountLabel, usdFmt } from "@/lib/format";
import { cn, dateFmt, pctFromBps, usedBps } from "./lib";
import { StatusBadge } from "./states";
import { Card, ProgressBar } from "./ui";

export function tierName(tiers: TierConfig[] | undefined, id: string) {
  return tiers?.find((t) => t.id === id)?.name ?? id;
}

/** Shared metric rows: profit target, daily loss left, drawdown left, trading days. */
export function RuleBars({ a, compact }: { a: AccountDTO; compact?: boolean }) {
  const m = a.metrics;
  const dailyUsed = usedBps(BigInt(m.dailyLossLimit) - BigInt(m.dailyLossLeft), m.dailyLossLimit);
  const ddUsed = usedBps(BigInt(m.drawdownLimit) - BigInt(m.drawdownLeft), m.drawdownLimit);
  const daysBps = m.minTradingDays > 0 ? Math.min(10_000, Math.round((m.tradingDays / m.minTradingDays) * 10_000)) : 10_000;
  const isChallenge = a.kind === "CHALLENGE";
  return (
    <div className={cn("space-y-3", compact && "space-y-2.5")}>
      {isChallenge ? (
        <Row label="Profit target" value={`${usdFmt(m.profit, { sign: true })} / ${usdFmt(m.profitTarget)}`} hint={pctFromBps(m.profitProgressBps, 0)}>
          <ProgressBar bps={m.profitProgressBps} label="Profit target progress" />
        </Row>
      ) : null}
      <Row label="Daily loss left" value={`${usdFmt(m.dailyLossLeft)} / ${usdFmt(m.dailyLossLimit)}`} hint={`${pctFromBps(dailyUsed, 0)} used`}>
        <ProgressBar bps={dailyUsed} danger label="Daily loss used" />
      </Row>
      <Row label="Drawdown left" value={`${usdFmt(m.drawdownLeft)} / ${usdFmt(m.drawdownLimit)}`} hint={`${pctFromBps(ddUsed, 0)} used`}>
        <ProgressBar bps={ddUsed} danger label="Drawdown used" />
      </Row>
      {isChallenge ? (
        <Row label="Trading days" value={`${m.tradingDays} / ${m.minTradingDays} min`}>
          <ProgressBar bps={daysBps} label="Trading days" />
        </Row>
      ) : null}
    </div>
  );
}

function Row({ label, value, hint, children }: { label: string; value: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="num truncate text-paper/90">
          {value}
          {hint ? <span className="ml-1.5 text-muted">{hint}</span> : null}
        </span>
      </div>
      {children}
    </div>
  );
}

export function AccountCard({ a, tiers, index = 0 }: { a: AccountDTO; tiers?: TierConfig[]; index?: number }) {
  const profit = BigInt(a.equity) - BigInt(a.startingBalance);
  const failed = a.status === "FAILED";
  const tradable = a.status === "ACTIVE" || a.status === "FUNDED";
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05, duration: 0.3 }}>
      <Card className={cn("flex h-full flex-col transition-colors", failed ? "border-loss/30" : "hover:border-lemon/30")}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="num text-sm text-muted">{accountLabel(a.number)}</span>
              <StatusBadge status={a.status} />
            </div>
            <div className="mt-1 truncate font-display text-base font-medium text-paper">
              {tierName(tiers, a.tierId)} · {usdFmt(a.startingBalance, { decimals: 0 })}
            </div>
            <div className="text-xs text-muted">
              {a.kind === "FUNDED" ? "Funded account" : `Challenge · Phase ${a.phase}`}
            </div>
          </div>
          {tradable ? (
            <Link
              href={`/trade?account=${a.id}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-lemon px-2.5 py-1.5 text-xs font-bold text-ink transition-shadow hover:shadow-glow-sm"
            >
              Trade <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Equity</div>
            <div className="num text-xl text-paper">{usdFmt(a.equity)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">PnL</div>
            <div className={cn("num text-xl", profit < 0n ? "text-loss" : profit > 0n ? "text-lemon" : "text-paper")}>{usdFmt(profit, { sign: true })}</div>
          </div>
        </div>

        {failed ? (
          <div className="mb-4 rounded-xl border border-loss/30 bg-loss/10 p-3 text-xs text-paper/90">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-loss">
              <XCircle className="h-3.5 w-3.5" /> Breached {a.failCode ? `· ${a.failCode.replace("_", " ").toLowerCase()}` : ""}
            </div>
            {a.failReason ?? "Account failed a rule."}
            {a.failedAt ? (
              <div className="mt-1 flex items-center gap-1 text-muted">
                <Clock className="h-3 w-3" /> {dateFmt(a.failedAt)}
              </div>
            ) : null}
          </div>
        ) : null}

        <RuleBars a={a} compact />

        {a.status === "PASSED" ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-lemon/30 bg-lemon/10 p-3 text-xs text-lemon">
            <CalendarCheck className="h-4 w-4" /> Passed {a.passedAt ? dateFmt(a.passedAt) : ""}. A funded account has been created for you, find it under Active.
          </div>
        ) : null}

        {a.status === "ACTIVE" && a.metrics.pending.length > 0 ? (
          <ul className="mt-4 space-y-1 border-t border-ink-line pt-3 text-xs text-muted">
            {a.metrics.pending.map((p) => (
              <li key={p} className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                {p}
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </motion.div>
  );
}
