"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, PauseCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  fmtSz,
  MARKET_BY_SYMBOL,
  notional,
  px,
  sz,
  type AccountDetailDTO,
  type MarketTickDTO,
  type OrderDTO,
  type OrderType,
  type PublicConfigDTO,
} from "@stewra/shared";
import { api } from "@/lib/api";
import { pxFmt, usdFmt } from "@/lib/format";
import { cn, errMsg, isDecimal, isTickStale } from "../lib";
import { Button, Card, Field, Input, Tabs, Toggle, useToast } from "../ui";

const TYPES: { id: OrderType; label: string }[] = [
  { id: "market", label: "Market" },
  { id: "limit", label: "Limit" },
  { id: "stop", label: "Stop" },
  { id: "take_profit", label: "Take profit" },
];

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function OrderPanel({
  account,
  symbol,
  tick,
  config,
}: {
  account: AccountDetailDTO | undefined;
  symbol: string;
  tick: MarketTickDTO | undefined;
  config: PublicConfigDTO | undefined;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const def = MARKET_BY_SYMBOL[symbol];
  const maxLev = tick?.maxLeverage ?? def?.maxLeverage ?? 10;
  const minSize = tick?.minSize ?? def?.minSize ?? "0";
  const sizeStep = tick?.sizeStep ?? def?.sizeStep ?? "0.0001";

  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<OrderType>("market");
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [trigger, setTrigger] = useState("");
  const [leverage, setLeverage] = useState(Math.min(5, maxLev));
  const [reduceOnly, setReduceOnly] = useState(false);
  const [tpslOpen, setTpslOpen] = useState(false);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");

  useEffect(() => {
    setLeverage((l) => Math.min(Math.max(1, l), maxLev));
  }, [maxLev]);
  useEffect(() => {
    setPrice("");
    setTrigger("");
    setSize("");
    setTp("");
    setSl("");
  }, [symbol]);

  const stale = isTickStale(tick);
  const tradingPaused = !!config?.pauses.trading;
  const tradable = account && (account.status === "ACTIVE" || account.status === "FUNDED");

  // reference price for preview (px8 bigint)
  const refPx = useMemo<bigint | null>(() => {
    if (type === "market") return tick?.mid ? BigInt(tick.mid) : null;
    if (type === "limit") return isDecimal(price) ? safe(() => px(price)) : null;
    return isDecimal(trigger) ? safe(() => px(trigger)) : null;
  }, [type, tick?.mid, price, trigger]);

  const size8 = isDecimal(size) ? safe(() => sz(size)) : null;
  const notionalUsd = refPx !== null && size8 !== null ? notional(refPx, size8) : null;
  const marginUsd = notionalUsd !== null ? notionalUsd / BigInt(Math.max(1, leverage)) : null;
  const available = account ? BigInt(account.equity) - BigInt(account.marginUsed) : null;
  const belowMin = size8 !== null && size8 > 0n && safe(() => size8 < sz(minSize)) === true;
  const overMargin = !reduceOnly && marginUsd !== null && available !== null && marginUsd > available;

  const setPctSize = (pct: number) => {
    if (!refPx || refPx <= 0n || available === null || available <= 0n) return;
    const step = safe(() => sz(sizeStep)) ?? 1n;
    // size8 = notional6 * 1e10 / px8 ; notional = available * leverage * pct
    const n = (available * BigInt(leverage) * BigInt(pct)) / 100n;
    let s = (n * 10n ** 10n) / refPx;
    if (step > 0n) s -= s % step;
    if (s > 0n) setSize(fmtSz(s));
  };

  const invalid =
    !size8 ||
    size8 <= 0n ||
    belowMin ||
    (type === "limit" && !isDecimal(price)) ||
    ((type === "stop" || type === "take_profit") && !isDecimal(trigger)) ||
    (tp !== "" && !isDecimal(tp)) ||
    (sl !== "" && !isDecimal(sl));

  const blockedByFeed = stale && !reduceOnly;
  const disabled = !tradable || tradingPaused || blockedByFeed || invalid || overMargin;

  const m = useMutation({
    mutationFn: () =>
      api<OrderDTO>(`/accounts/${account!.id}/orders`, {
        method: "POST",
        json: {
          symbol,
          side,
          type,
          size: size.trim(),
          ...(type === "limit" ? { price: price.trim() } : {}),
          ...(type === "stop" || type === "take_profit" ? { triggerPx: trigger.trim() } : {}),
          reduceOnly,
          leverage,
          ...(tp.trim() ? { tp: tp.trim() } : {}),
          ...(sl.trim() ? { sl: sl.trim() } : {}),
        },
      }),
    onSuccess: (o) => {
      if (o.status === "REJECTED") {
        toast.error("Order rejected", o.rejectReason ?? undefined);
      } else if (o.status === "FILLED") {
        toast.success(`${o.side === "buy" ? "Bought" : "Sold"} ${fmtSz(BigInt(o.size))} ${o.symbol}`, o.filledPx ? `Filled at ${pxFmt(o.filledPx)}` : undefined);
        setSize("");
      } else {
        toast.success("Order placed", `${o.type.replace("_", " ")} ${o.side} ${fmtSz(BigInt(o.size))} ${o.symbol}`);
        setSize("");
      }
      void qc.invalidateQueries({ queryKey: ["account", account?.id] });
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error("Order failed", errMsg(e)),
  });

  const isBuy = side === "buy";
  let label = `${isBuy ? "Buy / Long" : "Sell / Short"} ${symbol}`;
  if (!account) label = "Select an account";
  else if (!tradable) label = "Account not tradable";
  else if (tradingPaused) label = "Trading paused";
  else if (blockedByFeed) label = "Feed paused – close only";
  else if (overMargin) label = "Insufficient margin";

  return (
    <Card className="p-4">
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-ink-line bg-ink p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            className={cn(
              "relative h-9 rounded-lg text-sm font-bold transition-colors",
              side === s ? (s === "buy" ? "text-ink" : "text-paper") : "text-muted hover:text-paper",
            )}
            aria-pressed={side === s}
          >
            {side === s ? (
              <motion.span layoutId="side-pill" className={cn("absolute inset-0 rounded-lg", s === "buy" ? "bg-lemon" : "bg-loss")} transition={{ type: "spring", stiffness: 500, damping: 38 }} />
            ) : null}
            <span className="relative z-10">{s === "buy" ? "Buy / Long" : "Sell / Short"}</span>
          </button>
        ))}
      </div>

      <Tabs size="sm" tabs={TYPES} value={type} onChange={setType} className="mb-4" layoutId="order-type" />

      <div className="space-y-3">
        <AnimatePresence initial={false} mode="popLayout">
          {type === "limit" ? (
            <motion.div key="limit" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              <Field label="Limit price" hint={tick?.mid ? <button type="button" className="hover:text-lemon" onClick={() => setPrice(pxFmt(tick.mid, 8).replace(/,/g, ""))}>Mid {pxFmt(tick.mid)}</button> : null}>
                <Input inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} invalid={price !== "" && !isDecimal(price)} suffix="USD" />
              </Field>
            </motion.div>
          ) : null}
          {type === "stop" || type === "take_profit" ? (
            <motion.div key="trigger" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              <Field label="Trigger price" hint={tick?.mid ? `Mid ${pxFmt(tick.mid)}` : null}>
                <Input inputMode="decimal" placeholder="0.00" value={trigger} onChange={(e) => setTrigger(e.target.value)} invalid={trigger !== "" && !isDecimal(trigger)} suffix="USD" />
              </Field>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <Field label="Size" hint={`min ${minSize}`}>
          <Input inputMode="decimal" placeholder="0.0" value={size} onChange={(e) => setSize(e.target.value)} invalid={(size !== "" && !isDecimal(size)) || belowMin} suffix={symbol} />
        </Field>
        <div className="grid grid-cols-4 gap-1.5">
          {[10, 25, 50, 100].map((p) => (
            <button key={p} type="button" onClick={() => setPctSize(p)} className="rounded-lg border border-ink-line py-1 text-[11px] font-semibold text-muted transition-colors hover:border-lemon/50 hover:text-lemon">
              {p}%
            </button>
          ))}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="text-muted">Leverage</span>
            <span className="num rounded-md bg-ink-3 px-1.5 py-0.5 text-lemon">{leverage}x</span>
          </div>
          <input
            type="range"
            min={1}
            max={maxLev}
            step={1}
            value={leverage}
            onChange={(e) => setLeverage(Number(e.target.value))}
            className="w-full accent-[#D4FF3A]"
            aria-label="Leverage"
          />
          <div className="num mt-0.5 flex justify-between text-[10px] text-muted-dark">
            <span>1x</span>
            <span>{maxLev}x</span>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <Toggle checked={reduceOnly} onChange={setReduceOnly} label={<span className="text-xs">Reduce only</span>} />
          <button type="button" onClick={() => setTpslOpen((v) => !v)} className="flex items-center gap-1 text-xs font-semibold text-muted hover:text-paper" aria-expanded={tpslOpen}>
            TP / SL <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", tpslOpen && "rotate-180")} />
          </button>
        </div>
        <AnimatePresence initial={false}>
          {tpslOpen ? (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="grid grid-cols-2 gap-2 overflow-hidden">
              <Field label="Take profit">
                <Input inputMode="decimal" placeholder="optional" value={tp} onChange={(e) => setTp(e.target.value)} invalid={tp !== "" && !isDecimal(tp)} />
              </Field>
              <Field label="Stop loss">
                <Input inputMode="decimal" placeholder="optional" value={sl} onChange={(e) => setSl(e.target.value)} invalid={sl !== "" && !isDecimal(sl)} />
              </Field>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <dl className="space-y-1.5 rounded-xl border border-ink-line bg-ink p-3 text-xs">
          <div className="flex justify-between">
            <dt className="text-muted">Notional</dt>
            <dd className="num text-paper">{notionalUsd !== null ? usdFmt(notionalUsd) : "—"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Margin required</dt>
            <dd className={cn("num", overMargin ? "text-loss" : "text-paper")}>{marginUsd !== null ? usdFmt(marginUsd) : "—"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Available margin</dt>
            <dd className="num text-paper">{available !== null ? usdFmt(available) : "—"}</dd>
          </div>
          {config ? (
            <div className="flex justify-between">
              <dt className="text-muted">Sim. spread</dt>
              <dd className="num text-muted">{(config.rules.spreadBps / 100).toFixed(2)}%</dd>
            </div>
          ) : null}
        </dl>

        <Button
          size="lg"
          className={cn("w-full", !isBuy && !disabled && "bg-loss text-paper hover:bg-loss/90 hover:shadow-none")}
          disabled={disabled}
          loading={m.isPending}
          onClick={() => m.mutate()}
          icon={blockedByFeed || tradingPaused ? <PauseCircle className="h-4 w-4" /> : undefined}
        >
          {label}
        </Button>
        {belowMin ? <p className="text-xs text-loss">Minimum size is {minSize} {symbol}.</p> : null}
      </div>
    </Card>
  );
}
