# Hindsight `v5.0.0` — Solana Portfolio Exit Radar, Auto-TP & Risk for Seeker

> **Built for Solana Seeker, CoinGecko Long Tail & Superteam Vietnam (`v5.0.0`, `versionCode: 13`):** scan whole wallets or `.skr` domains with **Portfolio Exit Radar**, recover cost basis via the **House-Money Exit Ladder & Slippage Clip-Splitter**, place sleep-safe non-custodial **Jupiter Trigger Auto-TP** limit orders, act on **Solana Actions / Blinks** (`/actions.json`), receive proactive **`4h` / `24h` Model-Risk Push Alerts**, and verify every call on a 5-minute auto-graded **SHA-256 `Track Record`** — powered by CoinGecko Pro & Onchain data and `< 15ms` TypeScript inference on Cloudflare Workers.

---

## Live Deployment & Verification Links

| Surface | URL / Reference |
| :--- | :--- |
| **Live Web App (Cloudflare Workers)** | [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) |
| **Live API Proxy (Cloudflare Workers)** | [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health)) |
| **Live Model Metrics Endpoint** | [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) |
| **Live Track Record Ledger** | [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) |
| **Solana Actions / Blinks Manifest** | [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) • `/api/actions/sell/:mint` |
| **Android Release APK (GitHub Actions)** | Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml) |
| **Judge 3-Minute Checklist** | [`JUDGES.md`](./JUDGES.md) |
| **Model Walkthrough, Backtest & Card** | [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) |
| **dApp Store Config & Privacy Policy** | [`dapp-store/config.yaml`](./dapp-store/config.yaml) • [`dapp-store/PRIVACY.md`](./dapp-store/PRIVACY.md) |

### Media & Demo Assets

| Asset | Status / Location |
| :--- | :--- |
| **Demo Video (`<= 3 min`)** | `[Demo Video URL — add YouTube / Loom / X walkthrough link]` |
| **dApp Store Banner & Icon** | [`dapp-store/assets/banner-1200x600.png`](./dapp-store/assets/banner-1200x600.png) • [`dapp-store/assets/icon-512x512.png`](./dapp-store/assets/icon-512x512.png) |
| **App Screenshots** | [`dapp-store/assets/screenshots/`](./dapp-store/assets/screenshots/) |

---

## Why Hindsight (Seeker Track)

Built specifically for exit timing and net cash protection on Solana Seeker (alongside peer Seeker entries `sellby`, `trenchr`, `tailcheck`, `fairmark`):

1. **Portfolio Exit Radar (`GET /api/wallet/:addr/triage`):** Scan any Solana wallet or `.skr` domain to rank all non-stable holdings into `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD` urgency buckets with total at-risk USD and estimated net exit USD after Jupiter slippage.
2. **House-Money Exit Ladder & Slippage Clip-Splitter (`packages/shared/src/exitLadder.ts`):** Exact initials-out math to recover principal before round-tripping, paired with clip-splitting across Jupiter `$1k / $5k / $25k` `Est. Receive` depth curves (`liquidityCliffRatio`).
3. **Sleep-Safe Auto-TP Limit Orders (`/api/trade/trigger/*`):** Create, list, and cancel non-custodial **Jupiter Trigger** Auto-TP limit orders signed directly with Seed Vault / MWA (`Token -> USDC` or `Token -> SOL`), plus guarded immediate Mainnet `Sell` (`25% / 50% / 100%`).
4. **Proactive Model-Risk Push Alerts & Seeker Home Widget:** Background `4h` crash (`drop_prob_4h`) and `24h` drop risk (`drop_prob_24h`) spike rules (`MODEL_RISK_ALERT`) plus TP/SL price triggers evaluated every 5 minutes via Cloudflare Cron & Expo Push, synced to the Seeker home-screen widget.
5. **Solana Actions / Blinks (`/actions.json` & `/api/actions/sell/:mint`):** Spec v2.2 Blink endpoints (`X-Action-Version` + `X-Blockchain-Ids`) for 1-click guarded sells from wallets, social feeds, or triage cards.
6. **Public SHA-256 `Track Record` & Verified Out-of-Sample Model (`< 15ms`):** Combines `1D-CNN + ResMLP`, `LightGBM + XGBoost` (`XGBoost` folded on `drop4h`), and `Top-50 Historical Analogs` in pure TypeScript with `24h` purged walk-forward validation (`eval/BACKTEST_REPORT.md`, `eval/HOW_IT_WORKS.md`, `GET /api/model/metrics`) and a 5-minute auto-graded SHA-256 ledger with optional Solana Memo receipts.

---

## How Hindsight Turns Market Data Into Exit Levels

```text
Price History + Liquidity + Holder Safety + Order Flow
  -> Calibrated 24h Risk / 24h Upside & Target / Stop
  -> Sell / Trim / Hold / Wait
```

How each lookup goes from raw market feeds to an actionable exit decision in under `15ms`:

1. **Market Inputs:** Fetches live 7-day hourly and 90-day daily price candles, pool liquidity, RugCheck LP/authority flags, CoinGecko Pro Top-10 holder concentration, DexScreener `5m` vs. `1h` buy/sell pressure, and SOL/BTC market regime.
2. **Three Complementary Models:**
   - **Pattern Reader (`1D-CNN + ResMLP`):** Reads recent hourly candle patterns and SOL-relative moves to spot exhaustion spikes or breakdown pressure.
   - **Feature Tree Models (`LightGBM + XGBoost`):** Evaluates liquidity depth, volatility, 30-day range position, and momentum ratios, with multi-head `XGBoost` folding across `drop4h`, `drop12h`, `drop24h`, and `optSl24h` for sharper multi-horizon drop detection.
   - **Historical Analogs (`Top-50` Cosine Match):** Retrieves the closest historical Solana setups from the training window and reports how often those setups dropped `-5%` or rallied `+5%` over 24 hours.
3. **Calibration & Safety Floor:** A validation-fitted calibration layer converts model scores into honest `24h Risk` and `24h Upside` probabilities, while a deterministic RugCheck rule caps upside (`<= 25%`) and floors drop risk (`>= 65%`) when critical mint/freeze or unlocked LP risks are present.
4. **Trader Output:** Combines calibrated risk/upside odds with your chosen `Entry` (`-20%`, `Even`, `+50%`, `2x`, or custom price) to compute **`Target`**, **`Stop`**, and a direct **`Sell` / `Trim` / `Hold` / `Wait`** call.

### Out-of-Sample Baseline (Untouched Test Split)

Evaluated on `94` Solana pools (`174,582` hourly states) with strict `24h` purge gaps before both Validation and Test boundaries (`eval/BACKTEST_REPORT.md`):

| Metric | Untouched Test Result |
| :--- | :--- |
| **ROC-AUC (`drop4h` / `drop12h` / `drop24h` / `upside24h`)** | **`0.7781`** / **`0.7217`** / **`0.6932`** / **`0.7855`** |
| **Calibration (`drop24h` 10-Bin ECE / Brier)** | **`0.0309`** / **`0.1921`** (`+10.73%` skill vs. base rate) |
| **3/3 Agreement Precision (`drop24h`)** | **`65.96%`** across `2,039` signals (vs. `31.34%` base rate) |
| **After-Slippage 24h PnL** | **`+0.2056%`** mean (`+0.0225` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70` |

Read the full plain-language guide and audit reports: [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) • [`GET /api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics).

---

## Product Overview

### 1. 3-Tab Seeker Mobile App (`apps/mobile`)

1. **Tab 1 — `Forecast` (`ForecastScreen.tsx`)**
   - **Wallet & Seeker Sheet + Portfolio Exit Radar (`WalletSeekerSheet.tsx`, `triageClient.ts`):** Connect via Mobile Wallet Adapter (MWA) or Seeker Connect, run Ed25519 SIWS + Seeker Genesis Token (`SGT`) verification, resolve `.skr` domains, switch `Mainnet / Devnet`, and triage every holding (`EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, `HOLD`) with net exit USD after Jupiter slippage.
   - **Quick Tokens & Custom Coins:** Switch `SOL`, `JUP`, `WIF`, `BONK`, add any token via `+ Add` (CoinGecko pool search + Camera/Gallery QR scanner) persisted in `AsyncStorage` (`customCoinsStorage.ts`), or browse `Radar` (`GET /api/radar/solana`).
   - **Android Share Intent:** Share any Solana token mint, Solana Pay URI, or DEX/Explorer URL (Pump.fun, DexScreener, Birdeye, Jupiter, Solscan) straight to Hindsight to open `Forecast` for that token.
   - **Exit Signal, Odds & House-Money Exit Ladder:** Clear signal (`Sell`, `Trim`, `Hold`, `Wait`), model agreement (`3/3` / `2/3` / `Mixed`), `4h / 12h / 24h` drop risk & `24h` upside probabilities, plus the **House-Money Exit Ladder & Slippage Clip-Splitter** (`packages/shared/src/exitLadder.ts`) showing exact initials-out sizing, round-trip alerts, and multi-clip exit splits.
   - **Interactive `Target` / `Stop` Chart (`DraggableTargetChart.tsx`):** Shaded green **`Target`** zone, shaded red **`Stop`** zone, live price marker, and draggable target rail.
   - **`Entry` Presets:** `-20%`, `Even`, `+50%`, `2x`, and custom `Entry` via `positionPlan()` in `@tapcheck/shared`.
   - **Market Checks:**
     1. **Historical Analogs:** Top-50 similar setups and per-token historical hit rate.
     2. **Jupiter `Est. Receive`:** Live `$1,000`, `$5,000`, and `$25,000` net receive quotes and slippage (`liquidityCliffRatio`).
     3. **Holder & LP Safety (CoinGecko Pro + RugCheck):** Top-10 holder concentration, LP lock/burn status, RugCheck flags, and Mint/Freeze authority checks.
     4. **Order Flow (DexScreener + CoinGecko):** `5m` vs. `1h` buy/sell pressure and Paid Boost detection.
   - **Execution & Auto-TP Limits (`PreTradeGuardSheet.tsx`, `triggerOrders.ts`):** Mainnet **`Sell`** (`Token -> USDC` or `Token -> SOL` with `25% / 50% / 100%` wallet sizing), non-custodial **Jupiter Limit Auto-TP** order create/list/cancel signed with Seed Vault / MWA, or `0-SOL` Devnet test, plus **`Alert`**.

2. **Tab 2 — `Track Record` (`TrackRecordScreen.tsx`)**
   - Live verified win rate, graded count, pending count, and total checks from `GET /api/predictions/track-record`.
   - Filter `All`, `Graded`, and `Pending` predictions with SHA-256 receipt hashes, entry price, `Target` / `Stop` levels, realized price, and `HIT` / `MISS` status.
   - **`Verify On-Chain` (Solana Memo):** Sign and broadcast a compact SHA-256 receipt via `@solana-program/memo` (`POST /api/predictions/record`) with a direct Solscan link, or tap any row to open its live `Forecast`.

3. **Tab 3 — `Alerts` (`WatchScreen.tsx`)**
   - Manage TP/SL price, liquidity, risk score, and proactive **`4h` Crash / `24h` Risk** (`drop_prob_4h`, `drop_prob_24h` `MODEL_RISK_ALERT`) push rules with `AlarmProgressRail`, Expo Push token registration (`POST /api/alerts/push-token`), and automatic 2-way sync to the Seeker Home Screen Widget.

### 2. Live Web App (`apps/web`)

- Hosted at [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) with a Cloudflare Workers Service Binding (`UPSTREAM_API -> tapcheck-proxy`) proxying `/api/*`, `/actions.json`, and `/health` same-origin.
- Features **Portfolio Exit Radar** (`PortfolioTriageSection.tsx` — scan any Solana wallet or `.skr` domain and copy 1-click Sell Blink links), the live exit check (`Sell / Trim / Hold / Wait`, `Target` / `Stop` SVG chart, `Entry` presets, Jupiter `$1k / $5k / $25k` `Est. Receive`, holder/LP safety, and `5m / 1h` flow), and the live **`Track Record`** table fed by `/api/predictions/track-record`.

### 3. Cloudflare Workers API & 5-Minute Cron (`apps/proxy`)

- Hono API router (`apps/proxy/src/routes/api.ts` + `apps/proxy/src/routes/triggerRoutes.ts`) backed by Cloudflare KV (`TAPCHECK_KV`) with stale-while-revalidate caching, per-IP rate limiting (`60 req/min/IP`), **Portfolio Exit Radar** (`GET /api/wallet/:addr/triage`), **Jupiter Trigger Auto-TP** (`POST /api/trade/trigger/create`, `GET /api/trade/trigger/orders`, `POST /api/trade/trigger/cancel`), and **Solana Actions / Blinks** (`GET /actions.json`, `GET|POST /api/actions/sell/:mint`).
- Scheduled cron (`crons = ["*/5 * * * *"]` in `apps/proxy/wrangler.toml`) runs `runScheduledMaintenance()` every 5 minutes to:
  1. Evaluate active alert rules and dispatch Expo Push notifications (`evaluateActiveAlertsAndPush`).
  2. Grade pending 4h/24h predictions against live spot prices (`gradePendingPredictions`).
  3. Lock scheduled benchmark predictions with deterministic SHA-256 receipts (`lockScheduledPredictions`).

---

## How CoinGecko API is Used

All CoinGecko Pro and Onchain calls run strictly server-side inside the Cloudflare Workers proxy (`apps/proxy/src/services/coingecko.ts`) with exponential backoff and KV caching. **Zero CoinGecko API keys or headers are bundled into the Android APK or web client.**

| Endpoint | Purpose in Hindsight |
| :--- | :--- |
| `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` (fallback: `/tokens/{mint}/pools?page=1` & `/tokens/{mint}`) | Token metadata, live USD price, decimals, and top liquidity pools sorted by reserve USD. |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Extended metadata, `gt_score`, and fallback mint/freeze authority flags. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168` | 7-day (`168h`) hourly OHLCV series feeding the 3-model ensemble, analog history, and `Target`/`Stop` chart (with GeckoTerminal & `/coins/{id}/market_chart?vs_currency=usd&days=1` fallbacks). |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=90` | 90-day daily OHLCV candles for closed-candle 30-day range positioning (`rangePos30d`). |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10` | Top-10 holder concentration (`top10Pct`) and per-holder breakdown (CoinGecko Pro). |
| `GET /onchain/networks/solana/tokens/{mint}/holders_chart?days=7` | 7-day holder count trajectory (CoinGecko Pro). |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Recent DEX buy/sell trade stream for pool order flow. |
| `GET /onchain/networks/solana/trending_pools?include=base_token&duration=24h` & `/new_pools?include=base_token` | Live Solana Radar (`GET /api/radar/solana`) surfacing trending & newly pooled Solana tokens. |
| `GET /onchain/search/pools?query={query}&network=solana` | Live token/pool search (`GET /api/tokens/search`) powering `+ Add`. |
| `GET /simple/token_price/solana?contract_addresses={mint}&vs_currencies=usd` | Fallback USD spot pricing when pool attributes omit token price. |
| **SOL & BTC Market Regime** (`getMarketRegime`) | `/onchain/networks/solana/tokens/{SOL}/pools?page=1`, `/pools/{solPool}/ohlcv/hour?limit=48`, `/coins/solana/market_chart?vs_currency=usd&days=2`, and `/coins/bitcoin/market_chart?vs_currency=usd&days=2` classify `RISK_ON` / `NEUTRAL` / `RISK_OFF` and provide SOL-relative return features. |
| **Wallet Holdings & PnL** (`getWalletHoldings`, `getWalletTriage`) | `/onchain/wallets/{wallet}/balances?networks=solana`, `/onchain/wallets/{wallet}/pnl?networks=solana`, and `/onchain/networks/solana/wallets/{wallet}/trades` load balances and realized PnL for **Portfolio Exit Radar**, **House-Money Exit Ladders**, and `25% / 50% / 100%` sell sizing. |

- **Strict Attribution:** Every mobile screen (`<CoinGeckoAttribution />` in `apps/mobile/src/components/CoinGeckoAttribution.tsx`), the web app (`LiveSellCheckHero.tsx`, `LiveTrackRecordSection.tsx`, `SiteFooter.tsx`), and the Android Home Screen Widget (`TapCheckWidget.tsx`) display clickable **`Data powered by CoinGecko`** and **`GeckoTerminal`** links.

---

## How Solana is Used

1. **Mobile Wallet Adapter (MWA) & Seeker Connect:** Built on `@solana/kit`, `@wallet-ui/react-native-kit`, and `@solana-mobile/seeker-connect-react-native` inside `apps/mobile/src/services/walletAdapter.ts`, supporting Seeker's built-in wallet / Seed Vault and MWA-compatible wallets across `mainnet-beta` and `devnet`.
2. **Ed25519 SIWS + Seeker Genesis Token (`SGT`) Verification:** `POST /api/seeker/nonce` issues single-use `300s` KV nonces; `POST /api/seeker/verify` verifies the Ed25519 Sign-In-With-Solana signature (`@solana/wallet-standard-util`), checks Mainnet SGT ownership (`@solana-mobile/skr-genesis-token`), binds `sgt_claim:<sgtMint>` in KV against Sybil reuse, and reads `SKR` balance.
3. **`.skr` Domain Resolution:** `@solana-mobile/skr-domain` (`apps/proxy/src/services/skrDomain.ts`) resolves `.skr` names live against Solana Mainnet RPC.
4. **Jupiter Mainnet `Sell`, Auto-TP Trigger Orders & Blinks:** `PreTradeGuardSheet.tsx` + `apps/proxy/src/services/jupiter.ts` inspect `Mint -> USDC` or `Mint -> SOL` quotes (`25%`, `50%`, `100%`, or custom amount), verify pre-trade price spread against CoinGecko spot (`deviationBps`) and price impact (`> 5%` guard), and build Mainnet swap transactions (`POST /api/trade/swap`). `jupiterTrigger.ts` + `triggerRoutes.ts` construct non-custodial Jupiter Trigger Auto-TP limit orders (`POST /api/trade/trigger/create`, `GET /api/trade/trigger/orders`, `POST /api/trade/trigger/cancel`), and `blinks.ts` exposes Solana Actions v2.2 (`/actions.json`, `/api/actions/sell/:mint`) with `X-Action-Version` and `X-Blockchain-Ids` headers — plus a `0-SOL` Devnet test memo.
5. **Solana Memo SHA-256 On-Chain Prediction Receipts:** Tab 2 (`Track Record`) formats `buildPredictionLockMemoText` (`Hindsight|v5|mint:<mint>|act:<action>|drop24:<pct>|sha:<16hex>|ts:<sec>`) via `@solana-program/memo` so users can seal any forecast receipt on-chain and link directly to Solscan.
6. **Android Share Intent & Seeker Home Screen Widget:** `expo-share-intent` parses Solana mints, Solana Pay URIs, and DEX/Explorer URLs straight into Tab 1 `Forecast`, while `react-native-android-widget` renders the `TapCheckWidget` on the Seeker launcher with live price, 24h sparkline, dashed `Target`/`Stop` line, and clickable `Data powered by CoinGecko` attribution.

---

## Monorepo Architecture & Zero-Secrets Configuration

```text
hindsight-seeker/
├── packages/shared/       # @tapcheck/shared: hybrid TS inference (exitEnsemble.ts), exitLadder.ts, portfolioTriage.ts, ensembleArtifacts.json, Zod schemas
├── apps/proxy/            # Cloudflare Workers + Hono API (CoinGecko Pro, RugCheck, DexScreener, Jupiter Swap/Trigger, Blinks, Triage, SIWS/SGT, 5m Cron)
├── apps/mobile/           # Seeker Android Expo/RN app (Forecast, Track Record, Alerts, DraggableTargetChart, PreTradeGuardSheet, Widget)
├── apps/web/              # Web app + same-origin Service Binding proxy (hindsight.tapcheck-proxy.workers.dev)
├── ml/                    # Offline Python pipeline (fetch_dataset.py, train_ensemble.py, benchmark_models.py) via .github/workflows/train-exit-model.yml
├── eval/                  # HOW_IT_WORKS.md, BACKTEST_REPORT.md & MODEL_CARD.md
├── dapp-store/            # Solana dApp Store config.yaml, PRIVACY.md, icon, banner & screenshots
└── scripts/               # verify_no_leaked_keys.mjs & verify_release_readiness.mjs (judge + zero-secrets + parity auditor)
```

### Zero-Secrets `.env.example` Architecture

- Root [`.env.example`](./.env.example) contains **zero real secrets**.
- Mobile builds only accept public values (`EXPO_PUBLIC_PROXY_URL`, `EXPO_PUBLIC_SOLANA_CLUSTER`).
- Sensitive keys (`COINGECKO_API_KEY`, `SOLANA_MAINNET_RPC_URL`, optional `BIRDEYE_API_KEY` / `SOLSCAN_API_KEY` / `CRYPTOPANIC_API_KEY`) live exclusively in Cloudflare Worker secrets (`wrangler secret put`) or gitignored `apps/proxy/.dev.vars`.
- Every CI build and verification run enforces `node scripts/verify_no_leaked_keys.mjs` (including `--apk` scanning of Hermes bytecode, DEX pools, `resources.arsc`, and `AndroidManifest.xml`).

---

## Local Setup, Testing & Release Verification

### 1. Install, Build & Run All Tests + Audits

```bash
npm ci
npm run build:shared
npm test
npm run typecheck
npm run lint
node scripts/verify_no_leaked_keys.mjs
node scripts/verify_release_readiness.mjs --live
```

### 2. Run Live Proxy Smoke Checks

```bash
node apps/proxy/scripts/smoke_live.mjs
```

### 3. Sideload the Android Release APK (`hindsight-v5.0.0-apk`)

1. Download the `hindsight-v5.0.0-apk` artifact from the latest GitHub Actions run of [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml) and unzip `app-release.apk`.
2. Connect your Seeker device (or Android emulator) with USB debugging enabled and install:

```bash
adb install -r app-release.apk
```
