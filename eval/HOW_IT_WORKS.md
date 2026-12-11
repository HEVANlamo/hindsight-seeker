# How Hindsight Works — Plain-Language Guide for Founders & Judges

> **One-sentence pitch:** Hindsight takes **36 live market, liquidity, and safety measurements** plus the **last 48 hours of price candles**, runs three independent prediction specialists in under **15 milliseconds** directly on your phone or Cloudflare edge, and turns their consensus into **24-hour `5%+` dip/rise odds**, a **Sell target**, a **Safety floor**, and a clear **`Sell now` / `Take profit` / `Sell some` / `Hold` / `Wait`** decision.

```text
  Inputs f(x1, x2, x3, ...)              3 Prediction Specialists                Actionable Trader Output
┌───────────────────────────┐       ┌───────────────────────────────┐       ┌──────────────────────────────┐
│ • 48h candlestick shape   │       │ 1. Chart Reader (1D-CNN)      │       │ • 4h / 12h / 24h Dip Risk %  │
│ • Stretch & momentum      │ ────► │ 2. Rule Trees (LGBM + XGBoost)│ ────► │ • 24h Upside Odds % (5%+)    │
│ • SOL / BTC backdrop      │       │ 3. Historical Memory (Analogs)│       │ • Sell target & Safety floor │
│ • Jupiter $1k/$5k cliff   │       └───────────────────────────────┘       │ • Sell now / Take profit /   │
│ • RugCheck & Top-10 %     │                      │                        │   Sell some / Hold / Wait    │
│ • 5m vs 1h DEX order flow │                      ▼                        │ • SHA-256 Track Record Proof │
└───────────────────────────┘         RugCheck Hard Safety Override         └──────────────────────────────┘
```

---

## 1. The 60-Second Founder Explanation

If a judge or trader asks *"How does the AI actually decide when to sell?"*, here is the exact answer without math jargon:

1. **First, we gather the facts (`x1, x2, x3, ...`).** At the moment you check a token, Hindsight reads 48 hours of hourly price/volume candles alongside live Jupiter exit quotes, RugCheck safety flags, holder concentration, short-term buy/sell flow, and whether SOL itself is rallying or dumping.
2. **Next, three different "specialists" vote on the next 24 hours.**
   - **The Chart Eye (1D-CNN)** scans the 48-hour candlestick pattern for blow-off tops, upper-wick selling pressure, or steady support.
   - **The Rule Book (LightGBM + XGBoost)** runs hundreds of concrete *"if-then"* risk checks learned from 118,784 real past Solana market hours (for example: *"Is RSI over 70 while `$5k` exit slippage is 5x worse than `$1k` and SOL just turned red?"*).
   - **The Historian (Analog k-NN)** finds the **100 most similar past setups** (`Top-100`) in our database and checks what actually happened to price 4 hours and 24 hours later.
3. **Finally, we turn odds into a plain action.** When downside risk clearly outweighs upside, Hindsight recommends **`Sell now`**, **`Take profit`**, or **`Sell some`** with an exact **`Safety floor`** and **`Sell target`**. When upside clearly leads, it recommends **`Hold`**. When neither side has an edge, it says **`Wait`** instead of guessing.

On screen, the primary Web and Mobile view surfaces only this 2-second profit decision (`Sell now / Take profit / Sell some / Hold / Wait`, `Sell target` / `Safety floor`, real Jupiter net cash, and conservative 50-bps friction-adjusted historical proof `frictionAdjustedHitRatePct`), while the underlying specialist votes, `Top-100` historical analogs, and model checks stay one tap away via progressive disclosure for traders and judges who want the full proof.

---

## 2. What Inputs Go In (`x1, x2, x3, ...`)?

Every prediction starts from the exact same 48-hour sequence (`48 × 6`) and `36` snapshot features (`x1..x36`), grouped into six plain-English buckets:

| Input Group | What Hindsight Measures (in Plain English) | Why Traders Care |
| --- | --- | --- |
| **1. Last 48h Chart Shape** (`48 × 6` sequence + 12 summary stats) | Hourly % return, candle high-low range, upper/lower wick rejection tails, volume spikes vs 48h normal, and token move vs SOL (`ch0..ch5`). | Long upper wicks on spiking volume often signal smart money selling into retail hype. |
| **2. Stretch & Momentum** (`rangePos24h/7d/30d`, `rsi14`, `rsi6`, `macdHist`, `momentum4h/12h/24h`, `drawdownFrom7dHigh`) | How hot the token is running right now — is it sitting at the top of its 7-day/30-day range with an overheated RSI, or consolidating after a pullback? | Buying or holding blindly after a parabolic 24h spike is where most round-trip losses happen. |
| **3. SOL & BTC Backdrop** (`solReturn4h`, `solReturn24h`, `btcReturn24h`) | Whether Solana and Bitcoin are climbing, flat, or sliding over the last 4h and 24h. | When SOL drops fast, memecoins and mid-cap Solana tokens usually drop twice as hard. |
| **4. Exit Liquidity Reality** (`slippage1kPct`, `liquidityCliff5kVs1k`, `poolAgeLog`) | Actual Jupiter quote slippage to sell `$1,000`, how much worse slippage gets at `$5,000` (the `$5k/$1k` liquidity cliff), and how old the pool is. Below `$1,000`, exit sizing applies a conservative AMM LP fee floor `min(s1k, 0.25%)`. | A token up +80% on paper means nothing if selling `$5k` crashes the pool by 15%. |
| **5. Contract & Holder Safety** (`rugRiskNorm`, `top10HoldersPct`) | RugCheck risk score and what percentage of supply sits in the top 10 wallets. | Concentrated whale supply + unlocked pools turn normal pullbacks into instant cliffs. |
| **6. Short-Term DEX Flow** (`buySellRatio1h`, `sellAccel5mVs1h`) | Share of buyers vs sellers over the past hour, and whether selling has accelerated in the last 5 minutes vs the 1-hour average. | Catches sudden live sell pressure before the 1-hour candle even closes. |

---

## 3. Why Three Different Model Families?

We benchmarked **10 architectures** (including Logistic Regression, LightGBM, XGBoost, Baseline 1D-CNN, Multi-Scale Dilated 1D-CNN, and Conv1d+GRU) on **174,582 real hourly Solana states** across **94 pools** with strict **24-hour purge gaps** before both Validation and the **12-day test window (`Nov 27 – Dec 9, 2026`, UTC; used for model selection)** so future candles can never leak backward:

1. **1D-CNN + ResMLP (Chart Pattern Reader):** Convolves directly across the 48 hourly candles (`kernel=5` then `kernel=3`) so it reacts to multi-hour chart shapes (exhaustion wicks, steady staircases, volume climax) rather than isolated numbers.
2. **LightGBM + XGBoost (Structured Rule Trees):** Gradient-boosted decision trees excel at sharp real-world thresholds (like RSI + liquidity cliff + SOL drawdown combinations). Benchmarking **XGBoost (`hist`)** alongside LightGBM revealed complementary split advantages, so Round 3 applies causal OOF linear tree folding across `drop4h`, `drop12h`, `drop24h`, and `optSl24h` inside `lgbm.heads.*` alongside 1D-CNN and Historical Analogs.
3. **Historical Analog k-NN (`Top-100` Empirical Memory):** Stores 1,600 real historical market states from Train and retrieves the `100` closest matches right now. It gives traders concrete historical context (*"In the 100 closest past setups, median 24h return was `-2.1%` and `58%` dropped at least `-5%`"*) and acts as an independent vote for high-conviction `3/3` alerts (**65.96% real precision** across `2,039` signals vs **31.34%** base rate).

*(We also tested a **Multi-Scale Dilated 1D-CNN** and a **Conv1d + GRU Hybrid**. Both improved standalone sequence scores, and Conv1d+GRU won Validation mean AUC, but on the Test split it degraded 24h drop calibration — `0.0452` vs `0.0309` ECE — and lowered after-slippage PnL. Following our strict non-regression rule, we kept the cleaner `1D-CNN + LightGBM + XGBoost (multi-head folded) + Analog` bundle.)*

---

## 4. From Probabilities to `Sell target`, `Safety floor`, and `Sell now / Take profit / Sell some / Hold / Wait`

Once the three specialists produce calibrated probabilities for **4h drop (`<= -3%`)**, **12h drop (`<= -4%`)**, **24h drop (`<= -5%`)**, and **24h upside (`>= +5%`)**, Hindsight applies deterministic, transparent trader rules (`packages/shared/src/exitEnsemble.ts`):

1. **Action Rules:**
   - **`Sell now` (`STOP_LOSS_RISK`):** Triggered when 24h drop odds dominate upside by `>= +8%` (or 4h drop `>= 60%`) AND 4h drop odds are already `>= 55%` — or when RugCheck raises a critical contract risk flag.
   - **`Take profit` (`TAKE_PROFIT`):** Triggered when 24h drop odds are `>= 66%` (or 4h drop `>= 60%` with 24h `>= 52%`) and downside leads upside — time to lock gains into strength.
   - **`Sell some` (`SCALE_OUT`):** Triggered when 24h drop odds are `>= 52%` and lead upside by `>= +8%`, but immediate 4h crash odds are not yet extreme — take partial profit and tighten your safety floor.
   - **`Hold` (`HOLD`):** Triggered only when 24h upside odds are `>= 50%`, upside leads drop risk by `>= +10%`, and 24h drop risk is `<= 42%`.
   - **`Wait` (`WAIT_NO_EDGE`):** Default whenever odds are low on both sides (chop) or split (`50/50`) — Hindsight never forces a `Hold` without an edge.
2. **`Sell target` and `Safety floor` Levels:**
   - All three models also predict typical favorable (`TP1`, clamped `2%..35%`, with `TP2 = 1.75 × TP1`) and adverse (`SL`, clamped `2%..35%`) 24-hour price swings from the current price.
   - When you enter your **Entry** price (`-20%`, `Even`, `+50%`, `2x`, or custom), Hindsight shifts the safety floor up to protect unrealized gains (e.g., locking profit if you are already up `+50%` or `2x`) and suggests a clean sell percentage (`0%`, `25%`, `50%`, or `100%`).
3. **RugCheck Hard Safety Override (Non-Negotiable):**
   - If a token has a **critical contract flag** (active mint/freeze danger), **insider supply risk**, or an **unlocked thin liquidity pool (`< 10%` locked LP)**, Hindsight automatically **caps 24h upside at `<= 25%`**, **floors 24h drop risk at `>= 65%`**, and **blocks `Hold` or `Wait`** regardless of how bullish the chart looks.
   - Critical contract flags force **`Sell now` (`STOP_LOSS_RISK`)**, whereas non-critical `safetyCapApplied` warnings (`insiderRiskFlag` or unlocked LP risk) map to amber **`Sell some` (`SCALE_OUT`)** with the 1-line bridge `"Contract warning overrides price odds"`. Rows flagged with `safetyCapApplied` are excluded from directional price-model live KPIs in the Track Record so price-model accuracy is measured cleanly.

---

## 5. Worked Numerical Example

Suppose you hold a Solana token trading at **`$1.20`**, entered at **`$0.80`** (`+50%` unrealized gain):

1. **Live Inputs (`x1..x36`):** Price jumped `+28%` in 24h (`rsi14 = 0.78`), upper wicks are growing (`upperWickAvg6h = 0.42`), `$1k` Jupiter slippage is `0.6%`, `$5k` slippage jumps to `3.2%` (`liquidityCliff = 5.3x`), while SOL is `-1.8%` over 4h. RugCheck is clean.
2. **Three Specialists Vote (`drop24h` / `upside24h`):**
   - `1D-CNN`: `64%` drop risk / `31%` upside
   - `LightGBM + XGBoost`: `69%` drop risk / `28%` upside (`drop4h` = `51%`)
   - `Historical Analogs (Top-100)`: `62%` of similar past setups fell `>= 5%` within 24h (median 24h return `-3.4%`)
3. **Calibrated Consensus:**
   - `3/3` agreement warning of downside
   - Calibrated `24h Risk = 67.2%` (`4h Risk = 50.8%`), `24h Upside = 29.4%` (`downside edge = +37.8%`)
   - Blended excursion model outputs `TP1 = +11.0%` (`$1.332`) and `SL = -7.5%` (`$1.110`)
4. **Actionable Output:**
   - Verdict: **`Take profit`** (`TAKE_PROFIT`) with **`Sell target $1.332`** and **`Safety floor $1.110`** (and with your `+50%` entry selected, Hindsight protects your cost basis + locked profit floor and recommends trimming/exiting into Jupiter liquidity).
   - Every benchmark forecast is stamped with a canonical **SHA-256** receipt and graded automatically every 5 minutes against real CoinGecko prices in **Track Record** (on-chain memo sealing is optional; 0 of the 50 most recent live rows carry a memo as of 2026-12-11).

---

## 6. Test-Window Results (`Nov 27 – Dec 9, 2026`, used for model selection)

Full ablation numbers are in [`eval/BACKTEST_REPORT.md`](./BACKTEST_REPORT.md) (generated from `ml/benchmark_models.py` on `25,783` future test states across the **12-day `Nov 27 – Dec 9, 2026` UTC test window (used for model selection)** after a 24h purge gap; consumer UI historical proof displays the conservative **50-bps friction-adjusted hit rate** `frictionAdjustedHitRatePct`):

| Model / Strategy | `drop4h` AUC | `drop24h` AUC | `upside24h` AUC | `drop24h` ECE (Calibration) | After-Slippage 24h PnL | Risk-Adj Ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold (Benchmark) | — | — | — | — | +0.1361% | +0.0145 |
| `RSI(14) >= 70` Exit (Benchmark) | — | — | — | — | +0.1826% | +0.0199 |
| Logistic Regression (Linear) | 0.7560 | 0.6460 | 0.7617 | 0.1035 | +0.1590% | +0.0176 |
| Multi-Scale Dilated 1D-CNN | 0.7298 | 0.6827 | 0.7711 | 0.0575 | +0.1731% | +0.0189 |
| Conv1d + GRU Hybrid | 0.7665 | 0.6644 | 0.7718 | 0.0824 | +0.1607% | +0.0178 |
| LightGBM (Standalone) | 0.7672 | **0.6937** | 0.7853 | **0.0334** | **+0.2283%** | **+0.0248** |
| **XGBoost (`hist`, Standalone)** | **0.7840** | 0.6936 | **0.7883** | 0.0336 | +0.2107% | +0.0229 |
| Round 1 3-Model Ensemble | 0.7655 | 0.6908 | 0.7814 | 0.0359 | +0.1941% | +0.0212 |
| Round 2 Ensemble (XGB on `drop4h` only) | 0.7757 | 0.6908 | 0.7823 | 0.0359 | +0.1968% | +0.0215 |
| **Round 3 Deployed Ensemble (Multi-Head LGBM+XGB + CNN + Analog)** | **0.7781** | **0.6932** | **0.7855** | **0.0309** | **+0.2056%** | **+0.0225** |
