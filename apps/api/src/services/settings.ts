import type { PrismaClient } from "@prisma/client";
import { DEFAULT_RULES, DEFAULT_TIERS, type FeeSplitConfig, type PausesDTO, type RulesConfig, type TierConfig } from "@stewra/shared";
import type { Config } from "../config.js";

export interface FeesSettings extends FeeSplitConfig {
  profitSplitBps: number;
  stewraDiscountBps: number;
}

export interface AutoPauseState {
  payouts: string | null;
  claims: string | null;
}

interface Values {
  tiers: TierConfig[];
  rules: RulesConfig;
  fees: FeesSettings;
  pauses: PausesDTO;
  autoPause: AutoPauseState;
}

/** Admin-editable settings persisted in the Setting table, defaults from @stewra/shared + env. */
export class SettingsService {
  private v: Values;
  constructor(
    private prisma: PrismaClient,
    config: Config,
  ) {
    this.v = {
      tiers: DEFAULT_TIERS.map((t) => ({ ...t })),
      rules: { ...DEFAULT_RULES },
      fees: {
        holderShareBps: config.holderShareBps,
        buybackBps: config.buybackBps,
        reserveBps: config.reserveBps,
        profitSplitBps: config.profitSplitBps,
        stewraDiscountBps: config.stewraDiscountBps,
      },
      pauses: { sales: false, trading: false, payouts: false, claims: false },
      autoPause: { payouts: null, claims: null },
    };
  }

  async load() {
    const rows = await this.prisma.setting.findMany();
    for (const r of rows) {
      const k = r.key as keyof Values;
      if (k in this.v && r.value && typeof r.value === "object") {
        if (Array.isArray(this.v[k])) (this.v as unknown as Record<string, unknown>)[k] = r.value;
        else (this.v as unknown as Record<string, unknown>)[k] = { ...(this.v[k] as object), ...(r.value as object) };
      }
    }
  }

  get tiers() {
    return this.v.tiers;
  }
  get rules() {
    return this.v.rules;
  }
  get fees() {
    return this.v.fees;
  }
  get feeSplit(): FeeSplitConfig {
    const f = this.v.fees;
    return { holderShareBps: f.holderShareBps, buybackBps: f.buybackBps, reserveBps: f.reserveBps };
  }
  get autoPause() {
    return this.v.autoPause;
  }
  /** Effective pauses (manual OR automatic). */
  get pauses(): PausesDTO {
    const p = this.v.pauses;
    return { sales: p.sales, trading: p.trading, payouts: p.payouts || !!this.v.autoPause.payouts, claims: p.claims || !!this.v.autoPause.claims };
  }
  get manualPauses(): PausesDTO {
    return this.v.pauses;
  }
  tier(id: string) {
    return this.v.tiers.find((t) => t.id === id);
  }

  async set<K extends keyof Values>(key: K, value: Values[K]) {
    this.v[key] = value;
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: value as object },
      update: { value: value as object },
    });
  }
}
