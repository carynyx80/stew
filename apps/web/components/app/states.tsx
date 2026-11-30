"use client";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { motion } from "framer-motion";
import { AlertTriangle, CloudOff, Lock, RefreshCw, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import type { AccountStatus } from "@stewra/shared";
import { useAuth } from "@/lib/auth";
import { Logo } from "@/components/ui/Logo";
import { shortAddr } from "@/lib/format";
import { useConfig, useMounted } from "./hooks";
import { cn, errMsg, isUnreachable } from "./lib";
import { Badge, Button, Card, Skeleton } from "./ui";

export function PageHeader({ title, sub, right, eyebrow }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-lemon">{eyebrow}</div> : null}
        <h1 className="font-display text-2xl font-bold tracking-tight text-paper sm:text-3xl">{title}</h1>
        {sub ? <p className="mt-1.5 max-w-2xl text-sm text-muted">{sub}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}

export function ApiDown({ onRetry, compact, error }: { onRetry?: () => void; compact?: boolean; error?: unknown }) {
  const unreachable = error === undefined || isUnreachable(error);
  return (
    <Card className={cn("flex flex-col items-center text-center", compact ? "py-6" : "py-12")}>
      <div className="mb-3 grid h-11 w-11 place-items-center rounded-xl border border-ink-line bg-ink-3">
        {unreachable ? <CloudOff className="h-5 w-5 text-muted" /> : <AlertTriangle className="h-5 w-5 text-amber-300" />}
      </div>
      <div className="font-display text-sm font-medium text-paper">{unreachable ? "Can't reach the STEWRA API" : "Something went wrong"}</div>
      <p className="mt-1 max-w-sm text-xs text-muted">
        {unreachable ? "The trading backend is offline or restarting. Nothing is lost. Try again in a moment." : errMsg(error)}
      </p>
      {onRetry ? (
        <Button variant="secondary" size="sm" className="mt-4" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </Card>
  );
}

export function WalletButton({ collapsed = false, className }: { collapsed?: boolean; className?: string }) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, authenticationStatus, openAccountModal, openChainModal, openConnectModal }) => {
        const ready = mounted && authenticationStatus !== "loading";
        const connected = ready && account && chain && (!authenticationStatus || authenticationStatus === "authenticated");
        if (!ready) return <Skeleton className={cn("h-10 w-full rounded-xl", className)} />;
        if (!connected) {
          return (
            <Button onClick={openConnectModal} className={cn("w-full", className)} icon={<Wallet className="h-4 w-4" />} aria-label="Connect wallet">
              {collapsed ? null : account ? "Sign in" : "Connect wallet"}
            </Button>
          );
        }
        if (chain.unsupported) {
          return (
            <Button variant="danger" onClick={openChainModal} className={cn("w-full", className)} icon={<AlertTriangle className="h-4 w-4" />}>
              {collapsed ? null : "Wrong network"}
            </Button>
          );
        }
        return (
          <button
            onClick={openAccountModal}
            className={cn(
              "flex h-10 w-full items-center gap-2.5 rounded-xl border border-ink-line bg-ink px-2.5 text-left text-sm text-paper transition-colors hover:border-lemon/50",
              collapsed && "justify-center px-0",
              className,
            )}
            aria-label={`Wallet ${account.displayName}`}
          >
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gradient-to-br from-lemon to-lemon-dark text-[10px] font-bold text-ink">
              {account.address.slice(2, 4).toUpperCase()}
            </span>
            {collapsed ? null : <span className="num truncate">{account.ensName ?? shortAddr(account.address)}</span>}
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}

export function ConnectCard({ title = "Connect wallet to continue", sub }: { title?: string; sub?: string }) {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
        <Card className="relative overflow-hidden p-7 text-center">
          <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-48 -translate-x-1/2 rounded-full bg-lemon/20 blur-3xl" />
          <div className="relative mx-auto mb-4 w-fit">
            <Logo variant="mark" size={56} glow />
            <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full border border-ink-line bg-ink-2 text-lemon">
              <Lock className="h-3 w-3" />
            </span>
          </div>
          <h2 className="relative font-display text-lg font-medium text-paper">{title}</h2>
          <p className="relative mt-2 text-sm text-muted">
            {sub ?? "Connect your wallet and sign the message to prove ownership. No gas, no transaction."}
          </p>
          <div className="relative mt-6">
            <WalletButton />
          </div>
        </Card>
      </motion.div>
    </div>
  );
}

/** Renders children only for a signed-in user. Distinguishes "API down" from "signed out". */
export function AuthGate({ children, title, sub }: { children: ReactNode; title?: string; sub?: string }) {
  const mounted = useMounted();
  const { status } = useAuth();
  const cfg = useConfig();
  if (!mounted || status === "loading") return <PageSkeleton />;
  if (status !== "authenticated") {
    if (cfg.isError && isUnreachable(cfg.error)) return <ApiDown onRetry={() => cfg.refetch()} />;
    return <ConnectCard title={title} sub={sub} />;
  }
  return <>{children}</>;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
        <Skeleton className="hidden h-48 xl:block" />
      </div>
    </div>
  );
}

const STATUS_META: Record<AccountStatus, { label: string; tone: "lemon" | "loss" | "muted" | "amber" | "paper" | "info" }> = {
  PENDING: { label: "Pending", tone: "muted" },
  ACTIVE: { label: "Active", tone: "info" },
  PASSED: { label: "Passed", tone: "lemon" },
  FUNDED: { label: "Funded", tone: "lemon" },
  FAILED: { label: "Failed", tone: "loss" },
  CLOSED: { label: "Closed", tone: "muted" },
};
export function StatusBadge({ status }: { status: AccountStatus }) {
  const m = STATUS_META[status] ?? { label: status, tone: "muted" as const };
  return (
    <Badge tone={m.tone} dot>
      {m.label}
    </Badge>
  );
}

export function PayoutStatusBadge({ status }: { status: string }) {
  const tone =
    status === "CONFIRMED" ? "lemon" : status === "FAILED" || status === "REJECTED" ? "loss" : status === "REVIEW" ? "amber" : status === "BROADCAST" || status === "APPROVED" ? "info" : "muted";
  return <Badge tone={tone}>{status.toLowerCase()}</Badge>;
}

export function PaperNotice({ children }: { children: ReactNode }) {
  return (
    <div className="mb-5 flex items-start gap-3 rounded-xl border border-lemon/30 bg-lemon/[0.06] px-4 py-3 text-sm text-paper/90">
      <span className="mt-0.5 rounded-full bg-lemon px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">Paper</span>
      <span>{children}</span>
    </div>
  );
}
