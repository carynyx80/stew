"use client";
import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { shortAddr, usdFmt } from "@/lib/format";
import { AccountCard } from "./AccountCard";
import { useAccounts, useConfig } from "./hooks";
import { cn } from "./lib";
import { ApiDown, AuthGate, PageHeader, PageSkeleton } from "./states";
import { buttonCls, Card, Stat } from "./ui";

function Inner() {
  const { me } = useAuth();
  const cfg = useConfig();
  const q = useAccounts();

  const accounts = q.data ?? [];
  const live = accounts.filter((a) => a.status === "ACTIVE" || a.status === "FUNDED" || a.status === "PASSED" || a.status === "PENDING");
  const past = accounts.filter((a) => a.status === "FAILED" || a.status === "CLOSED");
  const totalEquity = live.reduce((s, a) => s + BigInt(a.equity), 0n);
  const totalPnl = live.reduce((s, a) => s + (BigInt(a.equity) - BigInt(a.startingBalance)), 0n);
  const funded = accounts.filter((a) => a.status === "FUNDED").length;

  return (
    <>
      <PageHeader
        eyebrow="Dashboard"
        title="Your accounts"
        sub={me ? <span className="num">{shortAddr(me.address)}</span> : undefined}
        right={
          <Link href="/buy" className={buttonCls()}>
            <Plus className="h-4 w-4" /> New challenge
          </Link>
        }
      />
      {q.isLoading ? (
        <PageSkeleton />
      ) : q.isError ? (
        <ApiDown error={q.error} onRetry={() => q.refetch()} />
      ) : accounts.length === 0 ? (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="relative overflow-hidden py-14 text-center">
            <div className="pointer-events-none absolute inset-x-0 -top-32 mx-auto h-64 w-64 rounded-full bg-lemon/15 blur-3xl" />
            <div className="relative mx-auto mb-4 w-fit">
              <Logo variant="mark" size={56} glow />
            </div>
            <h2 className="relative font-display text-xl font-bold text-paper">No challenges yet</h2>
            <p className="relative mx-auto mt-2 max-w-md text-sm text-muted">
              Pick an account size, trade stocks, gold and indexes 24/7 on live prices, and get paid in USDC when you pass.
            </p>
            <Link href="/buy" className={buttonCls("primary", "lg", "relative mt-6")}>
              {cfg.data?.mode === "paper" ? "Start a free paper challenge" : "Buy a challenge"}
            </Link>
          </Card>
        </motion.div>
      ) : (
        <div className="space-y-8">
          <Card className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Open accounts" value={live.length} />
            <Stat label="Funded" value={funded} />
            <Stat label="Total equity" value={usdFmt(totalEquity)} />
            <Stat label="Total PnL" value={<span className={cn(totalPnl < 0n ? "text-loss" : totalPnl > 0n ? "text-lemon" : "")}>{usdFmt(totalPnl, { sign: true })}</span>} />
          </Card>
          {live.length > 0 ? (
            <section>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">Active</h2>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {live.map((a, i) => (
                  <AccountCard key={a.id} a={a} tiers={cfg.data?.tiers} index={i} />
                ))}
              </div>
            </section>
          ) : null}
          {past.length > 0 ? (
            <section>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">Past</h2>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {past.map((a, i) => (
                  <AccountCard key={a.id} a={a} tiers={cfg.data?.tiers} index={i} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </>
  );
}

export function DashboardView() {
  return (
    <AuthGate>
      <Inner />
    </AuthGate>
  );
}
