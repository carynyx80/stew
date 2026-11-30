import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, evaluateRules, fmtUsd, notional, parseFixed, pnl, px, splitFee, sz, usd, advanceIndex, earnedSince, streamReleased, type RuleState } from "../src";

const base = (o: Partial<RuleState> = {}): RuleState => ({
  kind: "CHALLENGE", phase: 1, startingBalance: usd(5000), equity: usd(5000), dayStartEquity: usd(5000),
  highWaterMark: usd(5000), tradingDays: 0, dailyPnl: {}, hasOpenPositions: false, ...o,
});

describe("money", () => {
  it("parses and formats without floats", () => {
    expect(parseFixed("151.465", 8)).toBe(15_146_500_000n);
    expect(fmtUsd(usd("1240.5"))).toBe("1240.50");
    expect(parseFixed("-0.1", 6)).toBe(-100_000n);
  });
  it("computes notional and pnl", () => {
    expect(notional(px("150"), sz("2"))).toBe(usd(300));
    expect(pnl(px("150"), px("160"), sz("2"), 1)).toBe(usd(20));
    expect(pnl(px("150"), px("160"), sz("2"), -1)).toBe(usd(-20));
  });
});

describe("rules", () => {
  it("breaches daily loss", () => {
    const r = evaluateRules(base({ equity: usd(4750), dayStartEquity: usd(5000) }), DEFAULT_RULES);
    expect(r.breach?.code).toBe("DAILY_LOSS");
  });
  it("breaches static drawdown", () => {
    const r = evaluateRules(base({ equity: usd(4500), dayStartEquity: usd(4700) }), DEFAULT_RULES);
    expect(r.breach?.code).toBe("MAX_DRAWDOWN");
  });
  it("breaches trailing drawdown from the high-water mark", () => {
    const rules = { ...DEFAULT_RULES, drawdownMode: "trailing" as const };
    // HWM 5200 -> floor 4700 (capped at starting balance 5000)
    const r = evaluateRules(base({ highWaterMark: usd(5200), equity: usd(4700), dayStartEquity: usd(4900) }), rules);
    expect(r.breach?.code).toBe("MAX_DRAWDOWN");
  });
  it("needs min days and consistency to pass", () => {
    const one = evaluateRules(base({ equity: usd(5400), tradingDays: 1, dailyPnl: { d1: usd(400) } }), DEFAULT_RULES);
    expect(one.passed).toBe(false);
    const ok = evaluateRules(
      base({ equity: usd(5400), tradingDays: 3, dailyPnl: { d1: usd(150), d2: usd(130), d3: usd(120) } }),
      DEFAULT_RULES,
    );
    expect(ok.passed).toBe(true);
    const inconsistent = evaluateRules(
      base({ equity: usd(5400), tradingDays: 3, dailyPnl: { d1: usd(300), d2: usd(50), d3: usd(50) } }),
      DEFAULT_RULES,
    );
    expect(inconsistent.passed).toBe(false);
  });
});

describe("fees and rewards", () => {
  it("splits fees exactly", () => {
    const s = splitFee(usd(79), { holderShareBps: 3000, buybackBps: 1000, reserveBps: 3000 });
    expect(s.holders + s.buyback + s.reserve + s.operations).toBe(usd(79));
    expect(s.holders).toBe(usd("23.7"));
  });
  it("accrues pro-rata", () => {
    const released = streamReleased({ amount: usd(100), startSec: 0, endSec: 100 }, 0, 50);
    expect(released).toBe(usd(50));
    const idx = advanceIndex(0n, released, 1000n * 10n ** 18n);
    expect(earnedSince(250n * 10n ** 18n, idx, 0n)).toBe(usd("12.5"));
  });
});
