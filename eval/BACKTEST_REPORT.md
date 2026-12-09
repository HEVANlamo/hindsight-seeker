# Hindsight 3-Model Quant Ensemble — Out-of-Sample Backtest Report

**Generated:** 2026-12-09T17:00:03.697112+00:00
**Dataset:** 93 real Solana pools, 58,873 hourly market states

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | 41,274 | 70.1% | 2026-10-29 21:00 UTC .. 2026-11-30 17:00 UTC | 24h |
| Validation | 6,723 | 11.4% | 2026-12-01 17:00 UTC .. 2026-12-04 17:00 UTC | 24h |
| Test (Untouched) | 6,650 | 11.3% | 2026-12-05 17:00 UTC .. 2026-12-08 16:00 UTC | — |

## 2. Out-of-Sample ROC-AUC (Untouched Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | Model B (LightGBM) | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | 0.7411 | 0.7541 | 0.6740 | **0.7517** |
| `drop12h` (low <= -4% in 12h) | 0.6778 | 0.7028 | 0.6327 | **0.6880** |
| `drop24h` (low <= -5% in 24h) | 0.6452 | 0.6886 | 0.5932 | **0.6607** |
| `upside24h` (high >= +5% in 24h) | 0.7411 | 0.6777 | 0.6375 | **0.7097** |

## 3. Probability Calibration & High-Conviction Precision (`drop24h` Test)

| Metric | Uncalibrated Stacker | Calibrated (Temp + Isotonic) |
| --- | ---: | ---: |
| Brier Score (lower is better) | 0.1689 | **0.1744** |
| 10-Bin ECE (lower is better) | 0.1459 | **0.1515** |

- **Base `drop24h` prevalence on Test:** 18.41%
- **High-Conviction 3/3 Agreement (`>= 0.50` across CNN, LightGBM, Analog):** 433 signals, **Precision = 64.67%**

## 4. After-Slippage 24h Simulated PnL (Untouched Test Split)

Exit threshold `p_drop24h >= 0.71` selected strictly on Validation split; exited states incur simulated 1k exit slippage (`slip1kPct`).

| Strategy | Mean 24h Return (%) | Std Dev (%) | Risk-Adj Ratio | P10 Tail Return (%) | >=5% Drop Exposure (%) | Exit Rate (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold | +1.2863% | 8.9673% | +0.1434 | -4.6760% | 9.10% | 0.00% |
| RSI(14) >= 70 Exit | +1.4030% | 8.5745% | +0.1636 | -4.2537% | 7.61% | 4.05% |
| **3-Model Quant Ensemble** | **+1.3709%** | 8.5031% | **+0.1612** | **-4.2940%** | **7.64%** | 3.11% |
