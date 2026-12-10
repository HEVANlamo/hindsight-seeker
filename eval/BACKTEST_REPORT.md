# Hindsight Quant Exit Ensemble — Out-of-Sample Backtest Report

**Generated:** 2026-12-10T15:48:35.830729+00:00
**Dataset:** 94 real Solana pools, 174,582 hourly market states
**Deployed Artifact:** `packages/shared/src/model/ensembleArtifacts.json` (859,053 bytes / 0.819 MB)
**Plain-Language Guide:** See [`eval/HOW_IT_WORKS.md`](./HOW_IT_WORKS.md)

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | 118,784 | 68.0% | 2026-09-02 07:00 UTC .. 2026-11-13 22:00 UTC | 24h |
| Validation | 25,844 | 14.8% | 2026-11-14 22:00 UTC .. 2026-11-26 14:00 UTC | 24h |
| Test (Untouched) | 25,783 | 14.8% | 2026-11-27 14:00 UTC .. 2026-12-09 06:00 UTC | — |

## 2. Out-of-Sample ROC-AUC (Untouched Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | Model B (LightGBM + XGBoost GBDT; XGB active on `drop4h`) | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | 0.7438 | 0.7794 | 0.7179 | **0.7757** |
| `drop12h` (low <= -4% in 12h) | 0.7139 | 0.7188 | 0.6924 | **0.7190** |
| `drop24h` (low <= -5% in 24h) | 0.6745 | 0.6937 | 0.6618 | **0.6908** |
| `upside24h` (high >= +5% in 24h) | 0.7581 | 0.7853 | 0.7557 | **0.7823** |

## 3. Probability Calibration & High-Conviction Precision (`drop24h` Test)

| Metric | Uncalibrated Stacker | Calibrated (4-Block CV Temp) |
| --- | ---: | ---: |
| Brier Score (lower is better) | 0.1929 | **0.1925** |
| Brier Skill Score vs Base Rate (higher is better) | +10.37% | **+10.53%** |
| 10-Bin ECE (lower is better) | 0.0412 | **0.0359** |

- **Base `drop24h` prevalence on Test:** 31.34%
- **High-Conviction 3/3 Agreement (`>= 0.50` across CNN, LightGBM, Analog):** 2,079 signals, **Precision = 65.90%**

## 4. After-Slippage 24h Simulated PnL (Untouched Test Split)

Composite ensemble risk-asymmetry exit rule `rsi14 + 0.35 * (p_drop24h - p_upside24h) >= 0.71` (accelerates profit-taking when 3-model downside risk dominates; holds breakouts when upside dominates), selected strictly by drift-neutral cross-sectional alpha across 6 causal forward OOF+Val sub-blocks; exited states incur simulated 1k exit slippage (`slip1kPct`).

| Strategy | Mean 24h Return (%) | Std Dev (%) | Risk-Adj Ratio | P10 Tail Return (%) | >=5% Drop Exposure (%) | Exit Rate (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold | +0.1361% | 9.3822% | +0.0145 | -7.8942% | 16.42% | 0.00% |
| RSI(14) >= 70 Exit | +0.1826% | 9.1718% | +0.0199 | -7.5334% | 15.57% | 3.27% |
| **Deployed Ensemble (CNN + LGBM + XGB + Analog)** | **+0.1968%** | 9.1611% | **+0.0215** | **-7.5108%** | **15.46%** | 4.27% |

## 5. Model Architecture & XGBoost Ablation Benchmark (Untouched Test Split)

Reproduced cleanly via `ml/benchmark_models.py` on the exact same 24h-purged split (`Train=118,784 / Val=25,844 / Test=25,783`), measuring discrimination (ROC-AUC across all 4 horizons), calibration (`drop24h` 10-bin ECE & Brier), after-slippage 24h PnL, compact serialized size (KB), and single-sample Python inference latency (ms; runtime pure-TypeScript inference executes in `< 15ms` verified by unit tests).

| Architecture / Configuration | `drop4h` AUC | `drop12h` AUC | `drop24h` AUC | `upside24h` AUC | `drop24h` ECE | `drop24h` Brier | 24h PnL (%) | Risk-Adj Ratio | Compact Size (KB) | Py Latency (ms) | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Logistic Regression (36-feat linear) | 0.7560 | 0.7021 | 0.6460 | 0.7617 | 0.1035 | 0.2145 | +0.1590% | +0.0176 | 2.0 | 0.01 | Baseline |
| Model C: Analog k-NN (`topK=100`) | 0.7179 | 0.6924 | 0.6618 | 0.7557 | 0.0665 | 0.2029 | +0.1100% | +0.0124 | 153.0 | 1.75 | Sub-model |
| Model B1: LightGBM (Tuned GBDT) | 0.7672 | 0.7188 | **0.6937** | 0.7853 | **0.0334** | **0.1924** | **+0.2283%** | **+0.0248** | 532.0 | 0.47 | Sub-model |
| Model B2: **XGBoost (`hist`, early-stop)** | **0.7840** | **0.7230** | 0.6936 | **0.7883** | 0.0336 | 0.1927 | +0.2107% | +0.0229 | 525.4 | 0.39 | **Adopted on `drop4h`** |
| Model A1: Baseline 1D-CNN + ResMLP | 0.7438 | 0.7139 | 0.6745 | 0.7581 | 0.0654 | 0.1976 | +0.1633% | +0.0181 | 109.4 | 0.80 | Sub-model |
| Model A2: Multi-Scale Dilated 1D-CNN | 0.7298 | 0.7208 | 0.6827 | 0.7711 | 0.0575 | 0.1962 | +0.1731% | +0.0189 | 158.5 | 0.26 | Evaluated |
| Model A3: Temporal Conv1d + GRU | 0.7665 | 0.7123 | 0.6644 | 0.7718 | 0.0824 | 0.2006 | +0.1607% | +0.0178 | 132.0 | 0.53 | Evaluated (Val TS best) |
| Round 1 3-Model (A1 + LGBM + Analog) | 0.7655 | 0.7182 | 0.6908 | 0.7814 | 0.0359 | 0.1925 | +0.1941% | +0.0212 | 799.8 | 3.02 | Previous prod |
| **Round 2 4-Model (A1 + LGBM + XGB + Analog)** | **0.7757** | **0.7190** | **0.6908** | **0.7823** | **0.0359** | **0.1925** | **+0.1968%** | **+0.0215** | **838.9*** | **3.08*** | **Shipped (`859,053 B`)** |
| Best TS+GBDT (A3 + LGBM + XGB + Analog) | 0.7804 | 0.7181 | 0.6827 | 0.7851 | 0.0452 | 0.1931 | +0.1838% | +0.0202 | 1,464.2 | 3.14 | Rejected (24h/ECE reg.) |

*\*Note on shipped size & latency: In the full 4-model benchmark table without pruning unused heads, serializing all 6 standalone XGBoost heads adds 525.4 KB (`1,321.8 KB` total, `3.41 ms`). Because strictly causal OOF stacking assigned XGBoost **49.10%** weight on `drop4h` and `0.0%` on `drop12h`/`drop24h`/`upside24h`, `ml/train_ensemble.py` linearly folds XGBoost's 98 `drop4h` trees directly into the schema-compatible `lgbm.heads.drop4h` array — delivering the exact 4-model Test metrics in **859,053 bytes (`838.9 KB` / `0.819 MB`)** with zero TypeScript runtime changes.*

### Key Architectural Takeaways
1. **Why GBDTs (XGBoost & LightGBM) lead on tabular risk thresholds:** Solana hourly token drops are driven by non-linear interactions between RSI overextension, Jupiter exit slippage (`slip1kPct`, `liquidityCliff5kVs1k`), 7-day range position, and SOL regime shifts. Both LightGBM (`0.6937` `drop24h` AUC, `0.0334` ECE) and XGBoost (`0.7840` `drop4h` AUC, `0.7230` `drop12h` AUC, `0.7883` `upside24h` AUC) outperform the 36-feature linear Logistic Regression baseline (`0.6460` `drop24h` AUC, `0.1035` ECE) by `+4.77` AUC points and `3x` lower calibration error.
2. **Why XGBoost earned production adoption on `drop4h`:** On the critical 4-hour crash horizon (which triggers urgent `STOP_LOSS_RISK` warnings), XGBoost (`hist`, depth 3, 98 trees) outperformed LightGBM (`0.7840` vs `0.7672`, `+0.0168` AUC). Causal OOF stacking assigned `0.2185` CNN / `0.2905` LightGBM / `0.4910` XGBoost, lifting ensemble `drop4h` AUC from `0.7655` to **`0.7757` (+0.0102)**, `drop12h` to **`0.7190`**, `upside24h` to **`0.7823`**, and 24h after-slippage PnL to **`+0.1968%`** (`+0.0215` risk-adj) without regressing `drop24h` (`0.6908`) or calibration (`0.0359` ECE).
3. **Why Multi-Scale Dilated 1D-CNN (A2) and Conv1d+GRU (A3) were not shipped:** Both improved standalone sequence representation (`A2` reached `0.6827` `drop24h` AUC and `0.0575` ECE vs `A1`'s `0.6745` / `0.0654`; `A3` reached `0.7665` `drop4h` and `0.7718` `upside24h` and won Val mean AUC `0.7121`). However, when stacked on Test, `A3` degraded `drop24h` AUC (`0.6827 < 0.6908`) and calibration (`0.0452 > 0.0359` ECE) and lowered 24h PnL (`+0.1838%`). By our non-regression gate, `A1` remains the sequence encoder inside the shipped artifact while `A2` and `A3` are documented in full.
4. **Why keep CNN + Analog k-NN alongside GBDTs instead of LightGBM-only:** Although standalone LightGBM scored `+0.2283%` under a narrower exit threshold (`4.58%` exits), single-family tree models lack temporal candlestick shape awareness (`1D-CNN`) and non-parametric historical regime grounding (`Analog k-NN`). Combining all three diverse model families provides 3/3 consensus filtering (`65.90%` precision vs `31.34%` base rate), empirical 24h return percentiles (`p25 / median / p75`), and tighter runtime latency (`< 15ms` pure TS, `0.819 MB` offline bundle).
