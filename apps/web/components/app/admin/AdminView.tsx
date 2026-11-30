"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, Flame, Plus, RefreshCw, Search, ShieldX, Trash2, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { FeeSplitConfig, PausesDTO, PayoutDTO, PublicConfigDTO, RulesConfig, TierConfig } from "@stewra/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { accountLabel, shortAddr, usdFmt } from "@/lib/format";
import { useConfig, useMounted } from "../hooks";
import { apiList, dateFmt, errMsg, pctFromBps, unitsToUsdInput, usdInputToUnits } from "../lib";
import { ApiDown, ConnectCard, PageHeader, PageSkeleton, PayoutStatusBadge } from "../states";
import { Badge, Button, Card, CardTitle, EmptyRow, Field, Input, Modal, Skeleton, Table, Tabs, Td, Toggle, useToast } from "../ui";

type Tab = "overview" | "tiers" | "rules" | "fees" | "pauses" | "payouts" | "users";

/* ───────── generic JSON rendering for loosely-typed admin endpoints ───────── */

const USD_KEY_RE = /(usd|revenue|reserve|owed|reward|amount|balance|spent|profit|paid|fee|total|accrued|buyback|liabilit|surplus|deficit)/i;

function Value({ k, v }: { k: string; v: unknown }): ReactNode {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  if (typeof v === "boolean") return <Badge tone={v ? "lemon" : "muted"}>{String(v)}</Badge>;
  if (typeof v === "string" && /^-?\d+$/.test(v) && USD_KEY_RE.test(k)) return <span className="num">{usdFmt(v)}</span>;
  if (typeof v === "string" || typeof v === "number") return <span className="num break-all">{String(v)}</span>;
  if (Array.isArray(v)) {
    if (v.length === 0) return <span className="text-muted">[]</span>;
    return <pre className="num max-h-48 overflow-auto rounded-lg bg-ink p-2 text-[11px] text-muted">{JSON.stringify(v, null, 2)}</pre>;
  }
  return <KV obj={v as Record<string, unknown>} nested />;
}

function KV({ obj, nested }: { obj: Record<string, unknown>; nested?: boolean }) {
  return (
    <dl className={nested ? "space-y-1 border-l border-ink-line pl-3" : "space-y-2"}>
      {Object.entries(obj).map(([k, v]) => (
        <div key={k} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-right text-paper">
            <Value k={k} v={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Keys rendered in dedicated cards; anything else the API adds falls into "Other". */
const SECTIONS: [string, string][] = [
  ["revenue", "Revenue"],
  ["holderRewards", "Holder rewards"],
  ["buybacks", "Buybacks"],
  ["ledgerBalances", "Ledger balances"],
  ["accountsByStatus", "Accounts by status"],
  ["users", "Users"],
  ["pauses", "Effective pauses"],
  ["manualPauses", "Manual pauses"],
  ["autoPause", "Auto-pause"],
  ["lastReconciliation", "Last reconciliation"],
];
const HEADLINE = ["reserve", "owed", "walletBalance", "reserveOk"];

function asUsd(v: unknown): bigint | null {
  return typeof v === "string" && /^-?\d+$/.test(v) ? BigInt(v) : typeof v === "number" && Number.isInteger(v) ? BigInt(v) : null;
}

function Overview() {
  const qc = useQueryClient();
  const toast = useToast();
  const [recResult, setRecResult] = useState<Record<string, unknown> | null>(null);
  const q = useQuery({ queryKey: ["admin-overview"], queryFn: () => api<Record<string, unknown>>("/admin/overview"), refetchInterval: 30_000 });
  const rec = useMutation({
    mutationFn: () => api<Record<string, unknown>>("/admin/reconcile", { method: "POST" }),
    onSuccess: (r) => {
      setRecResult(r);
      if (r?.ok) toast.success("Reconciliation OK");
      else toast.error("Reconciliation found issues", Array.isArray(r?.issues) ? (r.issues as unknown[]).slice(0, 2).map(String).join(" · ") : undefined);
      void qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (e) => toast.error("Reconciliation failed", errMsg(e)),
  });
  const buyback = useMutation({
    mutationFn: () => api<{ buyback: unknown }>("/admin/buyback/run", { method: "POST" }),
    onSuccess: (r) => {
      toast.success("Buyback run", r?.buyback ? undefined : "Nothing to buy back right now.");
      void qc.invalidateQueries({ queryKey: ["admin-overview"] });
      void qc.invalidateQueries({ queryKey: ["buybacks"] });
    },
    onError: (e) => toast.error("Buyback failed", errMsg(e)),
  });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ApiDown error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const known = new Set([...SECTIONS.map(([k]) => k), ...HEADLINE]);
  const rest = Object.fromEntries(Object.entries(d).filter(([k]) => !known.has(k)));
  const reserve = asUsd(d.reserve);
  const owed = asUsd(d.owed);
  const wallet = asUsd(d.walletBalance);
  const ok = typeof d.reserveOk === "boolean" ? d.reserveOk : reserve !== null && owed !== null ? reserve >= owed : null;
  return (
    <div className="space-y-4">
      <Card>
        <CardTitle right={ok === null ? null : <Badge tone={ok ? "lemon" : "loss"}>{ok ? "Reserve OK" : "Reserve short"}</Badge>}>Reserve vs owed payouts</CardTitle>
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Reserve</div>
            <div className="num text-2xl text-paper">{reserve !== null ? usdFmt(reserve) : "—"}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Owed</div>
            <div className="num text-2xl text-paper">{owed !== null ? usdFmt(owed) : "—"}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Company wallet</div>
            <div className="num text-2xl text-paper">{wallet !== null ? usdFmt(wallet) : "—"}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Coverage</div>
            <div className={`num text-2xl ${ok === false ? "text-loss" : "text-lemon"}`}>
              {reserve !== null && owed !== null ? (owed > 0n ? `${(Number((reserve * 10000n) / owed) / 100).toFixed(1)}%` : "∞") : "—"}
            </div>
          </div>
        </div>
      </Card>
      <Card>
        <CardTitle
          right={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={<Flame className="h-3.5 w-3.5" />} loading={buyback.isPending} onClick={() => buyback.mutate()}>
                Run buyback
              </Button>
              <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={rec.isPending} onClick={() => rec.mutate()}>
                Run reconciliation
              </Button>
            </div>
          }
        >
          Reconciliation
        </CardTitle>
        {recResult ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone={recResult.ok ? "lemon" : "loss"}>{recResult.ok ? "ok" : "issues"}</Badge>
              <Badge tone={recResult.internalOk ? "lemon" : "loss"}>ledger {recResult.internalOk ? "balanced" : "unbalanced"}</Badge>
              {typeof recResult.at === "string" ? <span className="text-xs text-muted">{dateFmt(recResult.at)}</span> : null}
            </div>
            <KV obj={recResult} />
          </div>
        ) : d.lastReconciliation ? (
          <Value k="lastReconciliation" v={d.lastReconciliation} />
        ) : (
          <p className="text-sm text-muted">No reconciliation has been run yet.</p>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {SECTIONS.filter(([k]) => k in d && k !== "lastReconciliation").map(([k, label]) => (
          <Card key={k} className={k === "autoPause" && d[k] ? "border-amber-400/40" : undefined}>
            <CardTitle>{label}</CardTitle>
            <Value k={k} v={d[k]} />
          </Card>
        ))}
        {Object.keys(rest).length ? (
          <Card className="lg:col-span-2">
            <CardTitle>Other</CardTitle>
            <KV obj={rest} />
          </Card>
        ) : null}
      </div>
    </div>
  );
}

/* ───────── editors ───────── */

function useSave<T>(path: string, label: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: T) => api(path, { method: "PUT", json: body }),
    onSuccess: () => {
      toast.success(`${label} saved`);
      void qc.invalidateQueries({ queryKey: ["config"] });
    },
    onError: (e) => toast.error(`Couldn't save ${label.toLowerCase()}`, errMsg(e)),
  });
}

interface TierDraft {
  id: string;
  name: string;
  size: string;
  price: string;
  enabled: boolean;
}

function TiersEditor({ tiers }: { tiers: TierConfig[] }) {
  const [rows, setRows] = useState<TierDraft[]>([]);
  useEffect(() => setRows(tiers.map((t) => ({ id: t.id, name: t.name, size: unitsToUsdInput(t.accountSize), price: unitsToUsdInput(t.price), enabled: t.enabled }))), [tiers]);
  const save = useSave<{ tiers: TierConfig[] }>("/admin/tiers", "Tiers");
  const parsed = rows.map((r) => ({ id: r.id.trim(), name: r.name.trim(), accountSize: usdInputToUnits(r.size), price: usdInputToUnits(r.price), enabled: r.enabled }));
  const ids = parsed.map((p) => p.id);
  const valid = parsed.every((p) => p.id && p.name && p.accountSize && p.price) && new Set(ids).size === ids.length;
  const set = (i: number, patch: Partial<TierDraft>) => setRows((s) => s.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Card>
      <CardTitle
        right={
          <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRows((s) => [...s, { id: "", name: "", size: "", price: "", enabled: false }])}>
            Add tier
          </Button>
        }
      >
        Tiers
      </CardTitle>
      <div className="space-y-3">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-xl border border-ink-line bg-ink p-3 sm:grid-cols-[1fr_1.4fr_1.2fr_1fr_auto_auto]">
            <Field label="ID">
              <Input value={r.id} onChange={(e) => set(i, { id: e.target.value })} invalid={!r.id.trim()} />
            </Field>
            <Field label="Name">
              <Input value={r.name} onChange={(e) => set(i, { name: e.target.value })} invalid={!r.name.trim()} />
            </Field>
            <Field label="Account size">
              <Input value={r.size} onChange={(e) => set(i, { size: e.target.value })} suffix="USD" invalid={!usdInputToUnits(r.size)} inputMode="decimal" />
            </Field>
            <Field label="Price">
              <Input value={r.price} onChange={(e) => set(i, { price: e.target.value })} suffix="USD" invalid={!usdInputToUnits(r.price)} inputMode="decimal" />
            </Field>
            <div className="pb-2">
              <Toggle checked={r.enabled} onChange={(v) => set(i, { enabled: v })} label="On" />
            </div>
            <Button variant="ghost" size="sm" aria-label="Remove tier" onClick={() => setRows((s) => s.filter((_, j) => j !== i))} className="mb-1">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-end">
        <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate({ tiers: parsed as TierConfig[] })}>
          Save tiers
        </Button>
      </div>
    </Card>
  );
}

type NumKey = { [K in keyof RulesConfig]: RulesConfig[K] extends number ? K : never }[keyof RulesConfig];
type BoolKey = { [K in keyof RulesConfig]: RulesConfig[K] extends boolean ? K : never }[keyof RulesConfig];

const RULE_NUMS: { k: NumKey; label: string; bps?: boolean; unit?: string }[] = [
  { k: "profitTargetBps", label: "Profit target", bps: true },
  { k: "phase2ProfitTargetBps", label: "Phase 2 profit target", bps: true },
  { k: "maxDailyLossBps", label: "Max daily loss", bps: true },
  { k: "maxDrawdownBps", label: "Max drawdown", bps: true },
  { k: "minTradingDays", label: "Min trading days", unit: "days" },
  { k: "consistencyMaxDayBps", label: "Consistency max day share", bps: true },
  { k: "minHoldSeconds", label: "Min hold time", unit: "sec" },
  { k: "maxScalpTradesPerDay", label: "Max scalp trades / day", unit: "trades" },
  { k: "spreadBps", label: "Simulated spread", bps: true },
  { k: "slippageBpsPer10k", label: "Slippage per $10k", bps: true },
  { k: "maintenanceMarginBps", label: "Maintenance margin", bps: true },
];
const RULE_BOOLS: { k: BoolKey; label: string }[] = [
  { k: "phase2Enabled", label: "Phase 2 enabled" },
  { k: "consistencyEnabled", label: "Consistency rule" },
  { k: "oneActivePerTierPerWallet", label: "One active per tier per wallet" },
  { k: "hedgeDetectionEnabled", label: "Hedge detection" },
];

function RulesEditor({ rules }: { rules: RulesConfig }) {
  const [draft, setDraft] = useState<RulesConfig>(rules);
  const [text, setText] = useState<Record<string, string>>({});
  useEffect(() => {
    setDraft(rules);
    setText(Object.fromEntries(RULE_NUMS.map((n) => [n.k, String(rules[n.k])])));
  }, [rules]);
  const save = useSave<RulesConfig>("/admin/rules", "Rules");
  const invalid = RULE_NUMS.some((n) => !/^\d+$/.test(text[n.k] ?? ""));
  return (
    <Card>
      <CardTitle>Rules</CardTitle>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {RULE_NUMS.map((n) => (
          <Field key={n.k} label={n.label} hint={n.bps && /^\d+$/.test(text[n.k] ?? "") ? pctFromBps(Number(text[n.k]), 2) : undefined}>
            <Input
              inputMode="numeric"
              value={text[n.k] ?? ""}
              invalid={!/^\d+$/.test(text[n.k] ?? "")}
              suffix={n.bps ? "bps" : n.unit}
              onChange={(e) => {
                const v = e.target.value;
                setText((s) => ({ ...s, [n.k]: v }));
                if (/^\d+$/.test(v)) setDraft((d) => ({ ...d, [n.k]: Number(v) }));
              }}
            />
          </Field>
        ))}
        <Field label="Drawdown mode">
          <Tabs
            size="sm"
            layoutId="dd-mode"
            value={draft.drawdownMode}
            onChange={(v) => setDraft((d) => ({ ...d, drawdownMode: v }))}
            tabs={[
              { id: "static", label: "Static" },
              { id: "trailing", label: "Trailing" },
            ]}
          />
        </Field>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {RULE_BOOLS.map((b) => (
          <Toggle key={b.k} checked={draft[b.k]} onChange={(v) => setDraft((d) => ({ ...d, [b.k]: v }))} label={b.label} />
        ))}
      </div>
      <div className="mt-5 flex justify-end">
        <Button disabled={invalid} loading={save.isPending} onClick={() => save.mutate(draft)}>
          Save rules
        </Button>
      </div>
    </Card>
  );
}

type FeeForm = { holderShareBps: string; buybackBps: string; reserveBps: string; profitSplitBps: string; stewraDiscountBps: string };
type FeeBody = Partial<FeeSplitConfig & { profitSplitBps: number; stewraDiscountBps: number }>;

function FeesEditor({ cfg }: { cfg: PublicConfigDTO }) {
  const fees = cfg.fees;
  const [t, setT] = useState<FeeForm>({ holderShareBps: "", buybackBps: "", reserveBps: "", profitSplitBps: "", stewraDiscountBps: "" });
  useEffect(
    () =>
      setT({
        holderShareBps: String(fees.holderShareBps),
        buybackBps: String(fees.buybackBps),
        reserveBps: String(fees.reserveBps),
        profitSplitBps: String(cfg.profitSplitBps),
        stewraDiscountBps: String(cfg.stewraDiscountBps),
      }),
    [fees, cfg.profitSplitBps, cfg.stewraDiscountBps],
  );
  const save = useSave<FeeBody>("/admin/fees", "Fees");
  const isInt = (v: string) => /^\d+$/.test(v);
  const ok = Object.values(t).every(isInt);
  const sum = ok ? Number(t.holderShareBps) + Number(t.buybackBps) + Number(t.reserveBps) : 0;
  const valid = ok && sum <= 10_000 && Number(t.profitSplitBps) <= 10_000 && Number(t.stewraDiscountBps) <= 10_000;
  const split: [keyof FeeForm, string][] = [
    ["holderShareBps", "Holders"],
    ["buybackBps", "Buyback & burn"],
    ["reserveBps", "Payout reserve"],
  ];
  const other: [keyof FeeForm, string][] = [
    ["profitSplitBps", "Trader profit split"],
    ["stewraDiscountBps", "$STEWRA payment discount"],
  ];
  const input = (k: keyof FeeForm, label: string) => (
    <Field key={k} label={label} hint={isInt(t[k]) ? pctFromBps(Number(t[k]), 1) : undefined}>
      <Input inputMode="numeric" value={t[k]} suffix="bps" invalid={!isInt(t[k]) || Number(t[k]) > 10_000} onChange={(e) => setT((s) => ({ ...s, [k]: e.target.value }))} />
    </Field>
  );
  return (
    <Card>
      <CardTitle>Challenge fee split</CardTitle>
      <div className="grid gap-3 sm:grid-cols-3">{split.map(([k, l]) => input(k, l))}</div>
      <p className={`mt-3 text-sm ${ok && sum <= 10_000 ? "text-muted" : "text-loss"}`}>
        Operations receives the remainder: {ok ? pctFromBps(10_000 - sum, 1) : "—"}
        {ok && sum > 10_000 ? " (split exceeds 100%)" : ""}
      </p>
      <div className="mt-5 border-t border-ink-line pt-5">
        <div className="grid gap-3 sm:grid-cols-2">{other.map(([k, l]) => input(k, l))}</div>
      </div>
      <div className="mt-4 flex justify-end">
        <Button
          disabled={!valid}
          loading={save.isPending}
          onClick={() =>
            save.mutate({
              holderShareBps: Number(t.holderShareBps),
              buybackBps: Number(t.buybackBps),
              reserveBps: Number(t.reserveBps),
              profitSplitBps: Number(t.profitSplitBps),
              stewraDiscountBps: Number(t.stewraDiscountBps),
            })
          }
        >
          Save fees
        </Button>
      </div>
    </Card>
  );
}

function PausesEditor({ pauses }: { pauses: PausesDTO }) {
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: (patch: Partial<PausesDTO>) => api("/admin/pauses", { method: "PUT", json: patch }),
    onSuccess: (_d, patch) => {
      const [k, v] = Object.entries(patch)[0] ?? [];
      toast.success(`${k} ${v ? "paused" : "resumed"}`);
      void qc.invalidateQueries({ queryKey: ["config"] });
    },
    onError: (e) => toast.error("Couldn't update pause", errMsg(e)),
  });
  const items: [keyof PausesDTO, string, string][] = [
    ["sales", "Challenge sales", "Blocks new challenge purchases."],
    ["trading", "Trading", "Blocks new orders on all accounts."],
    ["payouts", "Payouts", "Blocks new payout requests and sending."],
    ["claims", "Holder claims", "Blocks reward claims."],
  ];
  return (
    <div className="space-y-3">
    <p className="text-xs text-muted">Resuming payouts or claims also clears an automatic safety pause (shown on the Overview tab).</p>
    <div className="grid gap-4 sm:grid-cols-2">
      {items.map(([k, label, desc]) => (
        <Card key={k} className={pauses[k] ? "border-amber-400/40" : undefined}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-paper">{label}</div>
              <div className="mt-0.5 text-xs text-muted">{desc}</div>
            </div>
            <Badge tone={pauses[k] ? "amber" : "lemon"}>{pauses[k] ? "Paused" : "Live"}</Badge>
          </div>
          <div className="mt-4">
            <Toggle checked={pauses[k]} disabled={m.isPending} onChange={(v) => m.mutate({ [k]: v })} label="Paused" />
          </div>
        </Card>
      ))}
    </div>
    </div>
  );
}

type AdminPayout = PayoutDTO & { wallet?: string; accountNumber?: number; reviewNote?: string | null };

function PayoutQueue() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-payouts"], queryFn: () => apiList<AdminPayout>("/admin/payouts?status=REVIEW"), refetchInterval: 20_000 });
  const [rejecting, setRejecting] = useState<AdminPayout | null>(null);
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: ({ id, approve, reason }: { id: string; approve: boolean; reason?: string }) =>
      api(`/admin/payouts/${id}/decision`, { method: "POST", json: { approve, ...(reason ? { reason } : {}) } }),
    onSuccess: (_d, v) => {
      toast.success(v.approve ? "Payout approved" : "Payout rejected");
      setRejecting(null);
      setReason("");
      void qc.invalidateQueries({ queryKey: ["admin-payouts"] });
    },
    onError: (e) => toast.error("Decision failed", errMsg(e)),
  });
  return (
    <Card>
      <CardTitle>Payout review queue</CardTitle>
      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Table head={["Requested", "Account", "Wallet", "Gross", "Trader share", "Status", ""]} empty={(q.data ?? []).length === 0 ? <EmptyRow>Nothing to review.</EmptyRow> : null}>
          {(q.data ?? []).map((p) => (
            <tr key={p.id}>
              <Td className="text-muted">{dateFmt(p.createdAt)}</Td>
              <Td className="num text-xs">{typeof p.accountNumber === "number" ? accountLabel(p.accountNumber) : p.accountId.slice(0, 8)}</Td>
              <Td className="num text-xs text-muted">{p.wallet ? shortAddr(p.wallet) : "—"}</Td>
              <Td className="num">{usdFmt(p.grossProfit)}</Td>
              <Td className="num text-lemon">{usdFmt(p.amount)}</Td>
              <Td>
                <PayoutStatusBadge status={p.status} />
                {p.reviewNote ? <div className="mt-1 max-w-[240px] whitespace-normal text-[11px] text-amber-200">{p.reviewNote}</div> : null}
              </Td>
              <Td className="text-right">
                <div className="flex justify-end gap-2">
                  <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} loading={decide.isPending && decide.variables?.id === p.id && decide.variables.approve} onClick={() => decide.mutate({ id: p.id, approve: true })}>
                    Approve
                  </Button>
                  <Button size="sm" variant="danger" icon={<X className="h-3.5 w-3.5" />} onClick={() => setRejecting(p)}>
                    Reject
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title="Reject payout">
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Reject {rejecting ? usdFmt(rejecting.amount) : ""} for account <span className="num">{rejecting?.accountId}</span>? The trader will see the reason.
          </p>
          <Field label="Reason">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. consistency rule violation" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={decide.isPending} onClick={() => rejecting && decide.mutate({ id: rejecting.id, approve: false, reason: reason.trim() || undefined })}>
              Reject payout
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [qText, setQText] = useState("");
  const q = useQuery({
    queryKey: ["admin-users", qText],
    queryFn: () => api<unknown>(`/admin/users?limit=100${qText ? `&q=${encodeURIComponent(qText)}` : ""}`),
  });
  const [address, setAddress] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<{ address: string; banned: boolean } | null>(null);
  const ban = useMutation({
    mutationFn: (b: { address: string; banned: boolean; reason?: string }) => api("/admin/ban", { method: "POST", json: b }),
    onSuccess: (_d, v) => {
      toast.success(v.banned ? "Wallet banned" : "Wallet unbanned", shortAddr(v.address));
      setConfirm(null);
      void qc.invalidateQueries({ queryKey: ["admin-users"] });
    },
    onError: (e) => toast.error("Ban update failed", errMsg(e)),
  });
  const raw = q.data;
  const list: Record<string, unknown>[] = Array.isArray(raw)
    ? (raw as Record<string, unknown>[])
    : raw && typeof raw === "object" && Array.isArray((raw as { users?: unknown }).users)
      ? ((raw as { users: Record<string, unknown>[] }).users)
      : [];
  const cols = list[0] ? Object.keys(list[0]).filter((k) => typeof list[0][k] !== "object" || list[0][k] === null).slice(0, 7) : [];
  const validAddr = /^0x[a-fA-F0-9]{40}$/.test(address.trim());
  return (
    <div className="space-y-4">
      <Card>
        <CardTitle>Ban / unban wallet</CardTitle>
        <div className="grid gap-3 sm:grid-cols-[1.5fr_1fr_auto_auto] sm:items-end">
          <Field label="Address">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" invalid={address !== "" && !validAddr} />
          </Field>
          <Field label="Reason (optional)">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </Field>
          <Button variant="danger" icon={<Ban className="h-4 w-4" />} disabled={!validAddr} onClick={() => setConfirm({ address: address.trim(), banned: true })}>
            Ban
          </Button>
          <Button variant="secondary" disabled={!validAddr} onClick={() => setConfirm({ address: address.trim(), banned: false })}>
            Unban
          </Button>
        </div>
      </Card>
      <Card>
        <CardTitle
          right={
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQText(search.trim());
              }}
            >
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search address or handle" className="h-8 w-56" />
              <Button size="sm" variant="secondary" type="submit" icon={<Search className="h-3.5 w-3.5" />}>
                Search
              </Button>
            </form>
          }
        >
          Users
        </CardTitle>
        {q.isLoading ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          raw && typeof raw === "object" && !Array.isArray(raw) ? <KV obj={raw as Record<string, unknown>} /> : <EmptyRow>No users.</EmptyRow>
        ) : (
          <Table head={[...cols, ""]}>
            {list.map((u, i) => {
              const addr = typeof u.address === "string" ? u.address : null;
              const banned = u.banned === true;
              return (
                <tr key={addr ?? i}>
                  {cols.map((c) => (
                    <Td key={c} className="max-w-[220px] truncate text-xs">
                      {c === "address" && addr ? <span className="num">{shortAddr(addr)}</span> : <Value k={c} v={u[c]} />}
                    </Td>
                  ))}
                  <Td className="text-right">
                    {addr ? (
                      <Button size="sm" variant={banned ? "secondary" : "danger"} icon={banned ? undefined : <ShieldX className="h-3.5 w-3.5" />} onClick={() => setConfirm({ address: addr, banned: !banned })}>
                        {banned ? "Unban" : "Ban"}
                      </Button>
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.banned ? "Ban wallet" : "Unban wallet"}>
        <p className="text-sm text-muted">
          {confirm?.banned ? "Ban" : "Unban"} <span className="num text-paper">{confirm?.address}</span>?{" "}
          {confirm?.banned ? "The wallet loses access; active accounts may be failed with code ADMIN_BAN." : ""}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant={confirm?.banned ? "danger" : "primary"}
            loading={ban.isPending}
            onClick={() => confirm && ban.mutate({ ...confirm, ...(reason.trim() ? { reason: reason.trim() } : {}) })}
          >
            Confirm
          </Button>
        </div>
      </Modal>
    </div>
  );
}

export function AdminView() {
  const mounted = useMounted();
  const { status, me } = useAuth();
  const cfg = useConfig();
  const [tab, setTab] = useState<Tab>("overview");
  if (!mounted || status === "loading") return <PageSkeleton />;
  if (status !== "authenticated") return <ConnectCard title="Admin sign-in" />;
  if (!me?.isAdmin) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Card className="max-w-sm text-center">
          <ShieldX className="mx-auto mb-3 h-8 w-8 text-loss" />
          <div className="font-display text-lg font-medium text-paper">403 · Admins only</div>
          <p className="mt-1 text-sm text-muted">This wallet doesn&apos;t have admin access.</p>
        </Card>
      </div>
    );
  }
  const needsCfg = tab === "tiers" || tab === "rules" || tab === "fees" || tab === "pauses";
  return (
    <>
      <PageHeader eyebrow="Admin" title="Control room" sub={cfg.data ? `Mode: ${cfg.data.mode}` : undefined} />
      <Tabs
        layoutId="admin-tabs"
        className="mb-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "tiers", label: "Tiers" },
          { id: "rules", label: "Rules" },
          { id: "fees", label: "Fees" },
          { id: "pauses", label: "Pauses" },
          { id: "payouts", label: "Payout review" },
          { id: "users", label: "Users / ban" },
        ]}
      />
      {needsCfg && !cfg.data ? (
        cfg.isLoading ? <PageSkeleton /> : <ApiDown error={cfg.error} onRetry={() => cfg.refetch()} />
      ) : tab === "overview" ? (
        <Overview />
      ) : tab === "tiers" ? (
        <TiersEditor tiers={cfg.data!.tiers} />
      ) : tab === "rules" ? (
        <RulesEditor rules={cfg.data!.rules} />
      ) : tab === "fees" ? (
        <FeesEditor cfg={cfg.data!} />
      ) : tab === "pauses" ? (
        <PausesEditor pauses={cfg.data!.pauses} />
      ) : tab === "payouts" ? (
        <PayoutQueue />
      ) : (
        <Users />
      )}
    </>
  );
}
