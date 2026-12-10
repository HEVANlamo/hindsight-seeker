# Model Card — Hindsight Exit Timing Ensemble (v1.0.0)

## Model Overview
Pure-TypeScript runtime inference backed by offline-trained weights in `packages/shared/src/model/ensembleArtifacts.json` (1,019,470 bytes / 0.972 MB uncompressed). See [`eval/HOW_IT_WORKS.md`](./HOW_IT_WORKS.md) for a plain-language guide and [`eval/BACKTEST_REPORT.md`](./BACKTEST_REPORT.md) for the full ablation benchmark.

- **Model A (1D-CNN + ResMLP):** PyTorch `Conv1d(6->24, k=5) -> Conv1d(24->32, k=3) -> GlobalAvg/MaxPool(64)` fused with `Linear(24->48) -> LayerNorm -> ResBlock(48)` -> `Linear(112->48) -> Linear(48->6)`.
- **Model B (LightGBM + XGBoost GBDT; XGB active on `drop4h`, `drop12h`, `drop24h`, `optSl24h`):** 6 gradient-boosted tree heads (`max_depth=3..5`, `num_leaves=7..23`, Val early stopping; XGBoost `hist` linearly folded on `drop4h` `70%`, `drop12h` `70%`, `drop24h` `45%`, and `optSl24h` `40%`) over 36 features (24 tabular + 12 sequence summary), exported as flat preorder node arrays.
- **Model C (Historical Analog k-NN):** 1,600 prior-preserving real Train states across 10 temporal blocks quantized to int8 (`quantScale=32.0`) over 16 Val-selected features (`Top-100` cosine similarity).
- **Meta-Stacker:** 3-family causal OOF+Val stacker with LogLoss regime-consistency gating + 4-block LOBO CV Temp (`T=1.1173` on `drop24h`, `1.0233` on `drop4h`, `1.0327` on `drop12h`).

## Training Data & Causality
- **Source:** Real Solana DEX hourly & daily OHLCV (94 established liquid pools (>=1,200 hourly candles, filtered for corrupted single-hour >2x DEX feed glitches), 174,582 hourly states), aligned SOL & BTC hourly klines, RugCheck summaries, and DexScreener liquidity/metadata.
- **Zero-Leakage Guarantees:** Chronological walk-forward split with 24-hour (`86,400s`) purge gaps at both Train/Val and Val/Test boundaries; 4-fold purged temporal OOF stacking inside Train with `>= 24h` purged inner-validation early stopping; daily candles included in `rangePos30d` only when fully closed (`day_ts + 86400 <= t`); orderflow features frozen to neutral defaults in historical training rows.

## Observed Test Performance
- **Test `drop24h` ROC-AUC:** 0.6932 (CNN 0.6745 / LightGBM 0.6939 / Analog 0.6618)
- **Test `drop4h` ROC-AUC:** 0.7781 (folded LightGBM+XGBoost GBDT 0.7804)
- **Test `drop12h` ROC-AUC:** 0.7217 (folded LightGBM+XGBoost GBDT 0.7220)
- **Test `upside24h` ROC-AUC:** 0.7855
- **Test `drop24h` Calibration:** Brier = 0.1921 (Skill +10.73%, vs 0.1925 uncalibrated), 10-bin ECE = 0.0309 (vs 0.0346 uncalibrated)
- **High-Conviction 3/3 Precision:** 65.96% (2,039 signals vs 31.34% base rate)
- **After-Slippage 24h PnL:** +0.2056% mean / +0.0225 risk-adj vs +0.1826% RSI(14) and +0.1361% Buy & Hold (using slippage-aware `rsi14 + 0.50 * (p_drop24h - p_upside24h) - 2.0 * slip1kPct >= 0.71`)

## Benchmark & Architecture Selection Summary
Evaluated on the exact same 24h-purged Test split (`25,783` states):
- **Adopted (Round 3):** Multi-head **LightGBM + XGBoost (`hist`)** linear tree folding across `drop4h`, `drop12h`, `drop24h`, and `optSl24h` alongside **1D-CNN + ResMLP** and **Analog k-NN**, paired with causal inner-val early-stopped OOF, LogLoss regime-consistent stacking, pure 4-block LOBO temperature calibration, and slippage-aware exit filtering — beating Round 2 on every Test metric (`drop4h` `0.7757 -> 0.7781`, `drop12h` `0.7190 -> 0.7217`, `drop24h` `0.6908 -> 0.6932`, `upside24h` `0.7823 -> 0.7855`, `ECE` `0.0359 -> 0.0309`, `Brier` `0.1925 -> 0.1921`, `3/3` precision `65.90% -> 65.96%`, and 24h PnL `+0.1968% -> +0.2056%`) inside `0.972 MB` (`< 1.5 MB`) and `< 15ms` TS inference.
- **Not Adopted at Runtime:** **Multi-Scale Dilated 1D-CNN** (`drop24h` `0.6827`, `ECE` `0.0575`) and **Conv1d + GRU Hybrid** (`drop4h` `0.7665`, `upside24h` `0.7718`, but `drop24h` `0.6644` and `ECE` `0.0824` — regressed stacked `drop24h` to `0.6827` and `ECE` to `0.0452`). Multi-horizon `drop4h`/`drop12h` terms inside the 24h PnL exit filter were also rejected on causal OOF+Val because 4h `-3%` dips frequently mean-revert within 24h.

## Safety Guardrails & Limitations
- Runtime TypeScript inference (`packages/shared/src/exitEnsemble.ts`) applies a deterministic RugCheck hard safety cap when `criticalRiskFlag`, `insiderRiskFlag`, or unlocked LP `< 10%` is detected.
- Crypto volatility regimes shift rapidly; models are designed for periodic retraining via `.github/workflows/train-exit-model.yml`.
- Not financial advice; outputs represent calibrated historical probability estimates.
