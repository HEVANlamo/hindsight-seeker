# Hindsight 3-Model Quant Ensemble — Out-of-Sample Backtest Report

**Generated:** 2026-12-10T08:46:02.697384+00:00
**Dataset:** 94 real Solana pools, 174,582 hourly market states

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | 118,784 | 68.0% | 2026-09-02 07:00 UTC .. 2026-11-13 22:00 UTC | 24h |
| Validation | 25,844 | 14.8% | 2026-11-14 22:00 UTC .. 2026-11-26 14:00 UTC | 24h |
| Test (Untouched) | 25,783 | 14.8% | 2026-11-27 14:00 UTC .. 2026-12-09 06:00 UTC | — |

## 2. Out-of-Sample ROC-AUC (Untouched Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | Model B (LightGBM) | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | 0.7438 | 0.7672 | 0.7179 | **0.7655** |
| `drop12h` (low <= -4% in 12h) | 0.7139 | 0.7188 | 0.6924 | **0.7182** |
| `drop24h` (low <= -5% in 24h) | 0.6745 | 0.6937 | 0.6618 | **0.6908** |
| `upside24h` (high >= +5% in 24h) | 0.7581 | 0.7853 | 0.7557 | **0.7814** |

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
| **3-Model Quant Ensemble** | **+0.1941%** | 9.1585% | **+0.0212** | **-7.5108%** | **15.46%** | 4.32% |
