# Model Card — TapCheck Hindsight Exit Timing Ensemble (v1.0.0)

## Model Overview
Pure-TypeScript runtime inference backed by offline-trained weights in `packages/shared/src/model/ensembleArtifacts.json` (809,898 bytes / 0.772 MB uncompressed).

- **Model A (1D-CNN + ResMLP):** PyTorch `Conv1d(6->24, k=5) -> Conv1d(24->32, k=3) -> GlobalAvg/MaxPool(64)` fused with `Linear(24->48) -> LayerNorm -> ResBlock(48)` -> `Linear(112->48) -> Linear(48->6)`.
- **Model B (LightGBM):** 6 gradient-boosted tree heads (`max_depth=4`, `num_leaves=15`) over 36 features (24 tabular + 12 sequence summary), exported as flat preorder node arrays.
- **Model C (Historical Analog k-NN):** 1,600 stratified real Train states quantized to int8 (`quantScale=32.0`) over 16 features (`Top-50` cosine similarity).
- **Meta-Stacker:** LogisticRegression + temperature scaling (`T=0.975`) + Isotonic calibration fitted strictly on the Validation split.

## Training Data & Causality
- **Source:** Real Solana DEX hourly & daily OHLCV (93 liquid pools), aligned SOL & BTC hourly klines, RugCheck summaries, and DexScreener liquidity/metadata.
- **Zero-Leakage Guarantees:** Chronological walk-forward split with 24-hour (`86,400s`) purge gaps at both Train/Val and Val/Test boundaries; daily candles included in `rangePos30d` only when fully closed (`day_ts + 86400 <= t`); orderflow features frozen to neutral defaults in historical training rows.

## Observed Test Performance
- **Test `drop24h` ROC-AUC:** 0.6607 (CNN 0.6452 / LightGBM 0.6886 / Analog 0.5932)
- **Test `drop4h` ROC-AUC:** 0.7517
- **Test `drop12h` ROC-AUC:** 0.6880
- **Test `upside24h` ROC-AUC:** 0.7097
- **Test `drop24h` Calibration:** Brier = 0.1744, 10-bin ECE = 0.1515
- **High-Conviction 3/3 Precision:** 64.67% (433 signals vs 18.41% base rate)

## Safety Guardrails & Limitations
- Runtime TypeScript inference (`packages/shared/src/exitEnsemble.ts`) applies a deterministic RugCheck hard safety cap when `criticalRiskFlag`, `insiderRiskFlag`, or unlocked LP `< 10%` is detected.
- Crypto volatility regimes shift rapidly; models are designed for periodic retraining via `.github/workflows/train-exit-model.yml`.
- Not financial advice; outputs represent calibrated historical probability estimates.
