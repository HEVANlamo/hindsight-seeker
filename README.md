# Hindsight `v5.0.0` — Calm, Profit-First Exit Timing for Solana Seeker

> **Know what to do with your money in 2 seconds.** Open Hindsight on Web or Seeker to see a single clear verdict (**`Sell`**, **`Trim`**, **`Hold`**, or **`Wait`**), your **`Target`** and **`Stop`** levels, and real net exit cash after Jupiter slippage — while deeper specialist votes, historical analogs, and live API proofs stay neatly tucked behind progressive disclosure for judges.

---

## Live Links & Artifacts

| Surface | URL / Reference |
| :--- | :--- |
| **Live Web App (Cloudflare Workers)** | [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) |
| **Live API Proxy (Cloudflare Workers)** | [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health)) |
| **Live Model Metrics & Track Record** | [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) |
| **Solana Actions / Blinks Manifest** | [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) • `/api/actions/sell/:mint` |
| **Android Release APK (`v5.0.0`, `versionCode: 13`)** | Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml) |
| **Judge 3-Minute Checklist** | [`JUDGES.md`](./JUDGES.md) |
| **Model Walkthrough, Backtest & Card** | [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) |
| **dApp Store Config & Privacy Policy** | [`dapp-store/config.yaml`](./dapp-store/config.yaml) • [`dapp-store/PRIVACY.md`](./dapp-store/PRIVACY.md) |

---

## What It Does for a Solana Trader

1. **2-Second Profit-First Decision:** Every token screen leads with the action (**`Sell` / `Trim` / `Hold` / `Wait`**), interactive **`Target` (green)** and **`Stop` (red)** chart zones, **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`, custom), and real Jupiter net receive cash (`$1k / $5k / $25k`) — zero wall-of-numbers clutter.
2. **Dust-Free Portfolio Exit Radar (`GET /api/wallet/:addr/triage`):** Scan any Solana wallet or `.skr` domain to rank real positions (`>= $5`, excluding dust) into `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD`, with total at-risk USD and net exit USD after Jupiter slippage.
3. **House-Money Exit Ladder & Clip-Splitter (`packages/shared/src/exitLadder.ts`):** Exact initials-out sizing to recover cost basis and split exits across Jupiter depth curves (`liquidityCliffRatio`).
4. **Sleep-Safe Auto-TP & Guarded Mainnet Sell (`/api/trade/trigger/*`, `/api/trade/swap`):** Place or cancel non-custodial **Jupiter Trigger** Auto-TP limit orders signed directly with Seed Vault / MWA, execute guarded immediate sells (`Token -> USDC` or `Token -> SOL` at `25% / 50% / 100%`), or share 1-click **Solana Actions v2.2 Blinks** (`/actions.json`, `/api/actions/sell/:mint`).
5. **Proactive Model-Risk Push Alerts & Seeker Home Widget:** Background `4h` crash (`drop_prob_4h`) and `24h` drop risk (`drop_prob_24h`) alerts plus TP/SL price triggers evaluated every 5 minutes via Cloudflare Cron & Expo Push, synced 2-way with the Seeker launcher widget.
6. **Public 5-Minute SHA-256 Track Record:** Every benchmark forecast is hashed with SHA-256, auto-graded against live CoinGecko spot prices every 5 minutes, and optionally sealed on-chain via Solana Memo (`@solana-program/memo`).

---

## Verified Out-of-Sample Model (`< 15ms` TypeScript Inference)

Three complementary model families (`1D-CNN + ResMLP`, `LightGBM + XGBoost` with multi-head `XGBoost` folded across `drop4h`, `drop12h`, `drop24h`, and `optSl24h`, and `Top-100 Historical Analogs` over `1,600` quantized Train states) run in `< 15ms` pure TypeScript (`packages/shared/src/model/ensembleArtifacts.json`, `1,019,470` bytes / `0.972 MB`), backed by a deterministic RugCheck safety override (`upside <= 25%`, `drop24h >= 65%` on critical flags or `< 10%` locked LP).

Evaluated on `94` Solana pools (`174,582` hourly states: `118,784` Train / `25,844` Val / `25,783` untouched Test) with strict `24h` purge gaps before both Validation and Test (`eval/BACKTEST_REPORT.md`):

| Metric | Untouched Test Result |
| :--- | :--- |
| **ROC-AUC (`drop4h` / `drop12h` / `drop24h` / `upside24h`)** | **`0.7781`** / **`0.7217`** / **`0.6932`** / **`0.7855`** |
| **Calibration (`drop24h` 10-Bin ECE / Brier)** | **`0.0309`** / **`0.1921`** (`+10.73%` skill vs. base rate) |
| **3/3 Agreement Precision (`drop24h`)** | **`65.96%`** across `2,039` signals (vs. `31.34%` base rate) |
| **After-Slippage 24h PnL** | **`+0.2056%`** mean (`+0.0225` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70` |

---

## How CoinGecko & Solana Are Used

- **CoinGecko Pro & Onchain (Server-Side Only):** `apps/proxy/src/services/coingecko.ts` calls `/onchain/networks/solana/tokens/{mint}` (pools, info, top 10 holders, 7d holders chart), `/pools/{pool}/ohlcv/hour?limit=168`, `/ohlcv/day?limit=90`, `/pools/{pool}/trades`, `/trending_pools`, `/new_pools`, `/onchain/search/pools`, `/simple/token_price/solana`, `/coins/{solana,bitcoin}/market_chart`, and `/onchain/wallets/{wallet}/{balances,pnl,trades}`. Zero keys ship in the APK or web client; every surface renders clickable **`Data powered by CoinGecko`** and **`GeckoTerminal`** links.
- **Solana Seeker Native:** MWA & Seeker Connect (`@solana/kit`, `@wallet-ui/react-native-kit`, `@solana-mobile/seeker-connect-react-native`), Ed25519 SIWS + Mainnet Seeker Genesis Token (`SGT`) anti-Sybil verification (`@solana-mobile/skr-genesis-token`), `.skr` domain resolution (`@solana-mobile/skr-domain`), Jupiter Swap & Trigger Auto-TP limit orders, Solana Actions v2.2 Blinks, Solana Memo SHA-256 receipts (`@solana-program/memo`), Android Share Intent, and `TapCheckWidget` home widget.

---

## Monorepo Layout & Zero-Secrets Architecture

```text
hindsight-seeker/
├── packages/shared/       # @tapcheck/shared: TS inference (exitEnsemble.ts), exitLadder.ts, portfolioTriage.ts, ensembleArtifacts.json
├── apps/proxy/            # Cloudflare Workers + Hono API (CoinGecko Pro, RugCheck, DexScreener, Jupiter Swap/Trigger, Blinks, 5m Cron)
├── apps/mobile/           # Seeker Android Expo/RN app (Forecast, Track Record, Alerts, Widget)
├── apps/web/              # Web app + same-origin Service Binding proxy (hindsight.tapcheck-proxy.workers.dev)
├── ml/                    # Offline Python pipeline (fetch_dataset.py, train_ensemble.py, benchmark_models.py)
├── eval/                  # HOW_IT_WORKS.md, BACKTEST_REPORT.md & MODEL_CARD.md
├── dapp-store/            # Solana dApp Store config.yaml, PRIVACY.md, icon, banner & screenshots
└── scripts/               # verify_no_leaked_keys.mjs & verify_release_readiness.mjs
```

- Root [`.env.example`](./.env.example) has **zero secrets**; mobile builds only accept `EXPO_PUBLIC_PROXY_URL` and `EXPO_PUBLIC_SOLANA_CLUSTER`.
- Secrets (`COINGECKO_API_KEY`, `SOLANA_MAINNET_RPC_URL`, optional `BIRDEYE_API_KEY` / `SOLSCAN_API_KEY` / `CRYPTOPANIC_API_KEY`) live only in Cloudflare Worker secrets or gitignored `apps/proxy/.dev.vars`.

---

## Local Verification & Sideloading

```bash
npm ci
npm run build:shared
npm test
npm run typecheck
npm run lint
npm run build --workspace=@tapcheck/web
node scripts/verify_no_leaked_keys.mjs
node scripts/verify_release_readiness.mjs --live
node apps/proxy/scripts/smoke_live.mjs
```

To sideload on Seeker / Android, download the **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, verify `node scripts/verify_no_leaked_keys.mjs --apk app-release.apk`, and run `adb install -r app-release.apk`.
