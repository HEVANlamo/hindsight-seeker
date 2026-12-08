# TapCheck — Engineering Blueprint (`Long Tail: Seeker Mobile Apps with Coingecko Data`)

> Authoritative specification for autonomous execution inside `C:\Users\hehee\Projects\tapcheck-seeker`. All facts, URLs, and SDKs below are verified.

---

## 1. Hackathon Target & Official Resources

- **Track:** `Long Tail: Seeker Mobile Apps with Coingecko Data`
- **Listing:** `https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data`
- **Submission Deadline:** `2026-12-15T23:59:59Z` (target ship: `2026-12-14`)
- **Free CoinGecko Analyst API Key Form:** `https://tally.so/r/4arjxO` (closes `2026-12-12T23:59:59Z`; 500k calls, 500 RPM until Dec 31)
- **Prizes:** 1st `$3,000 USDC + 3 Seekers + 1y Analyst Plan`; 2nd `$2,000 USDC + 2 Seekers + 1y Analyst`; 3rd `$1,250 USDC + 1 Seeker + 1y Analyst`; 4th–5th `1 Seeker + 6m Analyst`
- **Official Docs & Kits:**
  - Builder Kit: `https://faint-thicket-5vqq.here.now/`
  - Attribution Guide: `https://brand.coingecko.com/resources/attribution-guide`
  - Solana Mobile Templates: `https://templates.solanamobile.com`
  - Seeker Connect Docs: `https://docs.solanamobile.com/solana-mobile-stack/seeker-connect`
  - Fake Wallet APK (MWA testing): `https://github.com/solana-mobile/mobile-wallet-adapter/releases`
  - dApp Store Publishing: `https://docs.solanamobile.com/dapp-store/intro`

---

## 2. Product Thesis & Winning Differentiation

- **Product Name:** **`TapCheck`** (no "Solana"/"Seeker" brand prefixes per dApp Store rules).
- **Why this wins 1st Place:** Past Solana Mobile winners (*Sprouts*, *Vanna*, *Glyf* in *CLOCK IN* Nov 2026) won via **one sharp OS-native superpower**, not a 5-tab portfolio clone (90+ portfolio apps already exist on dApp Store).
- **Core Loop (Phone-Only Superpower):** User sees a Solana CA or link (`dexscreener`, `birdeye`, `pump.fun`, `solscan`, `solana:` Pay URI) in Telegram/X/Discord → taps **Android Share → `TapCheck`** (or scans **Camera QR** / Gallery QR) → instant **Traffic-Light Risk X-Ray Card (< 2s)** + tiered **Haptic feedback** + **Pre-Trade Price Guard** + 1-tap **Seeker Connect / MWA sign** + 1-tap **Pin to Android Home-Screen Widget**.
- **Toolchain (Verified Local Windows Environment):** `Node.js v26.14.0`, `npm 11.21.3`, `eas-cli 28.2.0` (EAS Cloud Build for APKs; no local Android Studio/JDK), `wrangler 4.171.0` (Cloudflare Workers free edge HTTPS proxy; no server sleep), and 8 installed official skills (`solana-mobile-skills` + `coingecko`).

---

## 3. Four Non-Negotiable Anti-Disqualification Rules

1. **Official Native Android Scaffold Only:** Scaffold `apps/mobile` via `npx solana-mobile@latest create` (Expo/RN TypeScript Custom Dev Build). NEVER use Expo Go, PWA, WebView, or Bubblewrap.
2. **Zero Secrets in Mobile App, Git, or APK:** `COINGECKO_API_KEY` and `SOLANA_MAINNET_RPC_URL` MUST live ONLY in Cloudflare Worker secrets (`apps/proxy`) and gitignored `.dev.vars`. `apps/mobile` may ONLY use `EXPO_PUBLIC_PROXY_URL` and `EXPO_PUBLIC_SOLANA_CLUSTER`. Must pass `scripts/verify_no_leaked_keys.mjs --apk <path>` unpacking and scanning `index.android.bundle`, `classes*.dex`, `res/`, and `assets/`.
3. **Mandatory CoinGecko & GeckoTerminal Attribution:** Shared `<CoinGeckoAttribution />` component (`>= 10sp`, crisp contrast, clickable links to `https://www.coingecko.com/en/api` and `https://www.geckoterminal.com`) rendered on **every** market/wallet data screen and inside `TapCheckWidget`.
4. **100% Live Data & Zero-Crash Error Handling:** Never fabricate or hardcode fake metrics. Gracefully handle offline state, HTTP 429 rate-limits, unknown/unpooled mints, empty wallets, MWA user cancellation, and denied camera permissions with clean retry UX.

---

## 4. Monorepo Architecture (`C:\Users\hehee\Projects\tapcheck-seeker`)

```text
tapcheck-seeker/
├── PLAN.md
├── PROMPTS.md
├── package.json                       # npm workspaces
├── packages/shared/
│   ├── src/
│   │   ├── schemas.ts                 # Zod contracts + Base58/URL/SolanaPay mint extractor
│   │   ├── riskScore.ts               # Deterministic computePocketRiskScore() (0-100, 5 factors)
│   │   └── index.ts
│   └── test/                          # 100% deterministic unit tests
├── apps/proxy/                        # Cloudflare Workers + Hono + TypeScript
│   ├── wrangler.toml
│   ├── .env.example
│   ├── src/
│   │   ├── index.ts
│   │   ├── routes/api.ts              # /health, /api/token/:mint/audit, /api/wallet/:addr/shield, /api/trade/guard, /api/seeker/verify
│   │   └── services/
│   │       ├── coingecko.ts           # 7 Analyst Onchain endpoints + TTL cache + 429 backoff + Pro/Demo fallback
│   │       ├── jupiter.ts             # Quote lookup for Pre-Trade Price Guard
│   │       └── seeker.ts              # Ed25519 SIWS + @solana-mobile/skr-genesis-token + @solana/kit + SKR balance + anti-sybil sgtMint KV
│   ├── scripts/smoke_live.mjs
│   └── test/
├── apps/mobile/                       # Scaffolded via `npx solana-mobile@latest create`
│   ├── app.config.ts                  # expo-camera, expo-share-intent, react-native-android-widget, expo-notifications
│   ├── eas.json                       # development (dev-client apk), preview (apk), production
│   ├── .env.example                   # EXPO_PUBLIC_PROXY_URL, EXPO_PUBLIC_SOLANA_CLUSTER
│   └── src/
│       ├── screens/
│       │   ├── XRayScreen.tsx         # Tab 1: Share/QR/Gallery/Paste/3 Real Samples -> Risk Card + Charts + Guard + Sign
│       │   ├── WalletShieldScreen.tsx # Tab 2: Seeker Connect / MWA + SIWS + Wallet PnL + SGT/SKR Badge + Tx History
│       │   └── AlertsScreen.tsx       # Tab 3: Price/Liquidity Alerts (3 free, unlimited w/ SGT/SKR) + Push Deep-Link
│       ├── components/                # CoinGeckoAttribution, RiskBreakdownCard, MiniOhlcvChart, PreTradeGuardSheet
│       ├── services/                  # walletAdapter.ts, solanaTx.ts, apiClient.ts
│       └── widget/
│           ├── TapCheckWidget.tsx     # MUST start with `'use no memo';` (React Compiler compatibility)
│           └── widgetTaskHandler.ts
├── dapp-store/                        # config.yaml, PRIVACY.md, assets/ (512x512 icon, 1200x600 banner, screenshots)
└── scripts/
    └── verify_no_leaked_keys.mjs      # Scans repo + unzips .apk to verify zero leaked secrets
```

---

## 5. Technical Contracts

### 5.1. `packages/shared`
- **`extractSolanaMintFromInput(raw)`:** Extracts valid Base58 Solana mints (`[1-9A-HJ-NP-Za-km-z]{32,44}`) from raw strings, Telegram/X text snippets, `dexscreener.com/solana/...`, `birdeye.so/token/...`, `pump.fun/coin/...`, `solscan.io/token/...`, `jup.ag/...`, and `solana:<addr>?spl-token=<mint>`.
- **`computePocketRiskScore(input)` (`0–100`, `100` = safest):**
  1. **Liquidity Depth (`25 pts`):** Primary pool USD reserve (`<$10k` DANGER, `$10k–$100k` WARN, `>=$100k` SAFE).
  2. **Top-10 Holder Concentration (`25 pts`):** From `/top_holders` (`>65%` DANGER, `35–65%` WARN, `<35%` SAFE).
  3. **Token Security & Authority (`20 pts`):** Mint/freeze authority status & GT score from `/info` + RPC.
  4. **Pool Age & 1h Sell Pressure (`15 pts`):** Pool age (`<24h` flagged) + `h1` sell/buy ratio from `/pools` & `/trades`.
  5. **Market Integrity / Spread (`15 pts`):** Jupiter vs. CoinGecko onchain price deviation (bps) + 24h volatility flags.
  - Every factor outputs `{ score, maxScore, status: 'SAFE'|'WARN'|'DANGER', rawMetric, explanation }`.

### 5.2. `apps/proxy` (7 CoinGecko Analyst Onchain Endpoints)
Base URL: `https://pro-api.coingecko.com/api/v3` (`x-cg-pro-api-key: env.COINGECKO_API_KEY`), with clean fallback to `https://api.coingecko.com/api/v3` if pro key is unset during early dev:
1. `GET /onchain/networks/solana/tokens/{address}`
2. `GET /onchain/networks/solana/tokens/{address}/info`
3. `GET /onchain/networks/solana/tokens/{address}/top_holders?holders=10`
4. `GET /onchain/networks/solana/tokens/{address}/holders_chart`
5. `GET /onchain/networks/solana/tokens/{address}/pools` (+ `/pools/{pool_address}/ohlcv/hour` + `/pools/{pool_address}/trades`)
6. `GET /onchain/wallets/{address}/balances`
7. `GET /onchain/wallets/{address}/pnl` & `GET /onchain/networks/solana/wallets/{address}/trades`

**Server-Side Seeker Verification (`POST /api/seeker/verify`):**
1. Verify Ed25519 **SIWS** signature.
2. Call `getSeekerGenesisTokens(rpc, address(walletAddress))` via `@solana-mobile/skr-genesis-token` + `@solana/kit` on Mainnet RPC + check `SKR` token balance.
3. Track `sgtMint` in Workers KV (anti-sybil: prevent reusing one SGT across multiple wallets for Pro tier claims).

### 5.3. `apps/mobile` Key Flows
- **15-Second Zero-Wallet Aha Moment:** `XRayScreen` ships with 3 live sample mint buttons (`SOL`, `JUP`, and a thin-liquidity long-tail Solana token) + Paste + Camera QR + Gallery QR picker (for easy Emulator testing) + Android Share Intent listener.
- **Dual Signing Modes (Seeker Connect + MWA Fallback):**
  - **Devnet Risk Attestation Memo (0 SOL risk for judges):** Signs & sends real Solana Memo tx (`TapCheck|mint:<mint>|score:<score>|ts:<unix>`) with direct Solscan Devnet link.
  - **Mainnet Safe Swap:** Runs `POST /api/trade/guard` (Jupiter vs. CoinGecko price check; blocks/warns if deviation `>300 bps` or high impact) before MWA `signAndSendTransaction`.
- **OLED UI:** `#080B10` background, `#10B981` / `#F59E0B` / `#EF4444` semantic traffic lights, tiered `expo-haptics`, `TapCheckWidget` with `'use no memo';`.

---

## 6. Continuous Autonomous Engineering Gates (No Day-by-Day Waiting)

| Gate | Scope | Exit Criteria (Must Verify Before Advancing) |
| :--- | :--- | :--- |
| **Gate 1: Shared + Smoke APK #1** | Monorepo + `packages/shared` + official `npx solana-mobile@latest create` scaffold + `eas.json` | `packages/shared` unit tests 100% pass; **EAS Smoke Build APK #1** succeeds before adding extra native plugins. |
| **Gate 2: Public HTTPS Proxy** | `apps/proxy` (7 CoinGecko endpoints, Jupiter Guard, SIWS, SGT/SKR, TTL cache, 429 retry) | Unit tests + `smoke_live.mjs` 100% pass; deployed to public Cloudflare Workers HTTPS URL. |
| **Gate 3: Native Modules + APK #2** | Wire `expo-share-intent`, `expo-camera`, Gallery QR, `expo-haptics`, `react-native-android-widget`, `Seeker Connect` + MWA + proxy URL | `typecheck` & `lint` pass; **EAS Build APK #2** succeeds and verified for Share, Camera, MWA, and Widget. |
| **Gate 4: Full Flagship + APK #3** | Polish OLED UI, OHLCV/Holders charts, Pre-Trade Guard (Devnet Memo + Mainnet Swap), Wallet PnL Shield, Push Alert deep-links, SGT/SKR tier, `<CoinGeckoAttribution />`, full error boundaries | All automated tests pass 100%; **EAS Build APK #3** succeeds. |
| **Gate 5: Independent Judge Audit & Submission Kit** | Spawn fresh independent reviewer subagent acting as strict hackathon judge; run `scripts/verify_no_leaked_keys.mjs --apk`; fix 100% findings; finalize `dapp-store/`, `README.md`, 2m45s demo script, Superteam Earn answers, X thread | `verify_no_leaked_keys.mjs` exits `0` (`0 leaked secrets`) on unpacked **Final Release APK**; 100% tests pass; all submission deliverables ready. |
