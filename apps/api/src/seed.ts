/**
 * Dev seed (paper mode): applies idempotent bootstrap (default settings, simulated treasury capital,
 * demo $STEWRA holders) against DATABASE_URL. Run migrations first: `pnpm --filter @stewra/api db:migrate`.
 */
import { loadConfig, loadDotEnv } from "./config.js";
import { buildApp } from "./app.js";
import { ManualPriceFeed } from "./prices/feed.js";
import { systemClock } from "./lib/clock.js";

async function main() {
  loadDotEnv();
  const config = loadConfig({ ...process.env, MODE: process.env.MODE ?? "paper" });
  const { ctx, shutdown } = await buildApp({ config, startBackground: false, feed: new ManualPriceFeed(systemClock) });
  for (const [k, v] of Object.entries({ tiers: ctx.settings.tiers, rules: ctx.settings.rules, fees: ctx.settings.fees, pauses: ctx.settings.manualPauses })) {
    await ctx.settings.set(k as "tiers", v as never);
  }
  const holders = await ctx.prisma.holderBalance.count();
  console.log(`Seeded (${config.mode}): settings written, ${holders} holder balances, paper treasury ensured.`);
  await shutdown();
}

main().catch((err) => {
  console.error("Seed failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
