"use client";
import { AnimatePresence, motion } from "framer-motion";
import { PauseCircle } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CATEGORY_LABELS, MARKETS, type MarketCategory, type MarketTickDTO } from "@stewra/shared";
import { accountLabel, pxFmt, usdFmt } from "@/lib/format";
import { tierName } from "../AccountCard";
import { useAccountDetail, useAccounts, useConfig, useMarkets, useNow } from "../hooks";
import { changeBps, cn, isTickStale, signedPct } from "../lib";
import { ApiDown, AuthGate, PageSkeleton } from "../states";
import { Badge, buttonCls, Card, Tabs } from "../ui";
import { AccountTables } from "./AccountTables";
import { OrderPanel } from "./OrderPanel";
import { PriceChart } from "./PriceChart";
import { RulesPanel } from "./RulesPanel";

const CATS = Object.keys(CATEGORY_LABELS) as MarketCategory[];
const SHORT_CAT: Record<MarketCategory, string> = { stocks: "Stocks", commodities: "Gold & Comm.", indexes: "Indexes", crypto: "Crypto" };

function MarketRow({ m, tick, active, onClick }: { m: (typeof MARKETS)[number]; tick?: MarketTickDTO; active: boolean; onClick: () => void }) {
  const ch = changeBps(tick);
  const stale = isTickStale(tick);
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors",
        active ? "bg-lemon/10" : "hover:bg-ink-3",
      )}
    >
      {active ? <motion.span layoutId="market-active" className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-lemon" /> : null}
      <div className="min-w-0">
        <div className={cn("text-sm font-bold", active ? "text-lemon" : "text-paper")}>{m.symbol}</div>
        <div className="truncate text-[11px] text-muted">{m.name}</div>
      </div>
      <div className="text-right">
        <div className="num text-sm text-paper">{tick?.mid ? pxFmt(tick.mid, 2) : "—"}</div>
        {stale && tick ? (
          <div className="text-[10px] font-semibold uppercase text-amber-300">Paused</div>
        ) : (
          <div className={cn("num text-[11px]", ch === null ? "text-muted" : ch < 0 ? "text-loss" : "text-lemon")}>{ch === null ? "—" : signedPct(ch)}</div>
        )}
      </div>
    </button>
  );
}

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const cfg = useConfig();
  const accounts = useAccounts();
  const { prices, error: mktError } = useMarkets();
  useNow(2000); // re-evaluate feed staleness

  const tradable = useMemo(() => (accounts.data ?? []).filter((a) => a.status === "ACTIVE" || a.status === "FUNDED"), [accounts.data]);
  const paramId = params.get("account");
  const [accountId, setAccountId] = useState<string | null>(paramId);
  useEffect(() => {
    if (accountId && tradable.some((a) => a.id === accountId)) return;
    if (accounts.data) setAccountId(tradable[0]?.id ?? (paramId && accounts.data.some((a) => a.id === paramId) ? paramId : null));
  }, [tradable, accountId, accounts.data, paramId]);

  const detail = useAccountDetail(accountId);
  const account = detail.data;

  const [cat, setCat] = useState<MarketCategory>("commodities");
  const [symbol, setSymbol] = useState<string>(() => {
    const s = params.get("symbol");
    return s && MARKETS.some((m) => m.symbol === s) ? s : "GOLD";
  });
  useEffect(() => {
    const m = MARKETS.find((x) => x.symbol === symbol);
    if (m) setCat(m.category);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tick = prices[symbol];
  const market = MARKETS.find((m) => m.symbol === symbol);
  const stale = isTickStale(tick);
  const ch = changeBps(tick);

  const selectAccount = (id: string) => {
    setAccountId(id);
    const sp = new URLSearchParams(params.toString());
    sp.set("account", id);
    router.replace(`/trade?${sp.toString()}`, { scroll: false });
  };

  if (accounts.isLoading) return <PageSkeleton />;
  if (accounts.isError) return <ApiDown error={accounts.error} onRetry={() => accounts.refetch()} />;

  return (
    <div className="space-y-4">
      {/* top bar: account selector + market header */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-xl font-bold text-paper">Trade</h1>
          {tradable.length > 0 ? (
            <label className="relative">
              <span className="sr-only">Account</span>
              <select
                value={accountId ?? ""}
                onChange={(e) => selectAccount(e.target.value)}
                className="num h-9 appearance-none rounded-xl border border-ink-line bg-ink-2 pl-3 pr-8 text-sm text-paper outline-none focus:border-lemon/60"
              >
                {tradable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a.number)} · {tierName(cfg.data?.tiers, a.tierId)} · {a.kind === "FUNDED" ? "Funded" : `Phase ${a.phase}`} · {usdFmt(a.equity, { decimals: 0 })}
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">▾</span>
            </label>
          ) : (
            <Link href="/buy" className={buttonCls("primary", "sm")}>
              Get an account to trade
            </Link>
          )}
          {account ? (
            <div className="num flex gap-4 text-xs text-muted">
              <span>
                Equity <span className="text-paper">{usdFmt(account.equity)}</span>
              </span>
              <span>
                uPnL{" "}
                <span className={cn(BigInt(account.unrealizedPnl) < 0n ? "text-loss" : BigInt(account.unrealizedPnl) > 0n ? "text-lemon" : "text-paper")}>
                  {usdFmt(account.unrealizedPnl, { sign: true })}
                </span>
              </span>
              <span className="hidden sm:inline">
                Margin <span className="text-paper">{usdFmt(account.marginUsed)}</span>
              </span>
            </div>
          ) : null}
        </div>
        {cfg.data?.pauses.trading ? (
          <Badge tone="amber">
            <PauseCircle className="h-3 w-3" /> Trading paused by admin
          </Badge>
        ) : null}
      </div>

      {mktError && Object.keys(prices).length === 0 ? <ApiDown compact error={mktError} /> : null}

      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)_340px]">
        {/* markets */}
        <Card className="p-2 xl:row-span-2 xl:self-start xl:sticky xl:top-6 xl:max-h-[calc(100vh-48px)] xl:overflow-y-auto">
          <Tabs size="sm" layoutId="mkt-cat" className="mb-2" tabs={CATS.map((c) => ({ id: c, label: SHORT_CAT[c] }))} value={cat} onChange={setCat} />
          <div className="flex gap-1 overflow-x-auto xl:flex-col xl:overflow-visible [scrollbar-width:none]">
            {MARKETS.filter((m) => m.category === cat).map((m) => (
              <div key={m.symbol} className="min-w-[150px] xl:min-w-0">
                <MarketRow m={m} tick={prices[m.symbol]} active={m.symbol === symbol} onClick={() => setSymbol(m.symbol)} />
              </div>
            ))}
          </div>
        </Card>

        {/* chart + tables */}
        <div className="min-w-0 space-y-4">
          <Card className="overflow-hidden p-0">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink-line px-4 py-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-lg font-bold text-paper">{symbol}</span>
                  <span className="text-sm text-muted">{market?.name}</span>
                  <AnimatePresence>
                    {stale ? (
                      <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                        <Badge tone="amber" dot>
                          Feed paused
                        </Badge>
                      </motion.span>
                    ) : null}
                  </AnimatePresence>
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <motion.span key={tick?.mid ?? "none"} initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} className="num text-2xl text-paper">
                    {tick?.mid ? pxFmt(tick.mid) : "—"}
                  </motion.span>
                  <span className={cn("num text-sm", ch === null ? "text-muted" : ch < 0 ? "text-loss" : "text-lemon")}>{ch === null ? "" : `${signedPct(ch)} 24h`}</span>
                </div>
              </div>
              <div className="num flex gap-5 text-xs text-muted">
                <div>
                  <div>24h ref</div>
                  <div className="text-paper">{tick?.prevDayPx ? pxFmt(tick.prevDayPx) : "—"}</div>
                </div>
                <div>
                  <div>Funding/h</div>
                  <div className="text-paper">{tick?.funding ? `${(Number(tick.funding) * 100).toFixed(4)}%` : "—"}</div>
                </div>
                <div>
                  <div>Max lev.</div>
                  <div className="text-paper">{tick?.maxLeverage ?? market?.maxLeverage}x</div>
                </div>
              </div>
            </div>
            <div className="h-[340px] sm:h-[440px]">
              <PriceChart symbol={symbol} tick={tick} />
            </div>
          </Card>        </div>

        {/* order + rules */}
        <div className="space-y-4 xl:row-span-2">
          <OrderPanel account={account} symbol={symbol} tick={tick} config={cfg.data} />
          <RulesPanel account={account} rules={cfg.data?.rules} />
        </div>
        <div className="min-w-0 xl:col-start-2">
          <AccountTables account={account} prices={prices} />
        </div>
      </div>
      {detail.isError && !account ? <ApiDown compact error={detail.error} onRetry={() => detail.refetch()} /> : null}
    </div>
  );
}

export function TradeView() {
  return (
    <AuthGate title="Connect wallet to trade">
      <Inner />
    </AuthGate>
  );
}
