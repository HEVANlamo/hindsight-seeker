# Hindsight Privacy Policy

**Effective Date:** December 2026  
**Application:** Hindsight (`v5.0.0`, `versionCode: 13`, Android package: `com.tapcheck.app`)  
**Website:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)  
**License:** Apache-2.0

Hindsight is built with a strict **zero-custody, zero-secret-leakage** architecture. This policy explains clearly what data Hindsight processes when you use the Android app, the Hindsight Home Screen Widget, the Web Showcase, and the Cloudflare Workers API proxy (`https://tapcheck-proxy.tapcheck-proxy.workers.dev`).

---

## 1. Private Keys & Seed Phrases (Never Accessed)

- **Hindsight never accesses, stores, transmits, or sees your private keys or seed phrase.**
- **Strictly Non-Custodial Across All Features:** Portfolio Exit Radar (wallet triage), Jupiter Swap & Pre-Trade Guard, Jupiter Trigger Auto-TP limit orders, and Solana Actions / Blinks (`/actions.json` and `/api/actions/sell/:mint`) are 100% non-custodial. Every swap, Auto-TP limit order create/cancel, Blink transaction, and Memo receipt is constructed as an unsigned transaction and signed exclusively inside your external wallet app (e.g., Solana Seeker built-in wallet / Seed Vault via Seeker Connect or any Mobile Wallet Adapter-compatible wallet).
- **Zero API Keys in APK:** No CoinGecko API keys, Jupiter API keys, private Solana RPC credentials, or third-party data keys are bundled inside the Hindsight Android APK or web client. All upstream market and RPC lookups execute server-side through the Cloudflare Workers proxy.

---

## 2. Data Hindsight Reads & Processes

### A. Public Wallet Address (Only When You Connect or Scan Portfolio Exit Radar)
- When you choose to connect a wallet via Seeker Connect or Mobile Wallet Adapter, resolve a `.skr` domain, or run **Portfolio Exit Radar** (`GET /api/wallet/:addr/triage`), Hindsight reads only your **public Solana wallet address** to:
  - Display your SOL balance, non-dust SPL token holdings (`>= $5` in triage), realized/unrealized PnL, recent DEX trades, and per-holding exit urgency (`EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, `HOLD`) with estimated net exit USD after Jupiter slippage (used for `25% / 50% / 100%` sizing on Jupiter Sell quotes and House-Money Exit Ladders).
  - Fetch your open non-custodial **Jupiter Trigger Auto-TP limit orders** (`GET /api/trade/trigger/orders`) or construct unsigned create/cancel limit-order transactions (`POST /api/trade/trigger/create`, `POST /api/trade/trigger/cancel`) and **Solana Actions / Blinks** sell transactions (`POST /api/actions/sell/:mint`).
  - Verify wallet ownership via Ed25519 Sign-In-With-Solana (SIWS) and check Mainnet Seeker Genesis Token (`SGT`) / `SKR` holdings.
  - Scope your TP/SL price, liquidity, and `4h` / `24h` model-risk alert rules.

### B. Token Mint & URL Queries
- When you search (`+ Add`), paste, share (via Android Share Intent), or scan a token mint address, Solana Pay URI, or DEX/Explorer URL (e.g., DexScreener, Birdeye, Pump.fun, Solscan, GeckoTerminal, Jupiter), only the extracted **public mint address** is sent to the API proxy to fetch live market, pool, OHLCV, holder, security, and Jupiter exit slippage telemetry.
- Short-lived responses are cached in the Cloudflare Cache API (`caches.default`) and isolate memory (`45s`–`120s` TTL) to protect upstream rate limits and improve speed.

### C. Local Device Storage (`AsyncStorage`)
- Hindsight stores lightweight preferences locally on your device in Android `AsyncStorage`:
  - `tapcheck:widget:pinned_snapshot:v1` & `tapcheck:widget:cached_alerts:v1` — the pinned token's mint, symbol, price, 24h change, exit signal, Target/Stop levels, and timestamp so the **Hindsight Home Screen Widget** renders immediately on your launcher.
  - `hindsight:custom_coins:v1` — your saved `+ Add` quick-strip tokens.
- You can clear or overwrite these local entries at any time by removing tokens, pinning a different token, or clearing app storage.

### D. Server-Side SIWS Nonces, SGT Anti-Sybil Binding, Alerts & Public Track Record (`TAPCHECK_KV`)
- **SIWS Nonce (`siws_nonce:<nonce>`):** Single-use cryptographic nonces are stored in Cloudflare Workers KV with a **5-minute expiration (`300s` TTL)** and deleted immediately upon verification.
- **SGT Anti-Sybil Claim (`sgt_claim:<sgtMint>`):** When a wallet verifies a Seeker Genesis Token (`SGT`) to unlock `SEEKER_PRO` tier benefits, the public `sgtMint` address is bound to that wallet's public address in Workers KV so the same SGT cannot be reused across multiple wallets.
- **Alert Rules & Expo Push Tokens:** Custom TP/SL price, liquidity, risk score, and `4h` / `24h` model drop-probability alert rules (`drop_prob_4h`, `drop_prob_24h`), along with optional Expo Push notification tokens created on the **Alerts** tab, are stored in Workers KV keyed by your public wallet address and deleted immediately when you remove a rule.
- **Public SHA-256 Prediction Ledger:** Scheduled benchmark forecasts and user-submitted on-chain Memo forecast receipts (`POST /api/predictions/record`) store only public token mints, model probabilities/targets, timestamps, SHA-256 receipt hashes, and optional public Solana Memo transaction signatures (attached to existing entries only after confirmed on-chain verification via `verifyPredictionMemoOnChain`).

---

## 3. Device Permissions

- **Camera (`android.permission.CAMERA`):** Used exclusively when you open the in-app QR scanner to decode Solana token addresses or Solana Pay URIs locally on your device. Camera frames are never recorded or uploaded.
- **Photo Gallery (`expo-image-picker`):** Used only when you pick an image for Gallery QR decoding. Images are decoded locally on-device using pure-JavaScript pixel decoding (`jsqr`) and are never uploaded to any server.
- **Notifications (`android.permission.POST_NOTIFICATIONS`):** Used to display triggered TP/SL price, liquidity, and `4h` / `24h` model-risk spike notifications (via local notifications or Expo Push) that deep-link directly into the token's **Forecast** tab.

---

## 4. Third-Party Services

To serve live Solana telemetry, exit forecasts, non-custodial limit orders, and guarded swap quotes, the API proxy communicates with:
- **CoinGecko API / GeckoTerminal API** (token metadata, pools, hourly/daily OHLCV, trades, top holders, wallet balances/PnL — attributed via clickable `Data powered by CoinGecko` and `GeckoTerminal` links)
- **Jupiter Quote, Swap & Trigger API** (`$1k / $5k / $25k` net receive slippage, pre-trade price guard spread checks, swap transaction construction, non-custodial Auto-TP limit order create/list/cancel transactions, and Solana Actions / Blinks `/actions.json` & `/api/actions/sell/:mint`)
- **RugCheck API & DexScreener API** (LP lock/burn safety, mint/freeze risk flags, `5m` vs. `1h` DEX orderflow, and Paid Boost detection)
- **Expo Push Notification Service** (delivering triggered TP/SL alert pushes when registered)
- **Solana RPC** (on-chain mint/freeze authority inspection, Mainnet SGT & `.skr` verification, and Memo receipt broadcast)

Hindsight does not sell personal data, does not embed third-party ad networks, and does not track users across unrelated apps.

---

## 5. Contact & Deletion Requests

- **Website:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)
- **Data Deletion:** Clear local cache via Android app storage or uninstall Hindsight; remove server-side alert rules directly in the **Alerts** tab.
