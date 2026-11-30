"use client";
import { useQuery } from "@tanstack/react-query";
import { CloudOff, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CandlestickData, IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import type { CandleDTO, CandleInterval, MarketTickDTO } from "@stewra/shared";
import { api } from "@/lib/api";
import { apiList, cn, isTickStale } from "../lib";
import { Tabs } from "../ui";

const INTERVALS: CandleInterval[] = ["1m", "5m", "15m", "1h", "4h", "1d"];
const INTERVAL_MS: Record<CandleInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

function decimalsOf(step: string): number {
  const i = step.indexOf(".");
  return i < 0 ? 0 : step.length - i - 1;
}

/** Candlestick chart (lightweight-charts v5), client-only via dynamic import. */
export function PriceChart({ symbol, tick }: { symbol: string; tick?: MarketTickDTO }) {
  const [interval, setInterval_] = useState<CandleInterval>("15m");
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastBar = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const fittedKey = useRef<string>("");
  const [ready, setReady] = useState(false);

  const candles = useQuery({
    queryKey: ["candles", symbol, interval],
    queryFn: () => apiList<CandleDTO>(`/markets/${encodeURIComponent(symbol)}/candles?interval=${interval}&limit=300`),
    refetchInterval: Math.max(30_000, Math.min(INTERVAL_MS[interval], 120_000)),
    enabled: !!symbol,
  });

  // create chart once
  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | undefined;
    void import("lightweight-charts").then(({ createChart, CandlestickSeries, ColorType, CrosshairMode }) => {
      const el = elRef.current;
      if (disposed || !el) return;
      const chart = createChart(el, {
        width: el.clientWidth,
        height: el.clientHeight,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: "#8A8F80",
          fontFamily: "var(--font-mono), ui-monospace, monospace",
          fontSize: 11,
          attributionLogo: false,
        },
        grid: { vertLines: { color: "rgba(42,46,36,0.5)" }, horzLines: { color: "rgba(42,46,36,0.5)" } },
        rightPriceScale: { borderColor: "#2A2E24" },
        timeScale: { borderColor: "#2A2E24", timeVisible: true, secondsVisible: false },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: { color: "rgba(212,255,58,0.35)", labelBackgroundColor: "#24281F" },
          horzLine: { color: "rgba(212,255,58,0.35)", labelBackgroundColor: "#24281F" },
        },
      });
      const series = chart.addSeries(CandlestickSeries, {
        upColor: "#D4FF3A",
        downColor: "#EA3943",
        borderVisible: false,
        wickUpColor: "#D4FF3A",
        wickDownColor: "#EA3943",
      });
      chartRef.current = chart;
      seriesRef.current = series;
      ro = new ResizeObserver((entries) => {
        const r = entries[0]?.contentRect;
        if (r && r.width > 0 && r.height > 0) chart.resize(Math.floor(r.width), Math.floor(r.height));
      });
      ro.observe(el);
      setReady(true);
    });
    return () => {
      disposed = true;
      ro?.disconnect();
      chartRef.current?.remove();
      chartRef.current = null;
      seriesRef.current = null;
      setReady(false);
    };
  }, []);

  // price precision per market
  useEffect(() => {
    if (!ready || !tick?.tickSize) return;
    const precision = Math.min(8, decimalsOf(tick.tickSize));
    seriesRef.current?.applyOptions({ priceFormat: { type: "price", precision, minMove: Number(tick.tickSize) || 0.01 } });
  }, [ready, tick?.tickSize, symbol]);

  // load data
  useEffect(() => {
    const series = seriesRef.current;
    if (!ready || !series) return;
    const key = `${symbol}:${interval}`;
    if (!candles.data) {
      if (fittedKey.current !== key) {
        series.setData([]);
        lastBar.current = null;
      }
      return;
    }
    const seen = new Set<number>();
    const bars: CandlestickData<UTCTimestamp>[] = [];
    for (const c of [...candles.data].sort((a, b) => a.t - b.t)) {
      const t = Math.floor(c.t / 1000);
      if (seen.has(t)) continue;
      seen.add(t);
      const o = Number(c.o), h = Number(c.h), l = Number(c.l), cl = Number(c.c);
      if (![o, h, l, cl].every(Number.isFinite)) continue;
      bars.push({ time: t as UTCTimestamp, open: o, high: h, low: l, close: cl });
    }
    // keep a live-built last bar if it is newer than the fetched data
    const prevLast = lastBar.current;
    series.setData(bars);
    lastBar.current = bars[bars.length - 1] ?? null;
    if (prevLast && fittedKey.current === key && lastBar.current && prevLast.time >= lastBar.current.time) {
      series.update(prevLast);
      lastBar.current = prevLast;
    }
    if (fittedKey.current !== key) {
      chartRef.current?.timeScale().fitContent();
      fittedKey.current = key;
    }
  }, [ready, candles.data, symbol, interval]);

  // live last-candle update from the price feed
  const mid = tick?.mid;
  const stale = isTickStale(tick);
  useEffect(() => {
    const series = seriesRef.current;
    if (!ready || !series || !mid || stale || !candles.data) return;
    const price = Number(BigInt(mid)) / 1e8; // display only
    const ms = INTERVAL_MS[interval];
    const bucket = (Math.floor(Date.now() / ms) * ms) / 1000;
    const last = lastBar.current;
    let bar: CandlestickData<UTCTimestamp>;
    if (!last || bucket > last.time) {
      bar = { time: bucket as UTCTimestamp, open: last?.close ?? price, high: Math.max(price, last?.close ?? price), low: Math.min(price, last?.close ?? price), close: price };
    } else if (bucket === last.time) {
      bar = { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price };
    } else {
      bar = { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price };
    }
    try {
      series.update(bar);
      lastBar.current = bar;
    } catch {
      /* out-of-order update; ignore */
    }
  }, [mid, stale, ready, interval, candles.data]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-ink-line px-3 py-2">
        <Tabs size="sm" tabs={INTERVALS.map((i) => ({ id: i, label: i }))} value={interval} onChange={setInterval_} className="border-0 bg-transparent p-0" layoutId="chart-interval" />
        {candles.isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" aria-label="Loading candles" /> : null}
      </div>
      <div className="relative min-h-[300px] flex-1">
        <div ref={elRef} className={cn("absolute inset-0", candles.isError && !candles.data && "opacity-20")} />
        {candles.isError && !candles.data ? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-2 text-center text-sm text-muted">
              <CloudOff className="h-5 w-5" />
              Can&apos;t load candles from the STEWRA API.
              <button className="text-xs text-lemon hover:underline" onClick={() => candles.refetch()}>
                Retry
              </button>
            </div>
          </div>
        ) : null}
        {!candles.data && candles.isLoading ? (
          <div className="absolute inset-0 grid place-items-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
