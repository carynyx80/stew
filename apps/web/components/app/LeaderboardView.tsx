"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Crown, Medal } from "lucide-react";
import { useEffect, useState } from "react";
import type { LeaderboardRowDTO } from "@stewra/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { tierName } from "./AccountCard";
import { useConfig, useMounted } from "./hooks";
import { apiList, cn, errMsg, signedPct } from "./lib";
import { ApiDown, PageHeader, StatusBadge, WalletButton } from "./states";
import { Button, Card, CardTitle, EmptyRow, Field, Input, Skeleton, Table, Td, Toggle, useToast } from "./ui";

const HANDLE_RE = /^[a-zA-Z0-9_]{3,20}$/;

function OptIn() {
  const mounted = useMounted();
  const { status, me, refresh } = useAuth();
  const toast = useToast();
  const [optIn, setOptIn] = useState(false);
  const [handle, setHandle] = useState("");
  useEffect(() => {
    if (me) {
      setOptIn(me.leaderboardOptIn);
      setHandle(me.handle ?? "");
    }
  }, [me]);
  const save = useMutation({
    mutationFn: () => api("/me/leaderboard", { method: "POST", json: { optIn, ...(handle.trim() ? { handle: handle.trim() } : {}) } }),
    onSuccess: async () => {
      toast.success(optIn ? "You're on the leaderboard" : "Removed from leaderboard");
      await refresh();
    },
    onError: (e) => toast.error("Couldn't save", errMsg(e)),
  });
  if (!mounted || status === "loading") return <Skeleton className="h-40" />;
  if (status !== "authenticated") {
    return (
      <Card>
        <CardTitle>Join the board</CardTitle>
        <p className="mb-4 text-sm text-muted">Connect your wallet to show your returns under an anonymous handle.</p>
        <WalletButton />
      </Card>
    );
  }
  const bad = handle.trim() !== "" && !HANDLE_RE.test(handle.trim());
  const dirty = optIn !== (me?.leaderboardOptIn ?? false) || handle.trim() !== (me?.handle ?? "");
  return (
    <Card>
      <CardTitle>Your listing</CardTitle>
      <div className="space-y-4">
        <Toggle checked={optIn} onChange={setOptIn} label="Show me on the leaderboard" />
        <Field label="Handle" hint="3–20 letters, numbers, _">
          <Input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="anon_trader" invalid={bad} maxLength={20} />
        </Field>
        <p className="text-xs text-muted">Only your handle, return and tier are shown. Never your wallet.</p>
        <Button className="w-full" disabled={bad || !dirty} loading={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </div>
    </Card>
  );
}

export function LeaderboardView() {
  const cfg = useConfig();
  const q = useQuery({ queryKey: ["leaderboard"], queryFn: () => apiList<LeaderboardRowDTO>("/leaderboard"), refetchInterval: 60_000 });
  const rows = q.data ?? [];
  return (
    <>
      <PageHeader eyebrow="Leaderboard" title="Top traders" sub="Ranked by return on current challenge or funded account. Handles are anonymous and opt-in." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          {q.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : q.isError ? (
            <ApiDown compact error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <Table head={["#", "Trader", "Return", "Tier", "Status"]} empty={rows.length === 0 ? <EmptyRow>No one has opted in yet. Be first.</EmptyRow> : null}>
              {rows.map((r, i) => (
                <motion.tr key={`${r.rank}-${r.handle}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 20) * 0.025 }}>
                  <Td className="w-12">
                    {r.rank === 1 ? (
                      <Crown className="h-4 w-4 text-lemon" aria-label="1" />
                    ) : r.rank <= 3 ? (
                      <Medal className="h-4 w-4 text-paper/70" aria-label={String(r.rank)} />
                    ) : (
                      <span className="num text-muted">{r.rank}</span>
                    )}
                  </Td>
                  <Td className={cn("font-semibold", r.rank <= 3 ? "text-paper" : "text-paper/80")}>{r.handle}</Td>
                  <Td className={cn("num font-semibold", r.returnBps < 0 ? "text-loss" : "text-lemon")}>{signedPct(r.returnBps)}</Td>
                  <Td className="text-muted">{tierName(cfg.data?.tiers, r.tierId)}</Td>
                  <Td>
                    <StatusBadge status={r.status} />
                  </Td>
                </motion.tr>
              ))}
            </Table>
          )}
        </Card>
        <div>
          <OptIn />
        </div>
      </div>
    </>
  );
}
