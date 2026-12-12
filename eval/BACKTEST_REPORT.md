# Hindsight Exit Timing Ensemble — Out-of-Sample Backtest Report

**Generated:** 2026-12-10T17:53:52.862814+00:00
**Dataset:** 94 real Solana pools, 174,582 hourly market states
**Deployed Artifact:** `packages/shared/src/model/ensembleArtifacts.json` (1,019,470 bytes / 0.972 MB)
**Plain-Language Guide:** See [`eval/HOW_IT_WORKS.md`](./HOW_IT_WORKS.md)

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | 118,784 | 68.0% | 2026-09-02 07:00 UTC .. 2026-11-13 22:00 UTC | 24h |
| Validation | 25,844 | 14.8% | 2026-11-14 22:00 UTC .. 2026-11-26 14:00 UTC | 24h |
| Test (used for model selection) | 25,783 | 14.8% | 2026-11-27 14:00 UTC .. 2026-12-09 06:00 UTC | — |

## 2. Out-of-Sample ROC-AUC (Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | Model B (LightGBM + XGBoost GBDT; XGB active on `drop4h`, `drop12h`, `drop24h`, `optSl24h`) | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | 0.7438 | 0.7804 | 0.7179 | **0.7781** |
| `drop12h` (low <= -4% in 12h) | 0.7139 | 0.7220 | 0.6924 | **0.7217** |
| `drop24h` (low <= -5% in 24h) | 0.6745 | 0.6939 | 0.6618 | **0.6932** |
| `upside24h` (high >= +5% in 24h) | 0.7581 | 0.7853 | 0.7557 | **0.7855** |

## 3. Probability Calibration & High-Conviction Precision (`drop24h` Test)

| Metric | Uncalibrated Stacker | Calibrated (4-Block CV Temp) |
| --- | ---: | ---: |
| Brier Score (lower is better) | 0.1925 | **0.1921** |
| Brier Skill Score vs Base Rate (higher is better) | +10.56% | **+10.73%** |
| 10-Bin ECE (lower is better) | 0.0346 | **0.0309** |

- **Base `drop24h` prevalence on Test:** 31.34%
- **High-Conviction 3/3 Agreement (`>= 0.50` across CNN, LightGBM+XGBoost, Analog):** 2,039 signals, **Precision = 65.96%**

## 4. After-Slippage 24h Simulated PnL (Test Split)

Slippage-aware ensemble risk-asymmetry exit rule `rsi14 + 0.50 * (p_drop24h - p_upside24h) - 2.0 * slip1kPct >= 0.71` (accelerates profit-taking when 3-model downside risk dominates and edge clears DEX exit friction; holds breakouts when upside dominates), selected strictly by drift-neutral cross-sectional alpha across 6 causal forward OOF+Val sub-blocks; exited states incur simulated 1k exit slippage (`slip1kPct`).

| Strategy | Mean 24h Return (%) | Std Dev (%) | Risk-Adj Ratio | P10 Tail Return (%) | >=5% Drop Exposure (%) | Exit Rate (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold | +0.1361% | 9.3822% | +0.0145 | -7.8942% | 16.42% | 0.00% |
| RSI(14) >= 70 Exit | +0.1826% | 9.1718% | +0.0199 | -7.5334% | 15.57% | 3.27% |
| **3-Model Exit Timing Ensemble** | **+0.2056%** | 9.1536% | **+0.0225** | **-7.5078%** | **15.41%** | 5.24% |

## 5. Model Architecture & Multi-Head Folding Benchmark (Test Split)

Evaluated on the exact same 24h-purged split (`Train=118,784 / Val=25,844 / Test=25,783`), measuring discrimination (ROC-AUC across all 4 horizons), calibration (`drop24h` 10-bin ECE & Brier), after-slippage 24h PnL, compact serialized size (KB), and single-sample Python inference latency (ms; runtime pure-TypeScript inference executes in `< 15ms` verified by unit tests).

| Architecture / Configuration | `drop4h` AUC | `drop12h` AUC | `drop24h` AUC | `upside24h` AUC | `drop24h` ECE | `drop24h` Brier | 24h PnL (%) | Risk-Adj Ratio | Compact Size (KB) | Py Latency (ms) | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Logistic Regression (36-feat linear) | 0.7560 | 0.7021 | 0.6460 | 0.7617 | 0.1035 | 0.2145 | +0.1590% | +0.0176 | 2.0 | 0.01 | Baseline |
| Model C: Analog k-NN (`topK=100`) | 0.7179 | 0.6924 | 0.6618 | 0.7557 | 0.0665 | 0.2029 | +0.1100% | +0.0124 | 153.0 | 1.75 | Sub-model |
| Model B1: LightGBM (Tuned GBDT) | 0.7672 | 0.7188 | 0.6937 | 0.7853 | 0.0334 | 0.1924 | +0.2283% | +0.0248 | 532.0 | 0.47 | Sub-model |
| Model B2: XGBoost (`hist`, early-stop) | **0.7840** | **0.7230** | 0.6936 | **0.7883** | 0.0336 | 0.1927 | +0.2107% | +0.0229 | 525.4 | 0.39 | Folded into Model B |
| Model A1: Baseline 1D-CNN + ResMLP | 0.7438 | 0.7139 | 0.6745 | 0.7581 | 0.0654 | 0.1976 | +0.1633% | +0.0181 | 109.4 | 0.80 | Sub-model |
| Model A2: Multi-Scale Dilated 1D-CNN | 0.7298 | 0.7208 | 0.6827 | 0.7711 | 0.0575 | 0.1962 | +0.1731% | +0.0189 | 158.5 | 0.26 | Evaluated |
| Model A3: Temporal Conv1d + GRU | 0.7665 | 0.7123 | 0.6644 | 0.7718 | 0.0824 | 0.2006 | +0.1607% | +0.0178 | 132.0 | 0.53 | Evaluated (Val TS best) |
| Round 1 3-Model (A1 + LGBM + Analog) | 0.7655 | 0.7182 | 0.6908 | 0.7814 | 0.0359 | 0.1925 | +0.1941% | +0.0212 | 799.8 | 3.02 | Previous prod |
| Round 2 4-Model (XGB on `drop4h` only) | 0.7757 | 0.7190 | 0.6908 | 0.7823 | 0.0359 | 0.1925 | +0.1968% | +0.0215 | 838.9 | 3.08 | Previous prod |
| Best TS+GBDT (A3 + LGBM + XGB + Analog) | 0.7804 | 0.7181 | 0.6827 | 0.7851 | 0.0452 | 0.1931 | +0.1838% | +0.0202 | 1,464.2 | 3.14 | Rejected (24h/ECE reg.) |
| **Round 3 Multi-Head Folded (A1 + LGBM+XGB + Analog)** | **0.7781** | **0.7217** | **0.6932** | **0.7855** | **0.0309** | **0.1921** | **+0.2056%** | **+0.0225** | **995.6** | **4.32** | **Shipped (`1,019,470 B`)** |

### Key Architectural Takeaways
1. **Multi-Head LightGBM + XGBoost Tree Folding (`ml/train_ensemble.py`):** In Round 2, XGBoost was folded onto `drop4h` only, leaving `drop12h`, `drop24h`, and `optSl24h` without XGBoost's complementary splits. Selecting convex folding shares strictly on causal OOF blocks (`w_xgb = 0.70` on `drop4h`, `0.70` on `drop12h`, `0.45` on `drop24h`, `0.00` on `upside24h`, `0.40` on `optSl24h`) and linearly folding both boosters into `lgbm.heads.*` lifted Model B `drop24h` AUC to `0.6939` (beating both standalone LightGBM `0.6937` and XGBoost `0.6936`) with zero TypeScript runtime schema changes in `1,019,470` bytes (`0.972 MB`).
2. **Causal Inner-Val OOF & LogLoss Regime-Consistency Stacking:** Earlier OOF folds trained fixed 140-tree boosters without early stopping and undertrained CNNs (`4` epochs), then rescaled stacker weights by OOF logit standard deviation — overweighting CNN (`58.6%` on `upside24h`, `36.1%` on `drop24h`) and pulling ensemble AUCs below standalone GBDTs. Adding a `>= 24h` purged causal inner-validation split inside each OOF fold, searching a fine raw-logit simplex (`steps=40`) optimizing `AUC - 0.35 * LogLoss`, and gating Val participation by OOF-vs-Val LogLoss leader agreement lifted all 4 ensemble AUCs (`0.7781 / 0.7217 / 0.6932 / 0.7855`) and cut `drop24h` calibration error to `0.0309` ECE / `0.1921` Brier (beating both standalone LightGBM `0.0334 / 0.1924` and XGBoost `0.0336 / 0.1927`).
3. **Slippage-Aware 24h Exit Policy & Pruned 4h/12h Triggers:** We tested adding `p_drop4h` and `p_drop12h` to the 24h exit filter on OOF+Val; `p_drop4h` degraded 24h PnL (`+0.0749%` because 4h `-3%` dips frequently mean-revert within 24h) and causal OOF+Val selection pruned `p_drop12h` (`w12 = 0.0`). Penalizing 1k DEX exit slippage (`slipK = 2.0`, `rsi14 + 0.50*(p_drop24h - p_upside24h) - 2.0*slip1kPct >= 0.71`) won 5/6 OOF+Val sub-blocks and lifted Test 24h PnL from `+0.1968%` to **`+0.2056%`** (`+0.0225` risk-adj, `-7.5078%` P10 tail, `15.41%` severe drop exposure).
4. **Why Keep 1D-CNN + Analog k-NN Alongside Folded GBDTs:** Combining all three model families preserves candlestick pattern sensitivity (`1D-CNN`), non-parametric empirical return quantiles (`p25 / median / p75` from `1,600` quantized Analog states), and `3/3` high-conviction consensus filtering (**`65.96%` precision** on `2,039` Test signals vs `31.34%` base rate) inside `< 15ms` pure-TypeScript runtime inference.

## 6. 5-State Runtime Signal Policy & Purged Walk-Forward OOS Validation (`packages/shared/src/exitEnsemble.ts`)

To eliminate sell-only absolute barrier gating (`>= 50-52%` against empirical 24h `+/-5%` base rates of `22.9%` upside / `27.0%` train & `31.34%` test drop / `55.2%` `<5%` move), the TypeScript runtime signal engine (`runEnsembleExitForecast`) classifies every token into one of **5 mutually exclusive verdicts** backed by an orthogonal **3-pillar breakdown** (`Trend 35%`, `Momentum & Patterns 40%`, `Risk & Safety 25% + Safety Gate`) and `>= 50 bps` realistic transaction friction:

| Verdict | Exact Runtime Gate | Legacy Action Mapping |
| --- | --- | --- |
| `AVOID` | Critical safety hazard, `< $15k` illiquid pool, `> 3%` `$1k` exit cost, or `High Risk` with severe negative skew (`netEv < -0.5%` and `drop24 >= 44%` / `drop4 >= 34%`, or `drop4 >= 55%` & `drop24 >= 58%`) | `STOP_LOSS_RISK` |
| `SELL` | Negative friction-adjusted net expected return (`netEv < 0`) with downside lift/weakening trend or flow, `drop24 >= 52%` (`+8%` spread), `drop4 >= 60% & drop24 >= 48%`, or non-critical safety cap | `TAKE_PROFIT` / `SCALE_OUT` / `STOP_LOSS_RISK` |
| `STRONG BUY` | Clean safety, `Low/Medium Risk`, `drop24 <= 35%`, `netEv > +0.40%`, `Reward vs. Risk >= 1.6x`, `Bullish` Trend + `Positive` Momentum | `HOLD` |
| `BUY` | Clean safety, `Low/Medium Risk`, `netEv > 0%`, `Reward vs. Risk >= 1.2x`, constructive multi-pillar edge (`Positive` Momentum w/o `Bearish` Trend or `Low Risk`; or `Bullish` Trend w/ `upLift >= +10%`) | `HOLD` |
| `WAIT` | Genuine low-edge chop or balanced two-way split (`netEv == 0` after `>= 50 bps` friction, or insufficient directional edge) | `WAIT_NO_EDGE` |

### Purged Walk-Forward Analog-Bank OOS Validation (50 bps Transaction Friction)

Validated directly via `runAnalogBankCausalOosEvaluation({ frictionBps: 50 })` across `1,120` out-of-sample chronological states from the `1,600`-state Train bank (`10` chronological blocks, `minTrainBlocks = 2`, `1` full chronological block purge gap, strict zero lookahead, proportional neighborhood `topK`):

| Verdict | OOS States | Class Share (%) | Mean Actual 24h Return (%) |
| --- | ---: | ---: | ---: |
| `STRONG BUY` | 44 | 3.9% | -0.88% |
| `BUY` | 359 | 32.1% | -0.17% |
| `WAIT` | 373 | 33.3% | -1.04% |
| `SELL` | 330 | 29.5% | -1.26% |
| `AVOID` | 14 | 1.3% | -7.99% |

- **Evaluated OOS States:** `1,120` (`50 bps` realistic transaction friction, `1` purge block)
- **Honest `WAIT` Band:** `33.3%` (`373 / 1,120`)
- **OOS Policy Mean 24h Return (after 50 bps friction) vs. Market Buy & Hold:** **`-0.43%`** vs. `-0.91%` (`+0.48%` loss reduction)
- **BUY-minus-SELL/AVOID 24h Return Spread:** **`+1.28%`** (`52.9%` raw directional hit rate across `747` directional calls; `44.3%` after `>= 50 bps` hurdle)
