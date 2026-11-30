"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, X } from "lucide-react";
import { useState } from "react";
import { formatFixed, pnl, PX_DECIMALS, type AccountDetailDTO, type MarketTickDTO, type PositionDTO } from "@stewra/shared";
import { api } from "@/lib/api";
import { pxFmt, szFmt, usdFmt } from "@/lib/format";
import { cn, dateFmt, errMsg, isDecimal, isTickStale } from "../lib";
import { Badge, Button, Card, EmptyRow, Field, Input, Modal, Table, Tabs, Td, useToast } from "../ui";

type Tab = "positions" | "orders" | "fills";

function livePnl(p: PositionDTO, tick: MarketTickDTO | undefined): { mark: string | null; upnl: bigint } {
  if (tick?.mid && !isTickStale(tick)) {
    const mark = BigInt(tick.mid);
    return { mark: tick.mid, upnl: pnl(BigInt(p.entryPx), mark, BigInt(p.size), p.side === "long" ? 1 : -1) };
  }
  return { mark: p.markPx, upnl: BigInt(p.unrealizedPnl) };
}

function pxInput(v: string | null): string {
  return v ? formatFixed(BigInt(v), PX_DECIMALS) : "";
}

function TpSlModal({ accountId, position, onClose }: { accountId: string; position: PositionDTO | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tp, setTp] = useState(() => pxInput(position?.tp ?? null));
  const [sl, setSl] = useState(() => pxInput(position?.sl ?? null));
  const m = useMutation({
    mutationFn: () =>
      api(`/accounts/${accountId}/positions/${encodeURIComponent(position!.symbol)}/tpsl`, {
        method: "POST",
        json: { tp: tp.trim() ? tp.trim() : null, sl: sl.trim() ? sl.trim() : null },
      }),
    onSuccess: () => {
      toast.success("TP / SL updated", position?.symbol);
      void qc.invalidateQueries({ queryKey: ["account", accountId] });
      onClose();
    },
    onError: (e) => toast.error("Couldn't update TP / SL", errMsg(e)),
  });
  const bad = (tp !== "" && !isDecimal(tp)) || (sl !== "" && !isDecimal(sl));
  return (
    <Modal open={!!position} onClose={onClose} title={`TP / SL · ${position?.symbol ?? ""}`}>
      {position ? (
        <div className="space-y-3">
          <div className="text-xs text-muted">
            {position.side === "long" ? "Long" : "Short"} {szFmt(position.size)} @ <span className="num">{pxFmt(position.entryPx)}</span>. Leave empty to remove.
          </div>
          <Field label="Take profit price">
            <Input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} invalid={tp !== "" && !isDecimal(tp)} placeholder="none" />
          </Field>
          <Field label="Stop loss price">
            <Input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} invalid={sl !== "" && !isDecimal(sl)} placeholder="none" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={bad} loading={m.isPending} onClick={() => m.mutate()}>
              Save
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function AccountTables({ account, prices }: { account: AccountDetailDTO | undefined; prices: Record<string, MarketTickDTO> }) {
  const [tab, setTab] = useState<Tab>("positions");
  const [editing, setEditing] = useState<PositionDTO | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const id = account?.id;

  const close = useMutation({
    mutationFn: (symbol: string) => api(`/accounts/${id}/positions/${encodeURIComponent(symbol)}/close`, { method: "POST" }),
    onSuccess: (_d, symbol) => {
      toast.success("Position closed", symbol);
      void qc.invalidateQueries({ queryKey: ["account", id] });
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error("Close failed", errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: (orderId: string) => api(`/accounts/${id}/orders/${orderId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Order cancelled");
      void qc.invalidateQueries({ queryKey: ["account", id] });
    },
    onError: (e) => toast.error("Cancel failed", errMsg(e)),
  });

  const positions = account?.positions ?? [];
  const openOrders = (account?.orders ?? []).filter((o) => o.status === "OPEN");
  const fills = account?.fills ?? [];
  const tradable = account?.status === "ACTIVE" || account?.status === "FUNDED";

  return (
    <Card className="p-4">
      <Tabs
        size="sm"
        className="mb-3 w-fit"
        layoutId="acct-tables"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "positions", label: `Positions${positions.length ? ` (${positions.length})` : ""}` },
          { id: "orders", label: `Open orders${openOrders.length ? ` (${openOrders.length})` : ""}` },
          { id: "fills", label: "Fills" },
        ]}
      />
      {tab === "positions" ? (
        <Table head={["Market", "Side", "Size", "Entry", "Mark", "Liq.", "uPnL", "TP / SL", ""]} empty={positions.length === 0 ? <EmptyRow>No open positions.</EmptyRow> : null}>
          {positions.map((p) => {
            const { mark, upnl } = livePnl(p, prices[p.symbol]);
            return (
              <tr key={p.symbol}>
                <Td className="font-semibold text-paper">
                  {p.symbol} <span className="num text-xs text-muted">{p.leverage}x</span>
                </Td>
                <Td>
                  <Badge tone={p.side === "long" ? "lemon" : "loss"}>{p.side}</Badge>
                </Td>
                <Td className="num">{szFmt(p.size)}</Td>
                <Td className="num">{pxFmt(p.entryPx)}</Td>
                <Td className="num">{pxFmt(mark)}</Td>
                <Td className="num text-muted">{pxFmt(p.liqPx)}</Td>
                <Td className={cn("num font-semibold", upnl < 0n ? "text-loss" : upnl > 0n ? "text-lemon" : "text-paper")}>{usdFmt(upnl, { sign: true })}</Td>
                <Td>
                  <button
                    disabled={!tradable}
                    onClick={() => setEditing(p)}
                    className="num inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-ink-3 hover:text-paper disabled:opacity-40"
                  >
                    {p.tp ? pxFmt(p.tp) : "—"} / {p.sl ? pxFmt(p.sl) : "—"}
                    <Pencil className="h-3 w-3" />
                  </button>
                </Td>
                <Td className="text-right">
                  <Button size="sm" variant="outline" disabled={!tradable} loading={close.isPending && close.variables === p.symbol} onClick={() => close.mutate(p.symbol)}>
                    Close
                  </Button>
                </Td>
              </tr>
            );
          })}
        </Table>
      ) : null}
      {tab === "orders" ? (
        <Table head={["Market", "Type", "Side", "Size", "Price / trigger", "Reduce", "Placed", ""]} empty={openOrders.length === 0 ? <EmptyRow>No open orders.</EmptyRow> : null}>
          {openOrders.map((o) => (
            <tr key={o.id}>
              <Td className="font-semibold text-paper">{o.symbol}</Td>
              <Td className="capitalize">{o.type.replace("_", " ")}</Td>
              <Td>
                <Badge tone={o.side === "buy" ? "lemon" : "loss"}>{o.side}</Badge>
              </Td>
              <Td className="num">{szFmt(o.size)}</Td>
              <Td className="num">{pxFmt(o.price ?? o.triggerPx)}</Td>
              <Td className="text-muted">{o.reduceOnly ? "yes" : "no"}</Td>
              <Td className="text-muted">{dateFmt(o.createdAt)}</Td>
              <Td className="text-right">
                <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} loading={cancel.isPending && cancel.variables === o.id} onClick={() => cancel.mutate(o.id)}>
                  Cancel
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      ) : null}
      {tab === "fills" ? (
        <Table head={["Time", "Market", "Side", "Size", "Price", "Fee", "Realized", "Reason"]} empty={fills.length === 0 ? <EmptyRow>No fills yet.</EmptyRow> : null}>
          {fills.slice(0, 100).map((f) => {
            const r = BigInt(f.realizedPnl);
            return (
              <tr key={f.id}>
                <Td className="text-muted">{dateFmt(f.createdAt)}</Td>
                <Td className="font-semibold text-paper">{f.symbol}</Td>
                <Td>
                  <Badge tone={f.side === "buy" ? "lemon" : "loss"}>{f.side}</Badge>
                </Td>
                <Td className="num">{szFmt(f.size)}</Td>
                <Td className="num">{pxFmt(f.price)}</Td>
                <Td className="num text-muted">{usdFmt(f.fee)}</Td>
                <Td className={cn("num", r < 0n ? "text-loss" : r > 0n ? "text-lemon" : "text-muted")}>{r === 0n ? "—" : usdFmt(r, { sign: true })}</Td>
                <Td>
                  <Badge tone={f.reason === "liquidation" || f.reason === "breach" ? "loss" : "muted"}>{f.reason}</Badge>
                </Td>
              </tr>
            );
          })}
        </Table>
      ) : null}
      {id ? <TpSlModal key={editing?.symbol ?? "none"} accountId={id} position={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}
