# Hindsight Privacy Policy

**Effective Date:** December 2026  
**Application:** Hindsight (`v5.0.0`, `versionCode: 13`, Android package: `com.tapcheck.app`)  
**Website:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)  
**License:** Apache-2.0

Hindsight is built with a strict **zero-custody, zero-secret-leakage** architecture. This policy explains clearly what data Hindsight processes when you use the Android app, the Hindsight Home Screen Widget, the Web Showcase, and the Cloudflare Workers API proxy (`https://tapcheck-proxy.tapcheck-proxy.workers.dev`).

---

## 1. Private Keys & Seed Phrases (Never Accessed)

- **Hindsight never accesses, stores, transmits, or sees your private keys or seed phrase.**
- All wallet connections, Sign-In-With-Solana (SIWS) signatures, and transaction approvals occur strictly inside your external wallet app (e.g., Solana Seeker built-in wallet / Seed Vault via Seeker Connect or any Mobile Wallet Adapter-compatible wallet).
- **Zero API Keys in APK:** No CoinGecko API keys, private Solana RPC credentials, or third-party data keys are bundled inside the Hindsight Android APK or web client. All upstream market and RPC lookups execute server-side through the Cloudflare Workers proxy.

---

## 2. Data Hindsight Reads & Processes

### A. Public Wallet Address (Only When You Connect)
- When you choose to connect a wallet via Seeker Connect or Mobile Wallet Adapter (or resolve a `.skr` domain), Hindsight reads only your **public Solana wallet address** to:
  - Display your SOL balance, SPL token balances, realized/unrealized PnL, and recent DEX trades (used for `25% / 50% / 100%` sell sizing in Jupiter Guard).
  - Verify wallet ownership via Ed25519 Sign-In-With-Solana (SIWS) and check Mainnet Seeker Genesis Token (`SGT`) / `SKR` holdings.
  - Scope your TP/SL price, liquidity, and risk alert rules.

### B. Token Mint & URL Queries
- When you search (`+ Any Coin`), paste, share (via Android Share Intent), or scan a token mint address, Solana Pay URI, or DEX/Explorer URL (e.g., DexScreener, Birdeye, Pump.fun, Solscan, GeckoTerminal, Jupiter), only the extracted **public mint address** is sent to the API proxy to fetch live market, pool, OHLCV, holder, security, and Jupiter exit slippage telemetry.
- Short-lived responses are cached in memory and Cloudflare Workers KV (`45s`–`120s` TTL) to protect upstream rate limits and improve speed.

### C. Local Device Storage (`AsyncStorage`)
- Hindsight stores lightweight preferences locally on your device in Android `AsyncStorage`:
  - `tapcheck:widget:pinned_snapshot:v1` & `tapcheck:widget:cached_alerts:v1` — the pinned token's mint, symbol, price, 24h change, neural exit action, TP/SL levels, and timestamp so the **Hindsight Home Screen Widget** renders immediately on your launcher.
  - `hindsight:custom_coins:v1` — your saved `+ Any Coin` quick-strip tokens.
- You can clear or overwrite these local entries at any time by removing tokens, pinning a different token, or clearing app storage.

### D. Server-Side SIWS Nonces, SGT Anti-Sybil Binding, Alerts & Public Track Record (`TAPCHECK_KV`)
- **SIWS Nonce (`siws_nonce:<nonce>`):** Single-use cryptographic nonces are stored in Cloudflare Workers KV with a **5-minute expiration (`300s` TTL)** and deleted immediately upon verification.
- **SGT Anti-Sybil Claim (`sgt_claim:<sgtMint>`):** When a wallet verifies a Seeker Genesis Token (`SGT`) to unlock `SEEKER_PRO` tier benefits, the public `sgtMint` address is bound to that wallet's public address in Workers KV so the same SGT cannot be reused across multiple wallets.
- **Alert Rules & Expo Push Tokens:** Custom TP/SL price, liquidity, and risk alert rules and optional Expo Push notification tokens created on the **Alerts** tab are stored in Workers KV keyed by your public wallet address and deleted immediately when you remove a rule.
- **Public SHA-256 Prediction Ledger:** Scheduled benchmark forecasts and user-submitted on-chain Memo forecast receipts (`POST /api/predictions/record`) store only public token mints, model probabilities/targets, timestamps, SHA-256 receipt hashes, and optional public Solana Memo transaction signatures.

---

## 3. Device Permissions

- **Camera (`android.permission.CAMERA`):** Used exclusively when you open the in-app QR scanner to decode Solana token addresses or Solana Pay URIs locally on your device. Camera frames are never recorded or uploaded.
- **Photo Gallery (`expo-image-picker`):** Used only when you pick an image for Gallery QR decoding. Images are decoded locally on-device using pure-JavaScript pixel decoding (`jsqr`) and are never uploaded to any server.
- **Notifications (`android.permission.POST_NOTIFICATIONS`):** Used to display triggered TP/SL and risk alert notifications (via local notifications or Expo Push) that deep-link directly into the token's **Forecast** tab.

---

## 4. Third-Party Services

To serve live Solana telemetry, exit forecasts, and guarded swap quotes, the API proxy communicates with:
- **CoinGecko API / GeckoTerminal API** (token metadata, pools, hourly/daily OHLCV, trades, top holders, wallet balances/PnL — attributed via clickable `Data powered by CoinGecko` and `GeckoTerminal` links)
- **Jupiter Quote & Swap API** (`$1k / $5k / $25k` exit reality slippage, pre-trade price guard spread checks, and swap transaction construction)
- **RugCheck API & DexScreener API** (LP lock/burn safety, mint/freeze risk flags, `5m` vs. `1h` DEX orderflow, and Paid Boost detection)
- **Expo Push Notification Service** (delivering triggered TP/SL alert pushes when registered)
- **Solana RPC** (on-chain mint/freeze authority inspection, Mainnet SGT & `.skr` verification, and Memo receipt broadcast)

Hindsight does not sell personal data, does not embed third-party ad networks, and does not track users across unrelated apps.

---

## 5. Contact & Deletion Requests

- **Website:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)
- **Support / Data Deletion:** `support@tapcheck.app`
- To clear local cache, clear app data or uninstall Hindsight. To remove server-side alert rules, delete them directly in the **Alerts** tab or email support with your public wallet address.
