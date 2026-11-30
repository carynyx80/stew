"use client";
import Link from "next/link";
import type { PublicConfigDTO } from "@stewra/shared";
import { accountLabel, usdFmt } from "@/lib/format";
import { tierName } from "./AccountCard";
import { useAccounts, useConfig } from "./hooks";
import { cn, dateFmt, pctFromBps } from "./lib";
import { ApiDown, AuthGate, PageHeader, PageSkeleton, StatusBadge } from "./states";
import { buttonCls, Card, CardTitle, EmptyRow, Table, Td } from "./ui";

export function RulesExplainer({ cfg }: { cfg: PublicConfigDTO | undefined }) {
  if (!cfg) return <Card className="text-sm text-muted">Rule parameters load from the STEWRA API and are unavailable right now.</Card>;
  const r = cfg.rules;
  const items: [string, string][] = [
    ["Profit target", `Reach +${pctFromBps(r.profitTargetBps, 0)} on your starting balance${r.phase2Enabled ? `, then +${pctFromBps(r.phase2ProfitTargetBps, 0)} in phase 2` : ""}.`],
    ["Max daily loss", `Equity may not fall more than ${pctFromBps(r.maxDailyLossBps, 0)} of starting balance below the day's opening equity (00:00 UTC).`],
    [
      "Max drawdown",
      r.drawdownMode === "trailing"
        ? `Trailing ${pctFromBps(r.maxDrawdownBps, 0)}: the floor follows your equity high-water mark up to the starting balance.`
        : `Static ${pctFromBps(r.maxDrawdownBps, 0)}: equity may never touch starting balance minus ${pctFromBps(r.maxDrawdownBps, 0)}.`,
    ],
    ["Trading days", `Trade on at least ${r.minTradingDays} different UTC days.`],
    ...(r.consistencyEnabled ? ([["Consistency", `No single day may exceed ${pctFromBps(r.consistencyMaxDayBps, 0)} of total profit.`]] as [string, string][]) : []),
    ["Fair play", `Trades closed in under ${r.minHoldSeconds}s count as scalps (max ${r.maxScalpTradesPerDay}/day).${r.hedgeDetectionEnabled ? " Hedging across accounts is detected and breaches." : ""}`],
    ["Profit split", `Funded traders keep ${pctFromBps(cfg.profitSplitBps, 0)} of profits.`],
  ];
  return (
    <Card>
      <CardTitle>Rules</CardTitle>
      <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        {items.map(([k, v]) => (
          <div key={k} className="border-l-2 border-lemon/40 pl-3">
            <dt className="text-sm font-semibold text-paper">{k}</dt>
            <dd className="mt-0.5 text-sm text-muted">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Inner() {
  const cfg = useConfig();
  const q = useAccounts();
  const rows = [...(q.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <PageHeader
        eyebrow="Challenges"
        title="Challenge history"
        sub="Every account you've opened, including failed ones and why."
        right={
          <Link href="/buy" className={buttonCls()}>
            New challenge
          </Link>
        }
      />
      <div className="space-y-5">
        <Card>
          {q.isLoading ? (
            <PageSkeleton />
          ) : q.isError ? (
            <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <Table head={["Account", "Tier", "Type", "Status", "Start", "Equity", "Result", "Opened", "Detail"]} empty={rows.length === 0 ? <EmptyRow>No challenges yet.</EmptyRow> : null}>
              {rows.map((a) => {
                const p = BigInt(a.equity) - BigInt(a.startingBalance);
                return (
                  <tr key={a.id} className="align-top">
                    <Td className="num text-paper">{accountLabel(a.number)}</Td>
                    <Td>{tierName(cfg.data?.tiers, a.tierId)}</Td>
                    <Td className="text-muted">{a.kind === "FUNDED" ? "Funded" : `Phase ${a.phase}`}</Td>
                    <Td>
                      <StatusBadge status={a.status} />
                    </Td>
                    <Td className="num">{usdFmt(a.startingBalance, { decimals: 0 })}</Td>
                    <Td className="num">{usdFmt(a.equity)}</Td>
                    <Td className={cn("num", p < 0n ? "text-loss" : p > 0n ? "text-lemon" : "")}>{usdFmt(p, { sign: true })}</Td>
                    <Td className="text-muted">{dateFmt(a.createdAt)}</Td>
                    <Td className="max-w-[320px] whitespace-normal text-xs">
                      {a.status === "FAILED" ? (
                        <span className="text-loss">
                          {a.failReason ?? a.failCode ?? "Failed"} {a.failedAt ? <span className="text-muted">· {dateFmt(a.failedAt)}</span> : null}
                        </span>
                      ) : a.status === "PASSED" ? (
                        <span className="text-lemon">Passed {dateFmt(a.passedAt)}</span>
                      ) : a.status === "ACTIVE" ? (
                        <span className="text-muted">{a.metrics.pending.join(" · ") || "On track"}</span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
        <RulesExplainer cfg={cfg.data} />
      </div>
    </>
  );
}

export function ChallengesView() {
  return (
    <AuthGate>
      <Inner />
    </AuthGate>
  );
}
