"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { CalendarClock, CheckCircle2, CircleAlert, ExternalLink, HandCoins } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { explorerTx, type PayoutDTO, type PayoutEligibilityDTO, type TypedDataPayload } from "@stewra/shared";
import { api } from "@/lib/api";
import { Logo } from "@/components/ui/Logo";
import { accountLabel, usdFmt } from "@/lib/format";
import { tierName } from "./AccountCard";
import { useAccounts, useConfig } from "./hooks";
import { apiList, dateFmt, errMsg, isUserRejection, pctFromBps } from "./lib";
import { useSignPayload } from "./sign";
import { ApiDown, AuthGate, PageHeader, PageSkeleton, PaperNotice, PayoutStatusBadge } from "./states";
import { Badge, Button, buttonCls, Card, CardTitle, EmptyRow, Skeleton, Table, Td, useToast } from "./ui";

function Eligibility({ accountId }: { accountId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cfg = useConfig();
  const sign = useSignPayload();
  const q = useQuery({
    queryKey: ["eligibility", accountId],
    queryFn: () => api<PayoutEligibilityDTO>(`/payouts/eligibility?accountId=${encodeURIComponent(accountId)}`),
    refetchInterval: 30_000,
  });
  const [stage, setStage] = useState<"idle" | "typed" | "sign" | "submit">("idle");
  const [result, setResult] = useState<PayoutDTO | null>(null);

  const req = useMutation({
    mutationFn: async () => {
      setStage("typed");
      const td = await api<TypedDataPayload<"PayoutRequest">>(`/payouts/typed-data?accountId=${encodeURIComponent(accountId)}`);
      setStage("sign");
      const signature = await sign(td);
      setStage("submit");
      return api<PayoutDTO>("/payouts", {
        method: "POST",
        json: { accountId, amount: td.message.amount, nonce: td.message.nonce, deadline: td.message.deadline, signature },
      });
    },
    onSuccess: (p) => {
      setResult(p);
      toast.success("Payout requested", `${usdFmt(p.amount)} · ${p.status.toLowerCase()}`);
      void qc.invalidateQueries({ queryKey: ["payouts"] });
      void qc.invalidateQueries({ queryKey: ["eligibility", accountId] });
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error(isUserRejection(e) ? "Signature rejected" : "Payout failed", isUserRejection(e) ? "Nothing was submitted." : errMsg(e)),
    onSettled: () => setStage("idle"),
  });

  if (q.isLoading) return <Skeleton className="h-56" />;
  if (q.isError || !q.data) return <ApiDown compact error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  const paused = !!cfg.data?.pauses.payouts;

  return (
    <Card>
      <CardTitle right={e.eligible ? <Badge tone="lemon">Eligible</Badge> : <Badge tone="muted">Not yet</Badge>}>Payout</CardTitle>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">Gross profit</div>
          <div className="num mt-1 text-2xl text-paper">{usdFmt(e.profit)}</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">Your share ({pctFromBps(e.profitSplitBps, 0)})</div>
          <motion.div key={e.traderShare} initial={{ scale: 0.96, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }} className="num mt-1 text-2xl text-lemon">
            {usdFmt(e.traderShare)}
          </motion.div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">Minimum</div>
          <div className="num mt-1 text-2xl text-paper">{usdFmt(e.minUsd)}</div>
        </div>
      </div>
      {!e.eligible && e.reasons.length > 0 ? (
        <ul className="mt-5 space-y-2 rounded-xl border border-ink-line bg-ink p-4 text-sm">
          {e.reasons.map((r) => (
            <li key={r} className="flex items-start gap-2 text-muted">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" /> {r}
            </li>
          ))}
          {e.nextEligibleAt ? (
            <li className="flex items-start gap-2 text-paper">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-lemon" /> Next eligible: {dateFmt(e.nextEligibleAt)}
            </li>
          ) : null}
        </ul>
      ) : null}
      {paused ? <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">Payouts are temporarily paused.</div> : null}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted">The full eligible profit is withdrawn. You sign an EIP-712 message (no gas). USDC is sent to your wallet on Elysium.</p>
        <Button size="lg" icon={<HandCoins className="h-4 w-4" />} disabled={!e.eligible || paused} loading={req.isPending} onClick={() => req.mutate()} className="shrink-0">
          {stage === "sign" ? "Sign in wallet…" : stage === "submit" ? "Submitting…" : stage === "typed" ? "Preparing…" : `Request ${usdFmt(e.traderShare)}`}
        </Button>
      </div>
      {result ? (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-lemon/30 bg-lemon/10 p-3 text-sm">
          <CheckCircle2 className="h-4 w-4 text-lemon" />
          <span className="text-paper">Payout {usdFmt(result.amount)}</span>
          <PayoutStatusBadge status={result.status} />
          {result.status === "REVIEW" ? <span className="text-xs text-muted">Under manual review. Usually within 24h.</span> : null}
          {result.txHash ? (
            <a className="inline-flex items-center gap-1 text-xs text-lemon hover:underline" href={explorerTx(result.txHash)} target="_blank" rel="noreferrer">
              tx <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
        </motion.div>
      ) : null}
    </Card>
  );
}

function History() {
  const q = useQuery({ queryKey: ["payouts"], queryFn: () => apiList<PayoutDTO>("/payouts"), refetchInterval: 15_000 });
  return (
    <Card>
      <CardTitle>History</CardTitle>
      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Table head={["Date", "Account", "Gross profit", "Paid to you", "Status", "Tx"]} empty={(q.data ?? []).length === 0 ? <EmptyRow>No payouts yet.</EmptyRow> : null}>
          {(q.data ?? []).map((p) => (
            <tr key={p.id}>
              <Td className="text-muted">{dateFmt(p.createdAt)}</Td>
              <Td className="num text-xs text-muted">{p.accountId.slice(0, 8)}</Td>
              <Td className="num">{usdFmt(p.grossProfit)}</Td>
              <Td className="num text-lemon">{usdFmt(p.amount)}</Td>
              <Td>
                <PayoutStatusBadge status={p.status} />
                {p.failReason ? <div className="mt-1 max-w-[220px] whitespace-normal text-[11px] text-loss">{p.failReason}</div> : null}
              </Td>
              <Td>
                {p.simulated ? (
                  <Badge tone="paper">simulated</Badge>
                ) : p.txHash ? (
                  <a className="inline-flex items-center gap-1 text-xs text-lemon hover:underline" href={explorerTx(p.txHash)} target="_blank" rel="noreferrer">
                    {p.txHash.slice(0, 10)}… <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function Inner() {
  const cfg = useConfig();
  const accounts = useAccounts();
  const funded = (accounts.data ?? []).filter((a) => a.kind === "FUNDED" || a.status === "FUNDED");
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!id && funded[0]) setId(funded[0].id);
  }, [funded, id]);

  return (
    <>
      <PageHeader eyebrow="Payouts" title="Get paid" sub={cfg.data ? `Funded traders keep ${pctFromBps(cfg.data.profitSplitBps, 0)} of profits, paid in USDC on Elysium.` : undefined} />
      {cfg.data?.mode === "paper" ? <PaperNotice>Paper mode: payouts are simulated and tagged as such. No USDC moves.</PaperNotice> : null}
      <div className="space-y-5">
        {accounts.isLoading ? (
          <PageSkeleton />
        ) : accounts.isError ? (
          <ApiDown error={accounts.error} onRetry={() => accounts.refetch()} />
        ) : funded.length === 0 ? (
          <Card className="py-10 text-center">
            <div className="mx-auto mb-4 w-fit">
              <Logo variant="mark" size={48} glow />
            </div>
            <div className="font-display text-base font-medium text-paper">No funded account yet</div>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">Pass a challenge to unlock a funded account. Profits on funded accounts can be withdrawn here.</p>
            <Link href="/buy" className={buttonCls("primary", "md", "mt-5")}>
              Start a challenge
            </Link>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {funded.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setId(a.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${id === a.id ? "border-lemon/60 bg-lemon/10 text-paper" : "border-ink-line bg-ink-2 text-muted hover:text-paper"}`}
                >
                  <span className="num">{accountLabel(a.number)}</span> · {tierName(cfg.data?.tiers, a.tierId)} ·{" "}
                  <span className="num">{usdFmt(a.equity, { decimals: 0 })}</span>
                </button>
              ))}
            </div>
            {id ? <Eligibility key={id} accountId={id} /> : null}
          </>
        )}
        <History />
      </div>
    </>
  );
}

export function PayoutsView() {
  return (
    <AuthGate title="Connect wallet to see payouts">
      <Inner />
    </AuthGate>
  );
}
