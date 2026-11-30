"use client";
import { CheckCircle2, CircleDashed, ShieldAlert } from "lucide-react";
import type { AccountDTO, RulesConfig } from "@stewra/shared";
import { usdFmt } from "@/lib/format";
import { cn, pctFromBps, usedBps } from "../lib";
import { StatusBadge } from "../states";
import { Card, CardTitle, ProgressBar } from "../ui";

function level(bps: number) {
  return bps > 9000 ? "text-loss" : bps > 7000 ? "text-amber-300" : "text-paper";
}

function Meter({ label, bps, detail, danger = true }: { label: string; bps: number; detail: string; danger?: boolean }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className={cn("num", danger ? level(bps) : "text-paper")}>{pctFromBps(bps, 1)}</span>
      </div>
      <ProgressBar bps={bps} danger={danger} label={label} />
      <div className="num mt-1 text-[11px] text-muted-dark">{detail}</div>
    </div>
  );
}

/** Live rule state: bars go lemon → amber (>70% used) → red (>90%, pulsing). */
export function RulesPanel({ account, rules }: { account: AccountDTO | undefined; rules: RulesConfig | undefined }) {
  if (!account) return null;
  const m = account.metrics;
  const dailyUsedAmt = BigInt(m.dailyLossLimit) - BigInt(m.dailyLossLeft);
  const ddUsedAmt = BigInt(m.drawdownLimit) - BigInt(m.drawdownLeft);
  const dailyBps = usedBps(dailyUsedAmt, m.dailyLossLimit);
  const ddBps = usedBps(ddUsedAmt, m.drawdownLimit);
  const maxDay = rules?.consistencyMaxDayBps ?? 0;
  const consBps = maxDay > 0 ? Math.min(10_000, Math.round((m.bestDayShareBps / maxDay) * 10_000)) : 0;
  const isChallenge = account.kind === "CHALLENGE";
  return (
    <Card className="p-4">
      <CardTitle right={<StatusBadge status={account.status} />}>Live rules</CardTitle>
      <div className="space-y-4">
        <Meter label="Daily loss used" bps={dailyBps} detail={`${usdFmt(dailyUsedAmt < 0n ? 0n : dailyUsedAmt)} of ${usdFmt(m.dailyLossLimit)} · resets 00:00 UTC`} />
        <Meter
          label={`Drawdown used${rules ? ` (${rules.drawdownMode})` : ""}`}
          bps={ddBps}
          detail={`Floor ${usdFmt(m.drawdownFloor)} · ${usdFmt(m.drawdownLeft)} left`}
        />
        {isChallenge ? (
          <Meter label="Profit target" bps={m.profitProgressBps} danger={false} detail={`${usdFmt(m.profit, { sign: true })} of ${usdFmt(m.profitTarget)}`} />
        ) : null}
        {isChallenge ? (
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Trading days</span>
            <span className="flex items-center gap-1.5">
              {Array.from({ length: Math.max(m.minTradingDays, 1) }).map((_, i) => (
                <span key={i} className={cn("h-2 w-5 rounded-full", i < m.tradingDays ? "bg-lemon" : "bg-ink-4")} />
              ))}
              <span className="num ml-1 text-paper">
                {m.tradingDays}/{m.minTradingDays}
              </span>
            </span>
          </div>
        ) : null}
        {rules?.consistencyEnabled ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-muted">
                Consistency
                {m.consistencyOk ? <CheckCircle2 className="h-3.5 w-3.5 text-lemon" /> : <ShieldAlert className="h-3.5 w-3.5 text-loss" />}
              </span>
              <span className={cn("num", m.consistencyOk ? "text-paper" : "text-loss")}>
                best day {pctFromBps(m.bestDayShareBps, 0)} / max {pctFromBps(maxDay, 0)}
              </span>
            </div>
            <ProgressBar bps={consBps} danger label="Consistency" />
          </div>
        ) : null}
        {account.status === "ACTIVE" && m.pending.length > 0 ? (
          <ul className="space-y-1.5 border-t border-ink-line pt-3 text-xs text-muted">
            {m.pending.map((p) => (
              <li key={p} className="flex gap-2">
                <CircleDashed className="mt-0.5 h-3 w-3 shrink-0" />
                {p}
              </li>
            ))}
          </ul>
        ) : null}
        {account.status === "FAILED" && account.failReason ? (
          <div className="rounded-xl border border-loss/30 bg-loss/10 p-3 text-xs text-paper/90">{account.failReason}</div>
        ) : null}
      </div>
    </Card>
  );
}
