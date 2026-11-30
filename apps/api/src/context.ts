import type { PrismaClient } from "@prisma/client";
import type { Config } from "./config.js";
import type { Clock } from "./lib/clock.js";
import type { Logger } from "./lib/logger.js";
import type { JobQueue } from "./lib/queue.js";
import type { PriceFeed } from "./prices/feed.js";
import type { Engine } from "./engine/engine.js";
import type { SettingsService } from "./services/settings.js";
import type { ChainService } from "./chain/chain.js";
import type { ChallengeService } from "./services/challenges.js";
import type { PayoutService } from "./services/payouts.js";
import type { RewardsService } from "./services/rewards.js";
import type { BuybackService } from "./services/buybacks.js";
import type { StatsService } from "./services/stats.js";
import type { ReconcileService } from "./services/reconcile.js";
import type { WsHub } from "./ws/hub.js";
import type { ChainWatcher } from "./chain/watcher.js";

export interface AppContext {
  config: Config;
  prisma: PrismaClient;
  clock: Clock;
  feed: PriceFeed;
  log: Logger;
  settings: SettingsService;
  engine: Engine;
  queue: JobQueue;
  chain: ChainService | null;
  watcher: ChainWatcher | null;
  challenges: ChallengeService;
  payouts: PayoutService;
  rewards: RewardsService;
  buybacks: BuybackService;
  stats: StatsService;
  reconcile: ReconcileService;
  hub: WsHub;
  audit(action: string, data: Record<string, unknown>, actor?: string | null): Promise<void>;
}
