# STEWRA — Pass the challenge. Get paid.

A 24/7 stocks, gold and index prop trading firm on **Elysium** (Kinetiq's Hyperliquid L2, chain ID 99901, gas in HYPE).
Traders buy a challenge, trade simulated capital priced live from Hyperliquid, and get real USDC payouts when they pass.
$STEWRA holders earn a share of every challenge fee, streamed per second.

The whole program (challenges, simulated trading, rule engine, funded accounts, payouts, revenue share) runs **off-chain** in the API. There are no custom smart contracts. The company wallet `0x4A0596Ed1355b3D6a25739bf0f862B42C0FaAB5d` receives challenge payments and pays payouts, holder rewards and buybacks.

## Monorepo

```
apps/web         Next.js 15 (App Router), Tailwind, Framer Motion, wagmi + RainbowKit, lightweight-charts  → Vercel
apps/api         Fastify + WebSocket: price feed, sim engine, rule engine, chain watcher, payout/rewards/buyback workers → Railway
packages/shared  Types, zod schemas, markets, rules config, fixed-point PnL/margin math, fee split, rewards math
```

Postgres (Prisma) + Redis (optional; an in-memory queue is used when `REDIS_URL` is unset).

## Quick start (paper mode, local)

Requirements: Node 20+, pnpm 10, and a Postgres (Docker: `docker compose up -d`).

```bash
pnpm install
cp .env.example .env          # fill DATABASE_URL etc. (paper mode works with the defaults)
pnpm --filter @stewra/api db:migrate
pnpm dev:api                  # http://localhost:4000
pnpm dev:web                  # http://localhost:3000
```

In paper mode (`MODE=paper`, the default) challenges are free ("fake USDC"), and payouts, claims and buybacks are simulated, with no on-chain transactions. Everything else is real: live Hyperliquid prices, the trading engine, the rules, the ledger.

### Build and test

```bash
pnpm build     # shared typecheck + api (prisma generate, tsc, tsup) + web (next build)
pnpm test      # shared unit tests + api unit/integration/privacy tests (embedded Postgres, no Docker needed)
```

## How the web talks to the API

The browser calls `/api/*` on the web origin; `next.config.mjs` rewrites that to `API_URL` (or `NEXT_PUBLIC_API_URL`). This keeps the httpOnly SIWE session cookie first-party. The WebSocket connects directly to `NEXT_PUBLIC_WS_URL` and authenticates with a 60-second token from `/api/auth/ws-token`.

## Environment variables

All names are listed in [`.env.example`](.env.example). Extra optional API tuning lives in [`apps/api/.env.example`](apps/api/.env.example).

| Variable | Where | Notes |
|---|---|---|
| `DATABASE_URL`, `REDIS_URL` | api | Railway Postgres / Redis plugins |
| `JWT_SECRET` | api | 32+ random chars, required in live mode |
| `MODE` | api | `paper` (default) or `live` |
| `WEB_ORIGIN` | api | Your Vercel URL(s), comma separated. Locks CORS and the SIWE domain |
| `CHAIN_ID`, `RPC_URLS` | api | `99901`, comma-separated RPCs for failover |
| `COMPANY_WALLET_ADDRESS` | api | `0x4A0596Ed1355b3D6a25739bf0f862B42C0FaAB5d` |
| `COMPANY_WALLET_PRIVATE_KEY` | api | **Only ever set in the Railway dashboard.** Never commit it, never put it in the web app |
| `USDC_ADDRESS`, `STEWRA_TOKEN_ADDRESS`, `DEX_ROUTER_ADDRESS` | api | Elysium token and router addresses |
| `PROFIT_SPLIT_BPS`, `HOLDER_SHARE_BPS`, `BUYBACK_BPS`, `RESERVE_BPS`, `STEWRA_DISCOUNT_BPS` | api | Defaults 8000 / 3000 / 1000 / 3000 |
| `PAYOUT_MIN_DAYS`, `PAYOUT_MIN_USD`, `MIN_CLAIM_USD`, `MANUAL_REVIEW_THRESHOLD`, `USER_DAILY_PAYOUT_LIMIT`, `GLOBAL_DAILY_PAYOUT_LIMIT` | api | Payout safety limits |
| `DEPOSIT_CONFIRMATIONS` | api | Default 3 |
| `ADMIN_WALLETS` | api | Comma list. Defaults to the company wallet |
| `API_URL` / `NEXT_PUBLIC_API_URL` | web | Railway API URL (used by the `/api` rewrite) |
| `NEXT_PUBLIC_WS_URL` | web | `wss://<railway-api>/ws` |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | web | From cloud.reown.com (needed for WalletConnect v2) |
| `NEXT_PUBLIC_COMPANY_WALLET`, `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_USDC_ADDRESS`, `NEXT_PUBLIC_STEWRA_TOKEN_ADDRESS` | web | Public chain config |

## Deploy

**API on Railway.** Create a project with Postgres and Redis. Add a service from this GitHub repo with root directory `/` and config file `/apps/api/railway.json`. It builds with `pnpm install --frozen-lockfile && pnpm --filter @stewra/api build`, runs migrations on start, and health-checks `/health`. Set the env vars above.

**Web on Vercel.** Import the repo with root directory `apps/web` (framework: Next.js; Vercel installs from the pnpm workspace root). Set `API_URL`/`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` and the other `NEXT_PUBLIC_*` vars. Then add the Vercel URL to the API's `WEB_ORIGIN`.

## Switching to live mode

1. Deploy in paper mode first and run through the whole flow.
2. On Railway set `MODE=live`, `JWT_SECRET`, `USDC_ADDRESS`, `STEWRA_TOKEN_ADDRESS`, `DEX_ROUTER_ADDRESS`, `RPC_URLS`, and finally `COMPANY_WALLET_PRIVATE_KEY` (as a sealed variable). The API checks that the key matches `COMPANY_WALLET_ADDRESS`.
3. Fund the company wallet with HYPE for gas.
4. **Fund the payout reserve** (below).
5. Make a small test purchase. The chain watcher waits `DEPOSIT_CONFIRMATIONS` and activates the challenge.
6. Watch `/admin`: reconciliation must show `ok`.

> Live-mode on-chain paths (deposit watcher, USDC payouts/claims with gas bumping, buyback swap + burn, holder snapshots from Transfer logs) are implemented and typechecked but have **not** been exercised against real funds yet. Test with small amounts first.

## Funding the payout reserve

`RESERVE_BPS` (default 30%) of every challenge fee is booked to the `payout_reserve` ledger account. Payouts are paid in USDC from the company wallet. Before each payout, and every minute, the API compares **owed payouts** (pending payouts plus the trader share of all funded accounts' current profit) against **reserve + available USDC**. If owed exceeds that, payouts pause automatically and an alert is written to the audit log. To add capital, send USDC to the company wallet, then run reconciliation from `/admin` so the ledger and on-chain balances agree, and unpause payouts.

## Admin panel

`/admin` is shown only to wallets in `ADMIN_WALLETS`. From there you can:
- edit tiers, rules (static or trailing drawdown, Phase 2 toggle, consistency, anti-scalping) and fee split
- pause or unpause sales, trading, payouts and claims
- review and approve payouts above `MANUAL_REVIEW_THRESHOLD`, and retry or reject failed sends
- ban wallets (their active accounts are failed with `ADMIN_BAN`)
- view revenue, reserve vs owed, holder rewards and buybacks
- run reconciliation (ledger vs on-chain company wallet). Any mismatch auto-pauses payouts and claims

## Rules (defaults, editable in admin)

Profit target +8% · max daily loss −5% (resets 00:00 UTC) · max drawdown −10% (static or trailing) · min 3 trading days · consistency: no single day above 40% of total profit · per-market leverage caps · no time limit · optional Phase 2 (+5%).
A breach closes the account instantly, flattens positions and records the reason. A pass creates a funded account with the same risk rules and no target. Stale feeds (no tick for 10 s) switch a market to close-only and never trigger breaches.

## Security

- Money math is bigint fixed-point everywhere (USD 1e6, prices and sizes 1e8). There are no floats.
- Every money movement is a double-entry ledger entry inside a DB transaction with row locks. Reconciliation runs nightly and on demand.
- SIWE (EIP-4361) sessions use an httpOnly JWT cookie. Payouts and claims also need an EIP-712 signature with a single-use nonce and a deadline. Payouts go only to the trader's own wallet.
- Every input is validated with zod. Rate limiting, locked CORS, helmet, and pino logs with secrets redacted.
- Private endpoints and WebSocket account streams only ever return the caller's own data. This is covered by tests.
