# One-Shot Autonomous Prompt — `TapCheck`

**Cách dùng (chỉ làm đúng 3 bước):**
1. Mở **Projects → `C:\Users\hehee\Projects\tapcheck-seeker`** trong Antigravity → bấm **New Conversation**.
2. Copy toàn bộ khung **MASTER PROMPT** bên dưới dán vào và bấm gửi (KHÔNG cần duyệt code hay sửa lỗi gì cả — agent tự chạy từ đầu tới cuối).
3. Chỉ khi nào agent dừng lại nhắn hướng dẫn bằng tiếng Việt (ví dụ: bấm đăng nhập Expo/Cloudflare trên trình duyệt, điền `COINGECKO_API_KEY`, hoặc tải file `.apk` về cài lên điện thoại Android để quay video demo), bạn làm theo từng bước đánh số rồi nhắn lại `Done, continue.`.

---

## ONE-SHOT MASTER PROMPT (Copy toàn bộ khối dưới đây)

```text
/goal
Read `PLAN.md` in this workspace completely. Build, test, harden, deploy, and package the entire **TapCheck** submission for **"Long Tail: Seeker Mobile Apps with Coingecko Data"** (deadline `2026-12-15T23:59:59Z`) from start to finish.

### Autonomous Ownership Rules
1. **Non-Technical User — Zero Unnecessary Interruptions:**
   - The user does NOT want to review architecture plans, pick libraries, approve diffs, or debug code. Make all engineering decisions autonomously per `PLAN.md` and execute continuously across **Gates 1 → 5** without stopping between gates.
   - Use subagents (`invoke_subagent`) to parallelize independent work (`packages/shared`, `apps/proxy`, `apps/mobile` UI/native modules) whenever helpful, while keeping shared contracts consistent.
2. **Human-Only Pause Protocol:**
   - ONLY pause and ask the user if an external human action is strictly required and cannot be automated:
     - Interactive browser login (`eas login` or `wrangler login` if not yet authenticated),
     - Providing/entering `COINGECKO_API_KEY` into Cloudflare Workers secrets (`wrangler secret put COINGECKO_API_KEY`) or `.dev.vars`,
     - Installing the final `.apk` on their physical Android phone to verify hardware/record the <=3-minute demo video.
   - Whenever you must pause for one of those, explain in **simple, numbered Vietnamese steps** exactly what the user must click/run, and tell them to reply `"Done, continue."`.
   - If `COINGECKO_API_KEY` is not yet available when you reach Gate 2, implement `apps/proxy` with clean fallback to CoinGecko Demo public API (`api.coingecko.com`) where supported, keep Pro Analyst header support (`pro-api.coingecko.com`) wired and tested, deploy the Worker, and note clearly when the user can inject the Analyst key later with one `wrangler secret put` command.
3. **Strict Anti-Disqualification Compliance (Every Item Mandatory):**
   - **Gate 1 Smoke Baseline First:** Scaffold `apps/mobile` from the official Solana Mobile template (`npx solana-mobile@latest create` or `@solana-mobile/solana-mobile-expo-template` if CLI prompts interactively—handle non-interactively cleanly) and verify **EAS Smoke Build APK #1** BEFORE layering heavy native plugins (`expo-share-intent`, `expo-camera`, `react-native-android-widget`, `@solana-mobile/seeker-connect-react-native`). NEVER use Expo Go, PWA, WebView, or Bubblewrap.
   - **Zero Secrets in Mobile / Git / APK:** Never put `COINGECKO_API_KEY` or private RPC URLs in `apps/mobile`, `.env.example`, or git. Create `scripts/verify_no_leaked_keys.mjs` that scans the repo AND unzips the built `.apk` (`index.android.bundle`, `classes*.dex`, `res/`, `assets/`) and exits non-zero on any match.
   - **CoinGecko Attribution Everywhere:** Render `<CoinGeckoAttribution />` (`Data powered by CoinGecko`, `>= 10sp`, clickable links to `coingecko.com/en/api` & `geckoterminal.com`) on every market/wallet screen and inside `TapCheckWidget`.
   - **Real Data & Resilient Error Handling:** Never fabricate numbers. Gracefully handle offline, HTTP 429, unknown/unpooled mints, empty wallets, MWA cancellation, and denied camera permissions.
   - **Native Android Widget Compatibility:** Put `'use no memo';` at the top of `TapCheckWidget.tsx` per `react-native-android-widget` + React Compiler requirements.
4. **Gate 5 — Independent Red-Team Judge Audit & Submission Package:**
   - Before declaring completion, spawn a **fresh independent reviewer subagent** (with no prior bias) to act as a strict Solana Mobile + CoinGecko hackathon judge:
     - Inspect all files against `PLAN.md` and every disqualification criterion,
     - Run all automated tests (`shared`, `proxy`, `mobile`), `typecheck`, `lint`, and `scripts/verify_no_leaked_keys.mjs --apk <final-apk>`,
     - Verify live proxy endpoints, attribution presence, error states, and `dapp-store/` assets.
   - Fix 100% of findings reported by the reviewer subagent and rebuild the **Final Release APK** if any mobile code changed.
   - Deliver complete submission assets:
     - `dapp-store/config.yaml`, `dapp-store/PRIVACY.md`, and store graphics/placeholders,
     - Judge-ready `README.md` (pitch, APK download link placeholder, demo video link placeholder, screenshots guide, setup + `.env.example`, *"How Coingecko API is used"*, *"How Solana Mobile is used"*, audit results),
     - `SUBMISSION_GUIDE.md` in **simple Vietnamese** containing: (a) a second-by-second 2m45s demo video shot list using 3 real sample tokens, (b) exact copy-paste English answers for every Superteam Earn submission field, (c) a ready-to-post X thread tagging `@solanamobile`, `@coingecko_api`, `@superteam`, and (d) step-by-step clicks to push to GitHub Releases and submit on Superteam Earn.

### Definition of Done
Do not finish until:
1. `packages/shared`, `apps/proxy`, and `apps/mobile` pass 100% of unit tests, `typecheck`, and `lint`.
2. `apps/proxy` is verified and ready/deployed on Cloudflare Workers HTTPS.
3. Final Release `.apk` is built via EAS and passes `scripts/verify_no_leaked_keys.mjs --apk <path>` with `0 leaked secrets`.
4. The independent Gate 5 Red-Team Judge subagent signs off with zero open blockers.
5. `README.md`, `dapp-store/`, and `SUBMISSION_GUIDE.md` are complete and verified.

Begin immediately at Gate 1.
```
