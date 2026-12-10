# Hindsight `v5.0.0` — Profit-First Solana Exit Intelligence for Seeker

> **Built for Solana Seeker & CoinGecko Long Tail (`v5.0.0`, `versionCode: 13`): answers *"Should I sell or hold right now, at what exact TP1/SL price, how much net `$1k / $5k / $25k` cash do I keep on Jupiter, and why should I trust this number?"* — powered by CoinGecko Pro & Onchain data, a `< 15ms` pure-TypeScript 3-Model Quant Ensemble on Cloudflare Workers, and a 5-minute auto-graded SHA-256 prediction ledger.**

---

## Live Deployment & Verification Links

| Surface | URL / Reference |
| :--- | :--- |
| **Live Web Showcase (Cloudflare Workers)** | [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) |
| **Live API Proxy (Cloudflare Workers)** | [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health)) |
| **Live Model Metrics Endpoint** | [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) |
| **Live Track Record Ledger** | [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) |
| **Android Release APK (GitHub Actions)** | Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml) |
| **Judge 3-Minute Checklist** | [`JUDGES.md`](./JUDGES.md) |
| **Model Backtest & Card (Source of Truth)** | [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) |
| **dApp Store Config & Privacy Policy** | [`dapp-store/config.yaml`](./dapp-store/config.yaml) • [`dapp-store/PRIVACY.md`](./dapp-store/PRIVACY.md) |

### Media & Demo Assets

| Asset | Status / Location |
| :--- | :--- |
| **Demo Video (`<= 3 min`)** | `[Demo Video URL — add YouTube / Loom / X walkthrough link]` |
| **dApp Store Banner & Icon** | [`dapp-store/assets/banner-1200x600.png`](./dapp-store/assets/banner-1200x600.png) • [`dapp-store/assets/icon-512x512.png`](./dapp-store/assets/icon-512x512.png) |
| **App Screenshots** | [`dapp-store/assets/screenshots/`](./dapp-store/assets/screenshots/) |

---

## Why Hindsight (Seeker Track Differentiation)

Compared against Solana Seeker mobile track peers (`sellby`, `trenchr`, `tailcheck`, `fairmark`), Hindsight focuses exclusively on **verifiable exit timing and net cash protection**:

- **Real Out-of-Sample Quant Modeling (Never LLM Guessing):** Combines a PyTorch `1D-CNN + ResMLP`, `LightGBM`, and `Top-50 Historical Analog k-NN` in pure TypeScript (`< 15ms` on Cloudflare Workers) trained on strictly chronological splits with `>= 24h` purge gaps and zero lookahead.
- **Net Jupiter Exit Cash (`$1k / $5k / $25k`) + True Mainnet Safe Sell:** Shows exact multi-size exit slippage (`liquidityCliffRatio`) before selling `Token -> USDC` or `Token -> SOL` (`25% / 50% / 100%` wallet sizing) with pre-trade spread/impact protection.
- **5-Minute SHA-256 Track Record + Solana Memo Proof:** Every forecast locks a timestamped SHA-256 receipt graded automatically every 5 minutes against CoinGecko spot prices, with optional on-chain Solana Memo sealing.
- **Full Native Seeker Stack:** MWA + Seeker Connect, Ed25519 SIWS + Seeker Genesis Token (`SGT`) anti-Sybil verification, `.skr` domain resolution, Android Share Intent, Expo Push TP/SL alerts, and an Android Home Screen Widget.

---

## Product Overview

Hindsight answers one question cleanly before you click sell or hold: **what are the calibrated odds this token drops or runs over the next `4h / 12h / 24h`, where are the Take-Profit and Stop-Loss zones, and how much cash do you keep if you exit right now?**

### 1. 3-Tab Seeker Mobile App (`apps/mobile`)

1. **Tab 1 — `Forecast` (`ForecastScreen.tsx`)**
   - **Header & Wallet/Seeker Sheet:** Clean `Hindsight` header with a top-right Wallet & Seeker pill (`WalletSeekerSheet.tsx`) for Mobile Wallet Adapter (MWA), Seeker Connect, Ed25519 SIWS + Seeker Genesis Token (`SGT`) verification, `.skr` domain resolution, `Mainnet / Devnet` cluster switching, and wallet holdings preview.
   - **Quick Token Strip & Persisted Custom Coins:** Tap `SOL`, `JUP`, `WIF`, `BONK`, or add any token via `+ Any Coin` (live CoinGecko pool search + Camera/Gallery QR scanner) persisted in `AsyncStorage` (`customCoinsStorage.ts`), or browse `Radar` (`GET /api/radar/solana`).
   - **Android Share Intent:** Share any Solana token mint, Solana Pay URI, or DEX/Explorer URL (Pump.fun, DexScreener, Birdeye, Jupiter, Solscan) straight to Hindsight to open `Forecast` for that token immediately.
   - **Neural Ensemble Exit Card:** Action Pill (`TAKE PROFIT`, `SCALE OUT`, `HOLD`, `STOP-LOSS RISK`, `WAIT — NO EDGE`), Model Agreement badge (`3/3` / `2/3` / `Mixed`), `4h / 12h / 24h` drop risk & `24h` upside probabilities, and plain-English guidance.
   - **Interactive TP/SL Chart (`DraggableTargetChart.tsx`):** Shaded green **Take-Profit Zone (`TP1 – TP2`)**, shaded red **Stop-Loss Zone (`SL`)**, pulsing **Live Price** radar dot (`● Live Price · ○ Drag Target`), and 2-way draggable target rail.
   - **1-Tap Position Plan:** Instant presets (`-20%`, `Even`, `+50%`, `2x`, `Custom Entry`) powered by `positionPlan()` in `@tapcheck/shared`.
   - **4 Proof Tiles:**
     1. **Historical Analogs & Per-Token Hit Rate:** Top-50 similar setups + zero-lookahead 4h-step causal hit rate (`runTokenCausalProof`).
     2. **Exit Reality (Jupiter):** Multi-size quote slippage across `$1,000`, `$5,000`, and `$25,000` exits (`liquidityCliffRatio`).
     3. **Safety & Whales (CoinGecko Pro + RugCheck):** Top-10 holder concentration, LP lock/burn status, RugCheck risk flags, and Mint/Freeze authority checks.
     4. **Live Flow (DexScreener + CoinGecko):** `5m` vs. `1h` buy/sell pressure and Paid Boost detection.
   - **Execution:** **`Sell Now (Jupiter Guard)`** (`PreTradeGuardSheet.tsx`) for True Mainnet Safe Sells (`Token -> USDC` or `Token -> SOL` with `25% / 50% / 100%` wallet sizing) or `Devnet Proof Test (0 SOL)`, plus **`Set TP/SL Push Alert`**.

2. **Tab 2 — `Track Record` (`TrackRecordScreen.tsx`)**
   - Displays live verified win rate, graded count, active tracked count, and total checks from `GET /api/predictions/track-record`.
   - Filter between `All`, `Graded`, and `Pending` predictions with SHA-256 forecast receipt hashes, entry spot price, TP/SL targets, realized price, and `HIT` / `MISS` outcomes.
   - **Lock On-Chain (Solana Memo):** Sign and broadcast a compact SHA-256 receipt via `@solana-program/memo` (`POST /api/predictions/record`) with a direct Solscan link, or tap any row to inspect its live `Forecast`.

3. **Tab 3 — `Alerts` (`WatchScreen.tsx`)**
   - Manage TP/SL price, liquidity, and risk alerts with `AlarmProgressRail`, Expo Push token registration (`POST /api/alerts/push-token`), and automatic 2-way sync to the Seeker Home Screen Widget.

### 2. Live Web Showcase (`apps/web`)

- Hosted at [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) with a Cloudflare Workers Service Binding (`UPSTREAM_API -> tapcheck-proxy`) proxying `/api/*` and `/health` same-origin.
- Features an interactive **Live Sell Check Hero** (live 3-model ensemble forecast, shaded TP1–TP2 / SL SVG chart, 1-tap Position Plan, and 4 Proof Tiles) plus a **Live Track Record** ledger fed by `/api/predictions/track-record`.

### 3. Cloudflare Workers API & 5-Minute Cron (`apps/proxy`)

- Hono API router (`apps/proxy/src/routes/api.ts`) backed by Cloudflare KV (`TAPCHECK_KV`) with stale-while-revalidate caching and per-IP rate limiting (`60 req/min/IP`).
- Scheduled cron (`crons = ["*/5 * * * *"]` in `apps/proxy/wrangler.toml`) executes `runScheduledMaintenance()` every 5 minutes to:
  1. Evaluate active alert rules and dispatch Expo Push notifications (`evaluateActiveAlertsAndPush`).
  2. Grade pending 4h/24h predictions against live spot prices (`gradePendingPredictions`).
  3. Lock scheduled benchmark predictions with deterministic SHA-256 receipts (`lockScheduledPredictions`).

---

## How CoinGecko API is Used

All CoinGecko Pro and Onchain calls execute strictly server-side inside the Cloudflare Workers proxy (`apps/proxy/src/services/coingecko.ts`) with exponential backoff + KV caching. **Zero CoinGecko API keys or headers are ever bundled into the Android APK or web client.**

| Endpoint | Purpose in Hindsight |
| :--- | :--- |
| `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` (fallback: `/tokens/{mint}/pools?page=1` & `/tokens/{mint}`) | Token metadata, live USD price, decimals, and top liquidity pools sorted by reserve USD. |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Extended metadata, `gt_score`, and fallback mint/freeze authority flags. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168` | 7-day (`168h`) hourly OHLCV series feeding the 3-Model Quant Ensemble, causal proof, and interactive chart (with GeckoTerminal & `/coins/{id}/market_chart?vs_currency=usd&days=1` fallbacks). |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=90` | 90-day daily OHLCV candles for closed-candle 30-day range positioning (`rangePos30d`). |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10` | Top-10 holder concentration (`top10Pct`) and per-holder breakdown (CoinGecko Pro). |
| `GET /onchain/networks/solana/tokens/{mint}/holders_chart?days=7` | 7-day holder count trajectory (CoinGecko Pro). |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Recent DEX buy/sell trade stream for pool orderflow context. |
| `GET /onchain/networks/solana/trending_pools?include=base_token&duration=24h` & `/new_pools?include=base_token` | Live Solana Radar (`GET /api/radar/solana`) surfacing trending & newly pooled Solana tokens. |
| `GET /onchain/search/pools?query={query}&network=solana` | Live token/pool search (`GET /api/tokens/search`) powering `+ Any Coin`. |
| `GET /simple/token_price/solana?contract_addresses={mint}&vs_currencies=usd` | Fallback USD spot pricing when pool attributes omit token price. |
| **SOL & BTC Market Regime** (`getMarketRegime`) | `/onchain/networks/solana/tokens/{SOL}/pools?page=1`, `/pools/{solPool}/ohlcv/hour?limit=48`, `/coins/solana/market_chart?vs_currency=usd&days=2`, and `/coins/bitcoin/market_chart?vs_currency=usd&days=2` classify `RISK_ON` / `NEUTRAL` / `RISK_OFF` and provide SOL relative return features. |
| **Wallet Holdings & PnL Endpoints** (`getWalletShield`) | `/onchain/wallets/{wallet}/balances?networks=solana`, `/onchain/wallets/{wallet}/pnl?networks=solana`, and `/onchain/networks/solana/wallets/{wallet}/trades` power wallet holdings inspection and token balance loading for `25% / 50% / 100%` sell sizing. |

- **Strict Attribution:** Every mobile screen (`<CoinGeckoAttribution />` in `apps/mobile/src/components/CoinGeckoAttribution.tsx`), the web showcase (`LiveSellCheckHero.tsx`, `LiveTrackRecordSection.tsx`, `SiteFooter.tsx`), and the Android Home Screen Widget (`TapCheckWidget.tsx`) display clickable **`Data powered by CoinGecko`** and **`GeckoTerminal`** links.

---

## How Solana is Used

1. **Mobile Wallet Adapter (MWA) & Seeker Connect:** Built on `@solana/kit`, `@wallet-ui/react-native-kit`, and `@solana-mobile/seeker-connect-react-native` inside `apps/mobile/src/services/walletAdapter.ts`, supporting Seeker's built-in wallet / Seed Vault and MWA-compatible wallets across `mainnet-beta` and `devnet`.
2. **Ed25519 SIWS + Seeker Genesis Token (`SGT`) Verification:** `POST /api/seeker/nonce` issues single-use `300s` KV nonces; `POST /api/seeker/verify` verifies the Ed25519 Sign-In-With-Solana signature (`@solana/wallet-standard-util`), checks Mainnet SGT ownership (`@solana-mobile/skr-genesis-token`), binds `sgt_claim:<sgtMint>` in KV against Sybil reuse, and reads `SKR` balance.
3. **`.skr` Domain Resolution:** `@solana-mobile/skr-domain` (`apps/proxy/src/services/skrDomain.ts`) resolves `.skr` names live against Solana Mainnet RPC.
4. **Jupiter Mainnet Safe Sell (`Token -> USDC / SOL`):** `PreTradeGuardSheet.tsx` + `apps/proxy/src/services/jupiter.ts` inspect `Mint -> USDC` or `Mint -> SOL` quotes (`25%`, `50%`, `100%`, or custom amount), verify pre-trade price spread against CoinGecko spot (`deviationBps`) and price impact (`> 5%` guard), and build the Mainnet swap transaction (`POST /api/trade/swap`) for wallet signing — plus a `Devnet Proof Test (0 SOL)` attestation option.
5. **Solana Memo SHA-256 On-Chain Prediction Receipts:** Tab 2 (`Track Record`) formats `buildPredictionLockMemoText` (`Hindsight|v5|mint:<mint>|act:<action>|drop24:<pct>|sha:<16hex>|ts:<sec>`) via `@solana-program/memo` so users can seal any prediction forecast on-chain and link directly to Solscan.
6. **Android Share Intent & Seeker Home Screen Widget:** `expo-share-intent` parses Solana mints, Solana Pay URIs, and DEX/Explorer URLs straight into Tab 1 `Forecast`, while `react-native-android-widget` renders the Sunlit Porcelain (`#FAFBFD`) `TapCheckWidget` on the Seeker launcher with live price, 24h sparkline, dashed TP/SL target line, and clickable `Data powered by CoinGecko` attribution.

---

## How the 3-Model Quant Ensemble & Verification Work

Runtime inference runs deterministically in pure TypeScript (`packages/shared/src/exitEnsemble.ts`) using pre-trained weights in [`packages/shared/src/model/ensembleArtifacts.json`](./packages/shared/src/model/ensembleArtifacts.json) in **`< 15ms`** inside Cloudflare Workers:

- **Model A — PyTorch 1D-CNN + ResMLP:** `Conv1d -> Conv1d -> GlobalAvg/MaxPool` over normalized OHLCV + SOL-relative sequences fused with tabular `ResBlock` features.
- **Model B — LightGBM:** `6` gradient-boosted tree heads (`drop4h`, `drop12h`, `drop24h`, `upside24h`, `optTp24h`, `optSl24h`) exported as flat preorder node arrays.
- **Model C — Top-50 Historical Analog k-NN:** Stratified real Train market states quantized to `int8`, retrieving the Top-50 cosine-similar historical setups.
- **Meta-Stacker & Calibration:** Fitted strictly on the Validation split with `>= 24h` purge gaps before both Validation and Untouched Test boundaries.
- **Hard RugCheck Safety Cap:** Deterministically caps `upsideProb24hPct <= 25%` and floors `dropProb24hPct >= 65%` when RugCheck reports `criticalRiskFlag`, `insiderRiskFlag`, or unlocked LP `< 10%` (unless deep liquidity `>= $500k` with low RugCheck score or burned LP).

### Live Verification & Out-of-Sample Proof (Source of Truth)

To guarantee **zero stale or fabricated numbers**, all out-of-sample metrics live in three synchronized sources verified automatically by `node scripts/verify_release_readiness.mjs`:

1. **Out-of-Sample Backtest Report:** [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) (Train / Validation / Untouched Test purged walk-forward split, ROC-AUC across `drop4h / drop12h / drop24h / upside24h`, Brier & 10-bin ECE calibration, 3/3 agreement precision, and after-slippage 24h simulated PnL).
2. **Model Card & Causality Guarantees:** [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md).
3. **Live Shipped Endpoint:** [`GET /api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) serves `datasetStats` and `testMetrics` straight from the bundled `ensembleArtifacts.json`.

---

## Monorepo Architecture & Zero-Secrets Configuration

```text
hindsight-seeker/
├── packages/shared/       # @tapcheck/shared: 3-model TS inference (exitEnsemble.ts), ensembleArtifacts.json, positionPlan, Zod schemas
├── apps/proxy/            # Cloudflare Workers + Hono API (CoinGecko Pro, RugCheck, DexScreener, Jupiter, SIWS/SGT, 5m Cron)
├── apps/mobile/           # Seeker Android Expo/RN app (Forecast, Track Record, Alerts, DraggableTargetChart, PreTradeGuardSheet, Widget)
├── apps/web/              # Web Showcase + same-origin Service Binding proxy (hindsight.tapcheck-proxy.workers.dev)
├── ml/                    # Offline Python pipeline (fetch_dataset.py, train_ensemble.py) via .github/workflows/train-exit-model.yml
├── eval/                  # BACKTEST_REPORT.md & MODEL_CARD.md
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
