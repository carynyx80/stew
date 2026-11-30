"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Droplets, ExternalLink, Flame, Gem, HandCoins } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { explorerTx, formatFixed, type BuybackDTO, type RewardClaimDTO, type RewardsMeDTO, type TypedDataPayload } from "@stewra/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { usdFmt } from "@/lib/format";
import { useConfig, useMounted } from "./hooks";
import { apiList, dateFmt, errMsg, isUserRejection, pctFromBps, tokenFmt } from "./lib";
import { useSignPayload } from "./sign";
import { ApiDown, ConnectCard, PageHeader, PageSkeleton, PaperNotice, PayoutStatusBadge } from "./states";
import { Badge, Button, buttonCls, Card, CardTitle, EmptyRow, Skeleton, Table, Td, useToast } from "./ui";

/** usd6 accrued at `now`: accrued + rate * (now - asOf) / 1e6, with rate = usd6/s × 1e6. */
function accruedAt(r: RewardsMeDTO, now: number): bigint {
  const elapsed = BigInt(Math.max(0, Math.floor(now - r.asOf)));
  return BigInt(r.accrued) + (BigInt(r.ratePerSecondScaled) * elapsed) / 1_000_000_000n; // ms → s (1e3) and rate scale (1e6)
}

/** "$0.000123" style formatting for a usd6×1e6 per-second rate */
function ratePerSec(scaled: string): string {
  const v = BigInt(scaled);
  if (v === 0n) return "$0.00";
  const s = formatFixed(v, 12);
  const [i, f = ""] = s.split(".");
  const firstSig = f.search(/[1-9]/);
  const keep = Math.max(2, firstSig < 0 ? 2 : firstSig + 3);
  return `$${i}.${f.slice(0, Math.min(12, keep)).padEnd(2, "0")}`;
}

/** Ticks the accrued counter every animation frame without re-rendering React. */
function LiveAccrued({ r }: { r: RewardsMeDTO }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (ref.current) ref.current.textContent = usdFmt(accruedAt(r, Date.now()), { decimals: 6 });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [r]);
  return (
    <span ref={ref} className="num">
      {usdFmt(r.accrued, { decimals: 6 })}
    </span>
  );
}

function Buybacks() {
  const q = useQuery({ queryKey: ["buybacks"], queryFn: () => apiList<BuybackDTO>("/buybacks"), refetchInterval: 60_000 });
  return (
    <Card>
      <CardTitle right={<Flame className="h-4 w-4 text-lemon" />}>Buybacks &amp; burns</CardTitle>
      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Table head={["Date", "USDC spent", "$STEWRA burned", "Status", "Swap", "Burn"]} empty={(q.data ?? []).length === 0 ? <EmptyRow>No buybacks yet.</EmptyRow> : null}>
          {(q.data ?? []).map((b) => (
            <tr key={b.id}>
              <Td className="text-muted">{dateFmt(b.createdAt)}</Td>
              <Td className="num">{usdFmt(b.usdcSpent)}</Td>
              <Td className="num text-lemon">{tokenFmt(b.stewraBurned, 18, 2)}</Td>
              <Td>
                <Badge tone={b.status === "CONFIRMED" ? "lemon" : b.status === "FAILED" ? "loss" : "muted"}>{b.status.toLowerCase()}</Badge>
              </Td>
              <Td>{b.simulated ? <Badge tone="paper">simulated</Badge> : <TxLink hash={b.swapTxHash} />}</Td>
              <Td>{b.simulated ? null : <TxLink hash={b.burnTxHash} />}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function TxLink({ hash }: { hash: string | null }) {
  if (!hash) return <span className="text-muted">—</span>;
  return (
    <a className="inline-flex items-center gap-1 text-xs text-lemon hover:underline" href={explorerTx(hash)} target="_blank" rel="noreferrer">
      {hash.slice(0, 10)}… <ExternalLink className="h-3 w-3" />
    </a>
  );
}

function Mine() {
  const qc = useQueryClient();
  const toast = useToast();
  const cfg = useConfig();
  const sign = useSignPayload();
  const me = useQuery({ queryKey: ["rewards-me"], queryFn: () => api<RewardsMeDTO>("/rewards/me"), refetchInterval: 30_000 });
  const claims = useQuery({ queryKey: ["reward-claims"], queryFn: () => apiList<RewardClaimDTO>("/rewards/claims"), refetchInterval: 30_000 });

  const claim = useMutation({
    mutationFn: async () => {
      const r = me.data!;
      const amount = accruedAt(r, Date.now()).toString();
      const td = await api<TypedDataPayload<"RewardClaim">>(`/rewards/typed-data?amount=${amount}`);
      const signature = await sign(td);
      return api<RewardClaimDTO>("/rewards/claim", {
        method: "POST",
        json: { amount: td.message.amount, nonce: td.message.nonce, deadline: td.message.deadline, signature },
      });
    },
    onSuccess: (c) => {
      toast.success("Claim submitted", `${usdFmt(c.amount)} · ${c.status.toLowerCase()}`);
      void qc.invalidateQueries({ queryKey: ["rewards-me"] });
      void qc.invalidateQueries({ queryKey: ["reward-claims"] });
    },
    onError: (e) => toast.error(isUserRejection(e) ? "Signature rejected" : "Claim failed", isUserRejection(e) ? "Nothing was submitted." : errMsg(e)),
  });

  const faucet = useMutation({
    mutationFn: () => api("/rewards/paper-faucet", { method: "POST" }),
    onSuccess: () => {
      toast.success("Demo $STEWRA added", "Rewards start accruing right away.");
      void qc.invalidateQueries({ queryKey: ["rewards-me"] });
    },
    onError: (e) => toast.error("Faucet failed", errMsg(e)),
  });

  if (me.isLoading) return <PageSkeleton />;
  if (me.isError || !me.data) return <ApiDown error={me.error} onRetry={() => me.refetch()} />;
  const r = me.data;
  const paper = cfg.data?.mode === "paper";
  const minClaim = BigInt(cfg.data?.minClaimUsd ?? "0");
  const claimable = BigInt(r.accrued) >= minClaim && BigInt(r.accrued) > 0n;
  const paused = !!cfg.data?.pauses.claims;
  const hasBalance = BigInt(r.balance) > 0n;

  return (
    <div className="space-y-5">
      {paper ? <PaperNotice>Paper mode: rewards and claims are simulated. Use the faucet to get a demo $STEWRA balance.</PaperNotice> : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="relative overflow-hidden lg:col-span-2">
          <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-lemon/10 blur-3xl" />
          <div className="relative flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <span className="relative flex h-2 w-2">
              {BigInt(r.ratePerSecondScaled) > 0n ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lemon opacity-70" /> : null}
              <span className="relative inline-flex h-2 w-2 rounded-full bg-lemon" />
            </span>
            Claimable now
          </div>
          <div className="relative mt-2 font-display text-4xl font-bold tracking-tight text-paper sm:text-5xl">
            <LiveAccrued r={r} />
          </div>
          <div className="relative mt-2 text-sm text-muted">
            earning <span className="num text-lemon">{ratePerSec(r.ratePerSecondScaled)}</span> / sec
          </div>
          <div className="relative mt-6 flex flex-wrap items-center gap-3">
            <Button size="lg" icon={<HandCoins className="h-4 w-4" />} disabled={!claimable || paused} loading={claim.isPending} onClick={() => claim.mutate()}>
              Claim USDC
            </Button>
            {paper ? (
              <Button variant="secondary" size="lg" icon={<Droplets className="h-4 w-4" />} loading={faucet.isPending} onClick={() => faucet.mutate()}>
                Get demo $STEWRA
              </Button>
            ) : null}
            <span className="text-xs text-muted">
              {paused ? "Claims are temporarily paused." : !claimable ? `Minimum claim ${usdFmt(minClaim)}.` : "Gasless: sign an EIP-712 message."}
            </span>
          </div>
        </Card>
        <Card className="space-y-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Your $STEWRA</div>
            <div className="num mt-1 text-2xl text-paper">{tokenFmt(r.balance, r.tokenDecimals, 2)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Share of pool</div>
            <div className="num mt-1 text-2xl text-paper">{pctFromBps(r.shareBps, 2)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Lifetime claimed</div>
            <div className="num mt-1 text-2xl text-lemon">{usdFmt(r.claimed)}</div>
          </div>
          {r.lastSnapshotAt ? <div className="text-[11px] text-muted-dark">Balance snapshot {dateFmt(r.lastSnapshotAt)}</div> : null}
          {!hasBalance && !paper ? (
            <Link href="/token" className={buttonCls("outline", "sm", "w-full")}>
              <Gem className="h-3.5 w-3.5" /> About $STEWRA
            </Link>
          ) : null}
        </Card>
      </div>

      <Card>
        <CardTitle>Your claims</CardTitle>
        {claims.isLoading ? (
          <Skeleton className="h-20" />
        ) : claims.isError ? (
          <ApiDown compact error={claims.error} onRetry={() => claims.refetch()} />
        ) : (
          <Table head={["Date", "Amount", "Status", "Tx"]} empty={(claims.data ?? []).length === 0 ? <EmptyRow>No claims yet.</EmptyRow> : null}>
            {(claims.data ?? []).map((c) => (
              <tr key={c.id}>
                <Td className="text-muted">{dateFmt(c.createdAt)}</Td>
                <Td className="num text-lemon">{usdFmt(c.amount)}</Td>
                <Td>
                  <PayoutStatusBadge status={c.status} />
                </Td>
                <Td>{c.simulated ? <Badge tone="paper">simulated</Badge> : <TxLink hash={c.txHash} />}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

export function RewardsView() {
  const mounted = useMounted();
  const { status } = useAuth();
  const cfg = useConfig();
  return (
    <>
      <PageHeader
        eyebrow="Holder rewards"
        title="Earn from every challenge"
        sub={
          cfg.data
            ? `${pctFromBps(cfg.data.fees.holderShareBps, 0)} of every challenge fee streams to $STEWRA holders, live, per second. ${pctFromBps(cfg.data.fees.buybackBps, 0)} buys back and burns $STEWRA.`
            : "A share of every challenge fee streams to $STEWRA holders, live, per second."
        }
      />
      <div className="space-y-5">
        {!mounted || status === "loading" ? (
          <PageSkeleton />
        ) : status === "authenticated" ? (
          <Mine />
        ) : cfg.isError ? (
          <ApiDown error={cfg.error} onRetry={() => cfg.refetch()} />
        ) : (
          <ConnectCard title="Connect wallet to see your rewards" />
        )}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }}>
          <Buybacks />
        </motion.div>
      </div>
    </>
  );
}
