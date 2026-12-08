# Hackathon Submission Guide — Hindsight (`SUBMISSION_GUIDE.md`)

> **Version:** `Hindsight v4.0.0` (`versionCode: 10`, `package: com.tapcheck.app`) — *"Know When to Sell"*  
> **Track:** `Long Tail: Seeker Mobile Apps with CoinGecko Data`  
> **Live Proxy (HTTPS):** `https://tapcheck-proxy.tapcheck-proxy.workers.dev` (Worker Version `03fd73f1-9c98-4e8a-a110-1d0b577db69e`, `pro_analyst` + Helius Mainnet RPC + KV — `18/18` `smoke_live.mjs` PASS including `JUP` `ohlcv=24` and `Active Trader`, `Meme Trader`, `SOL Holder`)  
> **Final Hindsight v4.0.0 APK (EAS `dapp-store`):** `[PENDING_V400_APK]`

---

## (a) `<= 3 min` Demo Script (Opens with 5-Second Visual Hook)

**Recording Setup:** Android Seeker device (or API 33+ emulator with Fake Wallet / Phantom / Solflare), **Show Taps** enabled, screen resolution `1080×2400`.

| Time | Screen / Action | Spoken Script |
| :--- | :--- | :--- |
| **0:00 – 0:05** | **[5-Second Visual Hook]** Launch **Hindsight**: sunlit `#F5F7FB` splash emblem melts straight into **`Sell Check`** with live `computeExitTimingSignal` verdict, `ExitHorizonGauge`, and `DraggableTargetChart` on `SOL` / `JUP` / `WIF` / `BONK` — zero login wall! | *"Should you sell right now or hold? Open Hindsight and immediately see a plain-English exit verdict, 24-hour range position, and $1,000 exit retention—no login wall."* |
| **0:05 – 0:50** | Switch pills (`SOL`, `JUP`, `WIF`, `BONK`, or `+ Any Coin`), **drag the `Sell Target`** smoothly on the 60fps UI-thread **`DraggableTargetChart`** (watching **`ExitHorizonGauge`** stay synced 1:1), tap **`Set Exit Alarm`** to jump into `Alarms` prefilled with that exact target, or tap **`Sell Now (Trade Guard)`** / **`Pin Widget`**. Scroll down to **`"Your Past Exits"`** (`Active Trader` / `Meme Trader` / `SOL Holder` or `.skr` domain) to inspect `Sold Too Early` (`YouSoldHereChart`), `Smartest Exit`, `Hold vs. Trade`, `Share Wrapped` (`1080×1350` PNG), and `Seal On-Chain` (Devnet Memo). | *"Drag your sell target right on the live 24-hour CoinGecko chart, check your real $1,000 exit slippage, and hand off an exact exit alarm in one tap—or scroll to Your Past Exits to audit your wallet history."* |
| **0:50 – 1:40** | Press and **drag your finger** smoothly across the **Telegram iOS 26 Liquid Glass Dock** (`Sell Check` → `Train`)! On **Train**, read `"You hold $1,000 right now · SELL NOW or HOLD for 6h?"`, tilt or swipe/tap **`SELL NOW`** or **`HOLD`** on Mystery Pool `1/5`, watch the `0.65s` curtain reveal unmask `$SYMBOL`, `% move`, pool liquidity & `$1k` exit slippage, and show the **Vector Exit-Accuracy Ring (`X/5`)** + Wordle completion grid (`HINDSIGHT #342 · 4/5`). | *"Drag across the liquid glass dock into Train. Tilt or swipe SELL NOW versus HOLD on blind CoinGecko Solana pools, get an instant OHLCV reveal with $1k exit slippage, and track your accuracy ring."* |
| **1:40 – 2:30** | Drag to **`Alarms` (`Exit & Price Alarms`)**: tap **`+ Take Profit (+10% on $JUP)`** or **`+ Buy-Back Dip (-8% on $JUP)`**, watch **`AlarmProgressRail`** track live price progress with inline **`Trade Guard`** (swipe grabber down to dismiss — zero Close button) and per-row push test bell (`expo-notifications`), flip `Devnet | Mainnet`, tap **Verify Seeker SGT** (single-bounce SIWS), and exit to the **Sunlit Porcelain Home Widget** showing the live Exit Timing badge. | *"Alarms turns targets into execution: 1-tap Take Profit and Buy-Back Dip starters, live AlarmProgressRail bars, Jupiter Pre-Trade Guard, single-bounce Seeker SGT verification, and our sunlit home widget with live Exit Timing badge."* |

---

## (b) Superteam Earn Submission Copy-Paste

### 1. Project Name
```text
Hindsight
```

### 2. Tagline (One-liner)
```text
Know When to Sell on Solana: Live Exit Timing Verdict, Draggable Target Chart, SELL NOW vs. HOLD Instinct Training & Exit Alarms in a Liquid Glass Seeker App powered by CoinGecko.
```

### 3. Project Description
```text
Hindsight (v4.0.0 — "Know When to Sell") turns CoinGecko live onchain market data and your Solana wallet history into a calm, habit-forming Seeker mobile experience:

1. Sell Check (Exit Timing Verdict + DraggableTargetChart + Your Past Exits): Shows an immediate plain-English computeExitTimingSignal verdict (Good Zone to Take Profit / Hold — Near Today's Low / Thin Pool — Split Your Sell / Balanced — Set Your Sell Target) across SOL, JUP, WIF, BONK, or any pasted token mint, paired with ExitHorizonGauge, a 60fps UI-thread DraggableTargetChart (drag your Sell Target directly on the 24h CoinGecko curve or pick +5% / +15% / +30% / -8% Dip), 1-tap Set Exit Alarm handoff, Pre-Trade Guard, and Home Widget pinning. Below the fold, Your Past Exits compares real wallet DEX exits (or Active Trader / Meme Trader / SOL Holder presets and Mainnet .skr domains) against live spot prices with YouSoldHereChart, 1080x1350 Wrapped PNG export, and Devnet Memo sealing.
2. Train (SELL NOW vs. HOLD Instinct Training + Blind OHLCV Reveal + Vector Exit-Accuracy Ring): Play five UTC-seeded live Solana long-tail pools every day ("You hold $1,000 right now · SELL NOW or HOLD for 6h?") plus the quota-safe Endless Arena backed by real CoinGecko / GeckoTerminal historical OHLCV windows, Candles | Line SVG toggle with 0.65s curtain reveal, seamless deadzoned Accelerometer Tilt-to-Predict, Vector Exit-Accuracy Ring (X/5), $1,000 Practice Bankroll, 2x-5x Fever badge, and Devnet record sealing.
3. Alarms (Exit & Price Alarms + AlarmProgressRail + Pre-Trade Guard + Seeker SGT): Live AlarmProgressRail cards tracking spot distance to every target with inline Trade Guard and per-row push testing, 1-tap + Take Profit (+10% on $JUP) and + Buy-Back Dip (-8% on $JUP) starter targets, Custom Target sheet, single-bounce Ed25519 Seeker Genesis Token (SGT) SIWS, and a Sunlit Porcelain Android Home Widget with live Exit Timing badge.
```

### 4. How CoinGecko API is used
```text
Hindsight routes all market requests through a dedicated Cloudflare Workers Hono HTTPS proxy (https://tapcheck-proxy.tapcheck-proxy.workers.dev) with KV stale-while-revalidate (60s mirror / 300s daily / 3600s :stale) and 60 req/min/IP rate limiting — zero API keys ever ship in the APK:

1. GET /onchain/networks/solana/wallets/{address}/trades — Real Solana DEX exit trades compared against live spot prices in Your Past Exits.
2. GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools — Batched live spot prices and pool lookup for up to 50 mints.
3. GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day — 30-day SOL benchmark history (ifHeldSolUsd) and preset historical exit pricing.
4. GET /onchain/networks/solana/trending_pools & /new_pools (?include=base_token, GeckoTerminal fallback) — Powers UTC-seeded GET /api/hindsight/daily & /endless.
5. GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour (&token=quote + GeckoTerminal + /coins/{id}/market_chart?days=1 hourly fallback) — Full 24h hourly series (including JUP 24 candles) split 70%/30% for Train and scrubbed live in DraggableTargetChart & computeExitTimingSignal.
6. GET /onchain/networks/solana/tokens/{address} (+ /info, /top_holders, /holders_chart, /trades) + Jupiter Quote Pre-Trade Guard.
```

### 5. Live Links
```text
- Live HTTPS Proxy: https://tapcheck-proxy.tapcheck-proxy.workers.dev (Worker Version 03fd73f1-9c98-4e8a-a110-1d0b577db69e)
- Mirror Demo / Preset Endpoints: https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/mirror/demo | /api/hindsight/mirror/degen | /api/hindsight/mirror/diamond
- Daily & Endless Arena Endpoints: https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/daily | /api/hindsight/endless?cursor=0&limit=10
- Final Hindsight v4.0.0 APK (EAS dapp-store): [PENDING_V400_APK]
```
