"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ExternalLink, Loader2, PartyPopper, Send, ShieldCheck, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useWriteContract } from "wagmi";
import {
  discountedPrice,
  ERC20_ABI,
  explorerTx,
  mulBps,
  type ChallengeIntentDTO,
  type PayToken,
  type PublicConfigDTO,
  type TierConfig,
} from "@stewra/shared";
import { api } from "@/lib/api";
import { Logo } from "@/components/ui/Logo";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { usdFmt } from "@/lib/format";
import { useConfig, useEnsureChain, useMounted } from "./hooks";
import { apiList, cn, errMsg, isUserRejection, pctFromBps, tokenFmt } from "./lib";
import { ApiDown, PageHeader, PageSkeleton, PaperNotice, WalletButton } from "./states";
import { Badge, Button, buttonCls, Card, Modal, Tabs, useToast } from "./ui";

function RuleLine({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <span className="num text-paper">{value}</span>
    </li>
  );
}

function TierCard({ tier, cfg, payWith, onSelect, index, featured, picked }: { tier: TierConfig; cfg: PublicConfigDTO; payWith: PayToken; onSelect: () => void; index: number; featured: boolean; picked: boolean }) {
  const price = BigInt(tier.price);
  const size = BigInt(tier.accountSize);
  const finalPrice = payWith === "STEWRA" ? discountedPrice(price, cfg.stewraDiscountBps) : price;
  const r = cfg.rules;
  return (
    <motion.div id={`tier-${tier.id}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.06 }} className="h-full scroll-mt-24">
      <Card className={cn("relative flex h-full flex-col overflow-hidden transition-all hover:-translate-y-0.5", picked ? "border-lemon shadow-glow ring-1 ring-lemon/60" : featured ? "border-lemon/50 shadow-glow-sm" : "hover:border-lemon/30")}>
        {featured ? <div className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-lemon/20 blur-3xl" /> : null}
        <div className="relative flex items-center justify-between">
          <span className="font-display text-sm font-medium uppercase tracking-wider text-muted">{tier.name}</span>
          {picked ? <Badge tone="lemon" dot>Selected</Badge> : featured ? <Badge tone="lemon">Popular</Badge> : null}
        </div>
        <div className="relative mt-3 font-display text-4xl font-black tracking-tight text-paper">{usdFmt(size, { decimals: 0 })}</div>
        <div className="relative text-xs text-muted">simulated account</div>
        <div className="relative mt-5 flex items-baseline gap-2">
          <span className="num text-2xl text-lemon">{usdFmt(finalPrice)}</span>
          {payWith === "STEWRA" && finalPrice !== price ? <span className="num text-sm text-muted line-through">{usdFmt(price)}</span> : null}
          <span className="text-xs text-muted">one-time fee</span>
        </div>
        <ul className="relative mt-5 flex-1 divide-y divide-ink-line/60 border-t border-ink-line">
          <RuleLine label="Profit target" value={`${pctFromBps(r.profitTargetBps, 0)} · ${usdFmt(mulBps(size, r.profitTargetBps), { decimals: 0 })}`} />
          {r.phase2Enabled ? <RuleLine label="Phase 2 target" value={pctFromBps(r.phase2ProfitTargetBps, 0)} /> : null}
          <RuleLine label="Max daily loss" value={`${pctFromBps(r.maxDailyLossBps, 0)} · ${usdFmt(mulBps(size, r.maxDailyLossBps), { decimals: 0 })}`} />
          <RuleLine label={`Max drawdown (${r.drawdownMode})`} value={`${pctFromBps(r.maxDrawdownBps, 0)} · ${usdFmt(mulBps(size, r.maxDrawdownBps), { decimals: 0 })}`} />
          <RuleLine label="Min trading days" value={String(r.minTradingDays)} />
          <RuleLine label="Profit split" value={pctFromBps(cfg.profitSplitBps, 0)} />
        </ul>
        <Button size="lg" className="relative mt-5 w-full" onClick={onSelect} disabled={cfg.pauses.sales}>
          {cfg.pauses.sales ? "Sales paused" : cfg.mode === "paper" ? "Start free paper challenge" : `Buy with ${payWith === "STEWRA" ? "$STEWRA" : "USDC"}`}
        </Button>
      </Card>
    </motion.div>
  );
}

type Step = "idle" | "creating" | "wallet" | "sent" | "done" | "error";

function Stepper({ intent, step }: { intent: ChallengeIntentDTO | undefined; step: Step }) {
  const sent = !!intent?.txHash || step === "sent" || intent?.status === "CONFIRMING" || intent?.status === "ACTIVATED";
  const confirming = intent?.status === "CONFIRMING" || intent?.status === "ACTIVATED";
  const activated = intent?.status === "ACTIVATED";
  const steps = [
    { label: "Sent", done: sent, active: step === "wallet" && !sent, sub: step === "wallet" && !sent ? "Confirm in wallet" : sent ? "Transaction broadcast" : "" },
    {
      label: "Confirming",
      done: activated,
      active: sent && !activated,
      sub: intent ? `${Math.min(intent.confirmations, intent.requiredConfirmations)}/${intent.requiredConfirmations} confirmations` : "",
    },
    { label: "Activated", done: activated, active: false, sub: activated ? "Account ready" : "" },
  ];
  return (
    <ol className="space-y-0">
      {steps.map((s, i) => (
        <li key={s.label} className="relative flex gap-3 pb-5 last:pb-0">
          {i < steps.length - 1 ? <span className={cn("absolute left-[13px] top-7 h-[calc(100%-24px)] w-px", s.done ? "bg-lemon" : "bg-ink-line")} /> : null}
          <span
            className={cn(
              "relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-bold transition-colors",
              s.done ? "border-lemon bg-lemon text-ink" : s.active ? "border-lemon text-lemon" : "border-ink-line text-muted",
            )}
          >
            {s.done ? <Check className="h-4 w-4" /> : s.active ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : i + 1}
          </span>
          <div className="pt-0.5">
            <div className={cn("text-sm font-semibold", s.done || s.active ? "text-paper" : "text-muted")}>{s.label}</div>
            {s.sub ? <div className="num text-xs text-muted">{s.sub}</div> : null}
            {s.label === "Confirming" && confirming && intent ? (
              <div className="mt-1.5 h-1 w-40 overflow-hidden rounded-full bg-ink-4">
                <motion.div className="h-full bg-lemon" animate={{ width: `${(Math.min(intent.confirmations, intent.requiredConfirmations) / Math.max(1, intent.requiredConfirmations)) * 100}%` }} />
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Success({ accountId }: { accountId: string | null }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 20 }} className="py-4 text-center">
      <div className="relative mx-auto mb-4 h-16 w-16">
        {Array.from({ length: 10 }).map((_, i) => (
          <motion.span
            key={i}
            className="absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full bg-lemon"
            initial={{ x: 0, y: 0, opacity: 1 }}
            animate={{ x: Math.cos((i / 10) * Math.PI * 2) * 54, y: Math.sin((i / 10) * Math.PI * 2) * 54, opacity: 0 }}
            transition={{ duration: 0.9, ease: "easeOut", delay: 0.1 }}
          />
        ))}
        <motion.div initial={{ rotate: -12, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 14 }}>
          <Logo variant="mark" size={64} glow />
        </motion.div>
        <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full bg-lemon text-ink shadow-glow-sm">
          <PartyPopper className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="font-display text-xl font-bold text-paper">Challenge activated</div>
      <p className="mt-1 text-sm text-muted">Your account is live. Trade it 24/7.</p>
      <Link href={accountId ? `/trade?account=${accountId}` : "/trade"} className={buttonCls("primary", "lg", "mt-5 w-full")}>
        Start trading
      </Link>
      <Link href="/app" className="mt-3 inline-block text-xs text-muted hover:text-paper">
        Go to dashboard
      </Link>
    </motion.div>
  );
}

function Checkout({ tier, payWith, cfg, onClose }: { tier: TierConfig; payWith: PayToken; cfg: PublicConfigDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const ensureChain = useEnsureChain();
  const { writeContractAsync } = useWriteContract();
  const [intentId, setIntentId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const paper = cfg.mode === "paper";

  const intentQ = useQuery({
    queryKey: ["intent", intentId],
    queryFn: () => api<ChallengeIntentDTO>(`/challenges/intent/${intentId}`),
    enabled: !!intentId && step !== "idle" && step !== "creating" && !paper,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "ACTIVATED" || s === "FAILED" || s === "EXPIRED" ? false : 2000;
    },
  });
  const [paperIntent, setPaperIntent] = useState<ChallengeIntentDTO | null>(null);
  const intent = paper ? paperIntent ?? undefined : intentQ.data;
  const activated = intent?.status === "ACTIVATED";
  const failed = intent?.status === "FAILED" || intent?.status === "EXPIRED";

  useEffect(() => {
    if (activated && step !== "done") {
      setStep("done");
      void qc.invalidateQueries({ queryKey: ["accounts"] });
      void qc.invalidateQueries({ queryKey: ["intents"] });
    }
  }, [activated, step, qc]);

  const run = useMutation({
    mutationFn: async () => {
      setError(null);
      setStep("creating");
      const it = await api<ChallengeIntentDTO>("/challenges/intent", { method: "POST", json: { tierId: tier.id, payWith } });
      setIntentId(it.id);
      if (paper || it.mode === "paper") {
        const paid = await api<ChallengeIntentDTO>(`/challenges/intent/${it.id}/paper-pay`, { method: "POST" });
        setPaperIntent(paid);
        if (paid.status === "ACTIVATED") {
          setStep("done");
          void qc.invalidateQueries({ queryKey: ["accounts"] });
      void qc.invalidateQueries({ queryKey: ["intents"] });
        } else {
          setStep("sent");
        }
        return;
      }
      if (!it.tokenAddress) throw new Error("Payment token is not configured on the server. Try again later.");
      setStep("wallet");
      await ensureChain();
      const tx = await writeContractAsync({
        address: it.tokenAddress,
        abi: ERC20_ABI,
        functionName: "transfer",
        args: [it.to, BigInt(it.amountUnits)],
        chainId: env.chainId,
      });
      setHash(tx);
      setStep("sent");
      // hint; the server also watches the chain, so a failure here is non-fatal
      await api(`/challenges/intent/${it.id}/tx`, { method: "POST", json: { txHash: tx } }).catch(() => {});
      void qc.invalidateQueries({ queryKey: ["intent", it.id] });      void qc.invalidateQueries({ queryKey: ["intents"] });
    },
    onError: (e) => {
      const msg = isUserRejection(e) ? "Transaction rejected in your wallet. No funds were moved." : errMsg(e);
      setError(msg);
      setStep("error");
      if (!isUserRejection(e)) toast.error("Purchase failed", msg);
    },
  });

  const price = BigInt(tier.price);
  const finalPrice = payWith === "STEWRA" ? discountedPrice(price, cfg.stewraDiscountBps) : price;
  const txHash = hash ?? intent?.txHash ?? null;
  const busy = run.isPending || (step === "sent" && !activated && !failed);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between rounded-xl border border-ink-line bg-ink p-4">
        <div>
          <div className="text-xs text-muted">{tier.name} challenge</div>
          <div className="font-display text-xl font-bold text-paper">{usdFmt(tier.accountSize, { decimals: 0 })}</div>
        </div>
        <div className="text-right">
          <div className="text-xs text-muted">{paper ? "Paper mode" : `Pay with ${payWith === "STEWRA" ? "$STEWRA" : "USDC"}`}</div>
          <div className="num text-lg text-lemon">{paper ? "Free" : usdFmt(intent?.priceUsd ?? finalPrice)}</div>
          {!paper && intent ? <div className="num text-[11px] text-muted">{tokenFmt(intent.amountUnits, intent.tokenDecimals, 4)} {intent.payWith === "STEWRA" ? "STEWRA" : "USDC"}</div> : null}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {step === "done" ? (
          <Success key="ok" accountId={intent?.accountId ?? null} />
        ) : step === "idle" || (step === "error" && !txHash) ? (
          <motion.div key="start" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
            {error ? (
              <div className="flex items-start gap-2 rounded-xl border border-loss/40 bg-loss/10 p-3 text-sm text-paper">
                <X className="mt-0.5 h-4 w-4 shrink-0 text-loss" />
                {error}
              </div>
            ) : null}
            {!paper ? (
              <p className="flex items-start gap-2 text-xs text-muted">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-lemon" />
                You&apos;ll send an exact ERC-20 transfer to the STEWRA company wallet on Elysium. Your account activates after the required confirmations.
              </p>
            ) : null}
            <Button size="lg" className="w-full" loading={run.isPending} onClick={() => run.mutate()} icon={paper ? <Sparkles className="h-4 w-4" /> : <Send className="h-4 w-4" />}>
              {paper ? "Start free paper challenge" : error ? "Try again" : "Pay & activate"}
            </Button>
          </motion.div>
        ) : (
          <motion.div key="progress" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            {step === "creating" ? (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 className="h-4 w-4 animate-spin" /> Preparing your challenge…
              </div>
            ) : (
              <Stepper intent={intent} step={step} />
            )}
            {txHash ? (
              <a href={explorerTx(txHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-lemon hover:underline">
                View transaction <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {failed ? <div className="rounded-xl border border-loss/40 bg-loss/10 p-3 text-sm text-paper">Payment {intent?.status === "EXPIRED" ? "intent expired" : "failed"}. If funds left your wallet, contact support with the transaction hash.</div> : null}
            {error && txHash ? <div className="text-xs text-loss">{error}</div> : null}
            {intentQ.isError && !intent ? <div className="text-xs text-muted">Waiting for the API… we&apos;ll keep checking.</div> : null}
          </motion.div>
        )}
      </AnimatePresence>
      {!busy && step !== "done" ? (
        <button onClick={onClose} className="w-full text-center text-xs text-muted hover:text-paper">
          Cancel
        </button>
      ) : null}
    </div>
  );
}

/** Your open payment intents (GET /challenges/intents): survives a page reload mid-payment. */
function PendingIntents({ tiers, onResume }: { tiers: TierConfig[]; onResume: (t: TierConfig, payWith: PayToken) => void }) {
  const q = useQuery({
    queryKey: ["intents"],
    queryFn: () => apiList<ChallengeIntentDTO>("/challenges/intents"),
    refetchInterval: (query) => ((query.state.data ?? []).some((i) => i.status === "PENDING" || i.status === "CONFIRMING") ? 4000 : 30_000),
  });
  const open = (q.data ?? []).filter((i) => i.status === "PENDING" || i.status === "CONFIRMING");
  if (open.length === 0) return null;
  return (
    <Card className="mb-5 border-lemon/30">
      <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">Payments in progress</div>
      <ul className="divide-y divide-ink-line/60">
        {open.map((i) => {
          const tier = tiers.find((t) => t.id === i.tierId);
          const canResume = i.status === "PENDING" && !i.txHash && !!tier;
          return (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <span className="font-semibold text-paper">{tier?.name ?? i.tierId}</span>{" "}
                <span className="num text-muted">
                  {tokenFmt(i.amountUnits, i.tokenDecimals, 2)} {i.payWith === "STEWRA" ? "STEWRA" : "USDC"}
                </span>
              </div>
              <div className="flex items-center gap-3">
                {i.status === "CONFIRMING" ? (
                  <Badge tone="info">
                    <Loader2 className="h-3 w-3 animate-spin" /> {i.confirmations}/{i.requiredConfirmations} confirmations
                  </Badge>
                ) : i.txHash ? (
                  <Badge tone="info">
                    <Loader2 className="h-3 w-3 animate-spin" /> Detecting transfer
                  </Badge>
                ) : (
                  <Badge tone="amber">Awaiting payment</Badge>
                )}
                {i.txHash ? (
                  <a href={explorerTx(i.txHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-lemon hover:underline">
                    tx <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                {canResume ? (
                  <Button size="sm" onClick={() => onResume(tier!, i.payWith)}>
                    Continue
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function BuyView() {
  const params = useSearchParams();
  const pickedTier = params.get("tier");
  const mounted = useMounted();
  const cfg = useConfig();
  const { status } = useAuth();
  const [payWith, setPayWith] = useState<PayToken>("USDC");
  const [selected, setSelected] = useState<TierConfig | null>(null);
  const hasTiers = !!cfg.data;

  // Homepage picker links to /buy?tier=<id>: bring that tier into view once tiers render.
  useEffect(() => {
    if (!pickedTier || !hasTiers) return;
    const t = setTimeout(() => document.getElementById(`tier-${pickedTier}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 250);
    return () => clearTimeout(t);
  }, [pickedTier, hasTiers]);

  if (cfg.isLoading) return <PageSkeleton />;
  if (cfg.isError || !cfg.data) return <ApiDown error={cfg.error} onRetry={() => cfg.refetch()} />;
  const c = cfg.data;
  const tiers = c.tiers.filter((t) => t.enabled);
  const stewraEnabled = !!c.stewraTokenAddress && c.mode !== "paper" && c.stewraPayEnabled === true;
  const featuredIdx = tiers.length >= 3 ? 1 : -1;

  return (
    <>
      <PageHeader
        eyebrow="Buy challenge"
        title="Pick your account size"
        sub="One-time fee. Trade stocks, gold, indexes and crypto 24/7 on live Hyperliquid prices. Pass and get paid in USDC."
        right={
          stewraEnabled ? (
            <Tabs
              layoutId="paywith"
              value={payWith}
              onChange={setPayWith}
              tabs={[
                { id: "USDC", label: "Pay in USDC" },
                { id: "STEWRA", label: `$STEWRA −${pctFromBps(c.stewraDiscountBps, 0)}` },
              ]}
            />
          ) : null
        }
      />
      {c.mode === "paper" ? <PaperNotice>Paper mode is on: challenges are free and payouts are simulated. Prices are still live.</PaperNotice> : null}
      {c.pauses.sales ? <div className="mb-5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">New challenge sales are temporarily paused.</div> : null}
      {mounted && status === "authenticated" && c.mode !== "paper" ? (
        <PendingIntents
          tiers={c.tiers}
          onResume={(t, pw) => {
            setPayWith(pw);
            setSelected(t);
          }}
        />
      ) : null}
      {tiers.length === 0 ? (
        <Card className="py-10 text-center text-sm text-muted">No challenge tiers are available right now.</Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tiers.map((t, i) => (
            <TierCard key={t.id} tier={t} cfg={c} payWith={payWith} index={i} featured={i === featuredIdx} picked={t.id === pickedTier} onSelect={() => setSelected(t)} />
          ))}
        </div>
      )}
      <Modal open={!!selected} onClose={() => setSelected(null)} title="Checkout">
        {selected ? (
          mounted && status === "authenticated" ? (
            <Checkout key={selected.id + payWith} tier={selected} payWith={payWith} cfg={c} onClose={() => setSelected(null)} />
          ) : (
            <div className="space-y-4 text-center">
              <p className="text-sm text-muted">Connect your wallet and sign in to start a challenge.</p>
              <WalletButton />
            </div>
          )
        ) : null}
      </Modal>
    </>
  );
}
