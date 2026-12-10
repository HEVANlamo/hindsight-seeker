# Model Card — Hindsight Exit Timing Ensemble (v1.0.0)

## Model Overview
Pure-TypeScript runtime inference backed by offline-trained weights in `packages/shared/src/model/ensembleArtifacts.json` (818,969 bytes / 0.781 MB uncompressed).

- **Model A (1D-CNN + ResMLP):** PyTorch `Conv1d(6->24, k=5) -> Conv1d(24->32, k=3) -> GlobalAvg/MaxPool(64)` fused with `Linear(24->48) -> LayerNorm -> ResBlock(48)` -> `Linear(112->48) -> Linear(48->6)`.
- **Model B (LightGBM):** 6 gradient-boosted tree heads (`max_depth=3..5`, `num_leaves=7..23`, Val early stopping) over 36 features (24 tabular + 12 sequence summary), exported as flat preorder node arrays.
- **Model C (Historical Analog k-NN):** 1,600 prior-preserving real Train states across 10 temporal blocks quantized to int8 (`quantScale=32.0`) over 16 Val-selected features (`Top-100` cosine similarity).
- **Meta-Stacker:** 4-forward-block variance-standardized causal OOF+Val stacker + 4-block LOBO CV Temp/Platt (`T=1.0753`).

## Training Data & Causality
- **Source:** Real Solana DEX hourly & daily OHLCV (94 established liquid pools (>=1,200 hourly candles, filtered for corrupted single-hour >2x DEX feed glitches), 174,582 hourly states), aligned SOL & BTC hourly klines, RugCheck summaries, and DexScreener liquidity/metadata.
- **Zero-Leakage Guarantees:** Chronological walk-forward split with 24-hour (`86,400s`) purge gaps at both Train/Val and Val/Test boundaries; 4-fold purged temporal OOF stacking inside Train; daily candles included in `rangePos30d` only when fully closed (`day_ts + 86400 <= t`); orderflow features frozen to neutral defaults in historical training rows.

## Observed Test Performance
- **Test `drop24h` ROC-AUC:** 0.6908 (CNN 0.6745 / LightGBM 0.6937 / Analog 0.6618)
- **Test `drop4h` ROC-AUC:** 0.7655
- **Test `drop12h` ROC-AUC:** 0.7182
- **Test `upside24h` ROC-AUC:** 0.7814
- **Test `drop24h` Calibration:** Brier = 0.1925 (Skill +10.53%, vs 0.1929 uncalibrated), 10-bin ECE = 0.0359 (vs 0.0412 uncalibrated)
- **High-Conviction 3/3 Precision:** 65.90% (2,079 signals vs 31.34% base rate)
- **After-Slippage 24h PnL:** +0.1941% mean / +0.0212 risk-adj vs +0.1826% RSI(14) and +0.1361% Buy & Hold

## Safety Guardrails & Limitations
- Runtime TypeScript inference (`packages/shared/src/exitEnsemble.ts`) applies a deterministic RugCheck hard safety cap when `criticalRiskFlag`, `insiderRiskFlag`, or unlocked LP `< 10%` is detected.
- Crypto volatility regimes shift rapidly; models are designed for periodic retraining via `.github/workflows/train-exit-model.yml`.
- Not financial advice; outputs represent calibrated historical probability estimates.
