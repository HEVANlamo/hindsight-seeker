# TapCheck Privacy Policy

**Effective Date:** December 2026  
**Application:** TapCheck (`com.tapcheck.app`)  
**License:** Apache-2.0  

TapCheck is built with a strict **zero-custody, zero-secret-leakage** architecture. This policy explains clearly what data TapCheck processes when you use the Android app and its Cloudflare Workers API proxy (`https://tapcheck-proxy.tapcheck-proxy.workers.dev`).

---

## 1. Private Keys & Seed Phrases (Never Accessed)

- **TapCheck never accesses, stores, transmits, or sees your private keys or seed phrase.**
- All wallet connections, Sign-In-With-Solana (SIWS) signatures, and transaction approvals occur strictly inside your external wallet app (e.g., Seeker built-in wallet / Seed Vault via Seeker Connect or any Mobile Wallet Adapter-compatible wallet).
- **Zero API Keys in APK:** No CoinGecko API keys or private Solana RPC credentials are bundled inside the TapCheck Android APK. All upstream market and RPC lookups run through the TapCheck Cloudflare Workers proxy.

---

## 2. Data TapCheck Reads & Processes

### A. Public Wallet Address (Only When You Connect)
- When you choose to connect a wallet via Seeker Connect or Mobile Wallet Adapter, TapCheck reads your **public Solana wallet address** to:
  - Display your Wallet Shield summary (SOL balance, token balances, realized/unrealized PnL, recent DEX trades, and risk flags).
  - Verify ownership via Sign-In-With-Solana (SIWS) and check Mainnet Seeker Genesis Token (`SGT`) / `SKR` holdings.
  - Scope your price/liquidity/risk alert rules.

### B. Token Mint & URL Queries
- When you paste, share (via Android Share Intent), or scan a token mint address, Solana Pay URI, or DEX/Explorer URL (e.g., DexScreener, Birdeye, Pump.fun, Solscan, GeckoTerminal, Jupiter), the extracted **public mint address** is sent to the TapCheck proxy to fetch live market, pool, holder, security, and spread telemetry.
- Short-lived responses are cached in memory and Cloudflare Workers KV (`45s`–`120s` TTL) to protect rate limits and improve speed.

### C. Local Device Storage (`AsyncStorage`)
- TapCheck stores a lightweight local snapshot in Android `AsyncStorage` (`tapcheck:widget:pinned_snapshot:v1`) containing the pinned token's mint, symbol, price, 24h change, risk score, and timestamp so the **TapCheck Home Screen Widget** renders immediately on your launcher.
- You can clear or overwrite this snapshot at any time by pinning a different token or clearing app storage.

### D. Server-Side SIWS Nonces, SGT Anti-Sybil Binding & Alerts (`TAPCHECK_KV`)
- **SIWS Nonce (`siws_nonce:<nonce>`):** Single-use cryptographic nonces are stored in Cloudflare Workers KV with a **5-minute expiration (`300s` TTL)** and deleted immediately upon verification.
- **SGT Anti-Sybil Claim (`sgt_claim:<sgtMint>`):** When a wallet verifies a Seeker Genesis Token (`SGT`) to unlock `SEEKER_PRO` tier benefits, TapCheck binds the public `sgtMint` address to that wallet's public address in Workers KV so the same SGT cannot be reused across multiple wallets for Sybil claims.
- **Alert Rules:** Custom price, liquidity, and risk-score alert rules created on the Alerts tab are stored in Workers KV keyed by your public wallet address and deleted immediately when you remove a rule.

---

## 3. Device Permissions

- **Camera (`android.permission.CAMERA`):** Used exclusively when you open the in-app QR scanner to decode Solana token addresses or Solana Pay URIs locally on your device. Camera frames are never recorded or uploaded.
- **Photo Gallery (`expo-image-picker`):** Used only when you pick an image for Gallery QR decoding. Images are decoded locally on-device using pure-JavaScript pixel decoding (`jsqr`) and are never uploaded to any server.
- **Notifications (`android.permission.POST_NOTIFICATIONS`):** Used to display local/triggered token alert notifications that deep-link directly into the token's Risk X-Ray screen.

---

## 4. Third-Party Services

To serve live Solana telemetry and guarded swap quotes, the TapCheck proxy communicates with:
- **CoinGecko API / GeckoTerminal API** (token metadata, pools, hourly OHLCV, trades, top holders, wallet balances/PnL)
- **Jupiter Quote & Swap API** (pre-trade price guard spread checks and swap transaction construction)
- **Solana RPC** (on-chain mint/freeze authority inspection, Devnet memo broadcast, Mainnet SGT & SKR token verification)

TapCheck does not sell personal data, does not embed third-party ad networks, and does not track users across unrelated apps.

---

## 5. Contact & Deletion Requests

- **Website:** `https://tapcheck.app`
- **Support / Data Deletion:** `support@tapcheck.app`
- To clear local cache, clear app data or uninstall TapCheck. To remove server-side alert rules, delete them directly in the Alerts tab or email support with your public wallet address.
