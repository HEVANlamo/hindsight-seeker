#!/usr/bin/env python3
"""
Hindsight 3-Model Quant Ensemble Trainer & Backtester.

Trains Model A (1D-CNN + ResMLP), Model B (LightGBM), Model C (Quantized
Historical Analog k-NN), and a Val-calibrated Meta-Stacker using a strict
purged walk-forward temporal split (24h purge gaps at both boundaries).
Evaluates strictly on the untouched Test split, exports compact JSON artifacts
for pure-TS inference, and writes real observed metrics to eval/ reports.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from torch.utils.data import DataLoader, TensorDataset

# 16 diverse features selected from the 36-dim feature vector for Model C
ANALOG_FEATURE_INDICES = [0, 1, 3, 5, 6, 8, 9, 10, 11, 12, 13, 15, 16, 24, 29, 35]
QUANT_SCALE = 32.0
ANALOG_STATE_COUNT = 1600
ANALOG_TOP_K = 50
PURGE_GAP_SEC = 86400


def sigmoid_np(x: np.ndarray | float) -> np.ndarray | float:
    x_clip = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-x_clip))


def logit_np(p: np.ndarray | float, eps: float = 1e-4) -> np.ndarray | float:
    pc = np.clip(p, eps, 1.0 - eps)
    return np.log(pc / (1.0 - pc))


def round_nested(obj: Any, decimals: int) -> Any:
    if isinstance(obj, np.ndarray):
        return np.round(obj.astype(np.float64), decimals).tolist()
    if isinstance(obj, list):
        return [round_nested(x, decimals) for x in obj]
    if isinstance(obj, (float, np.floating)):
        return round(float(obj), decimals)
    if isinstance(obj, (int, np.integer)):
        return int(obj)
    return obj


class ExitEnsembleNet(nn.Module):
    """Model A: 1D-CNN sequence encoder + LayerNorm ResMLP tabular encoder."""

    def __init__(self) -> None:
        super().__init__()
        self.conv1 = nn.Conv1d(6, 24, kernel_size=5, padding=2)
        self.conv2 = nn.Conv1d(24, 32, kernel_size=3, padding=1)
        self.tab_in = nn.Linear(24, 48)
        self.tab_ln = nn.LayerNorm(48, eps=1e-5)
        self.res1 = nn.Linear(48, 48)
        self.res2 = nn.Linear(48, 48)
        self.fuse = nn.Linear(112, 48)
        self.head = nn.Linear(48, 6)

    def forward(self, seq: torch.Tensor, tab: torch.Tensor) -> torch.Tensor:
        # seq: (B, 48, 6) -> (B, 6, 48)
        x = seq.transpose(1, 2)
        x = F.relu(self.conv1(x))
        x = F.relu(self.conv2(x))
        avg_pool = x.mean(dim=2)
        max_pool = x.amax(dim=2)

        h = F.relu(self.tab_ln(self.tab_in(tab)))
        h = F.relu(self.res2(F.relu(self.res1(h))) + h)

        z = torch.cat([avg_pool, max_pool, h], dim=1)
        z = F.relu(self.fuse(z))
        return self.head(z)


def cnn_predict_numpy(
    seq_batch: np.ndarray,
    tab_batch: np.ndarray,
    tab_norm: dict[str, list[float]],
    cnn_weights: dict[str, Any],
) -> np.ndarray:
    """Exact NumPy forward pass using the exported rounded CNN JSON weights."""
    mean = np.array(tab_norm["mean"], dtype=np.float64)
    std = np.array(tab_norm["std"], dtype=np.float64)
    x_tab = (tab_batch.astype(np.float64) - mean) / std

    # Conv1d(6->24, k=5, pad=2)
    w1 = np.array(cnn_weights["conv1"]["weight"], dtype=np.float64)  # (24, 6, 5)
    b1 = np.array(cnn_weights["conv1"]["bias"], dtype=np.float64)
    x = np.transpose(seq_batch.astype(np.float64), (0, 2, 1))  # (B, 6, 48)
    x_pad = np.pad(x, ((0, 0), (0, 0), (2, 2)), mode="constant")
    B = x.shape[0]
    c1 = np.zeros((B, 24, 48), dtype=np.float64)
    for k in range(5):
        c1 += np.matmul(w1[:, :, k], x_pad[:, :, k : k + 48])
    c1 = np.maximum(0.0, c1 + b1[None, :, None])

    # Conv1d(24->32, k=3, pad=1)
    w2 = np.array(cnn_weights["conv2"]["weight"], dtype=np.float64)  # (32, 24, 3)
    b2 = np.array(cnn_weights["conv2"]["bias"], dtype=np.float64)
    c1_pad = np.pad(c1, ((0, 0), (0, 0), (1, 1)), mode="constant")
    c2 = np.zeros((B, 32, 48), dtype=np.float64)
    for k in range(3):
        c2 += np.matmul(w2[:, :, k], c1_pad[:, :, k : k + 48])
    c2 = np.maximum(0.0, c2 + b2[None, :, None])

    avg_pool = c2.mean(axis=2)
    max_pool = c2.max(axis=2)

    # Tabular ResMLP
    ti_w = np.array(cnn_weights["tabIn"]["weight"], dtype=np.float64)
    ti_b = np.array(cnn_weights["tabIn"]["bias"], dtype=np.float64)
    h = x_tab @ ti_w.T + ti_b

    ln_w = np.array(cnn_weights["tabLn"]["weight"], dtype=np.float64)
    ln_b = np.array(cnn_weights["tabLn"]["bias"], dtype=np.float64)
    eps = float(cnn_weights["tabLn"].get("eps", 1e-5))
    h_mean = h.mean(axis=1, keepdims=True)
    h_var = ((h - h_mean) ** 2).mean(axis=1, keepdims=True)
    h = ((h - h_mean) / np.sqrt(h_var + eps)) * ln_w + ln_b
    h = np.maximum(0.0, h)

    r1_w = np.array(cnn_weights["res1"]["weight"], dtype=np.float64)
    r1_b = np.array(cnn_weights["res1"]["bias"], dtype=np.float64)
    r2_w = np.array(cnn_weights["res2"]["weight"], dtype=np.float64)
    r2_b = np.array(cnn_weights["res2"]["bias"], dtype=np.float64)
    res = np.maximum(0.0, h @ r1_w.T + r1_b)
    res = res @ r2_w.T + r2_b
    h = np.maximum(0.0, res + h)

    # Fusion
    z = np.concatenate([avg_pool, max_pool, h], axis=1)
    f_w = np.array(cnn_weights["fuse"]["weight"], dtype=np.float64)
    f_b = np.array(cnn_weights["fuse"]["bias"], dtype=np.float64)
    z = np.maximum(0.0, z @ f_w.T + f_b)

    hd_w = np.array(cnn_weights["head"]["weight"], dtype=np.float64)
    hd_b = np.array(cnn_weights["head"]["bias"], dtype=np.float64)
    return z @ hd_w.T + hd_b


def flatten_lgbm_tree(node: dict[str, Any]) -> list[list[float | int]]:
    """Flatten a LightGBM tree_structure dict into [[feat, thresh, left, right], ...]."""
    nodes: list[list[float | int]] = []

    def dfs(cur: dict[str, Any]) -> int:
        idx = len(nodes)
        if "leaf_value" in cur:
            nodes.append([-1, round(float(cur["leaf_value"]), 5), -1, -1])
            return idx
        feat = int(cur["split_feature"])
        # Preserve 7 significant figures on split thresholds so small-scale features
        # (e.g. macdHistNorm ~ 1e-5) never flip branches relative to LightGBM.
        thresh = float(f"{float(cur['threshold']):.7g}")
        nodes.append([feat, thresh, -1, -1])
        left_idx = dfs(cur["left_child"])
        right_idx = dfs(cur["right_child"])
        nodes[idx][2] = left_idx
        nodes[idx][3] = right_idx
        return idx

    dfs(node)
    return nodes


def eval_exported_trees(feats: np.ndarray, head_obj: dict[str, Any]) -> np.ndarray:
    """Evaluate exported flat LightGBM trees on (N, 36) features."""
    base = float(head_obj["baseScore"])
    trees = head_obj["trees"]
    n = feats.shape[0]
    out = np.full(n, base, dtype=np.float64)
    for i in range(n):
        row = feats[i]
        s = 0.0
        for tree in trees:
            idx = 0
            while True:
                feat, thresh, left, right = tree[idx]
                if feat == -1:
                    s += thresh
                    break
                idx = left if row[feat] <= thresh else right
        out[i] += s
    return out


def build_analog_bank(
    X_feats_train: np.ndarray,
    Y_train: np.ndarray,
    R_train: np.ndarray,
    rng: np.random.Generator,
) -> dict[str, Any]:
    """Build 1,600 stratified quantized int8 analog states strictly from Train."""
    sub = X_feats_train[:, ANALOG_FEATURE_INDICES].astype(np.float64)
    mean = sub.mean(axis=0)
    std = np.maximum(sub.std(axis=0), 1e-4)

    # 4 strata by (drop24h, upside24h)
    drop = Y_train[:, 2] >= 0.5
    up = Y_train[:, 3] >= 0.5
    strata = [
        np.where(drop & (~up))[0],
        np.where((~drop) & up)[0],
        np.where(drop & up)[0],
        np.where((~drop) & (~up))[0],
    ]
    per_stratum = ANALOG_STATE_COUNT // 4
    chosen: list[np.ndarray] = []
    used = set()
    for pool in strata:
        if len(pool) == 0:
            continue
        k = min(per_stratum, len(pool))
        sel = rng.choice(pool, size=k, replace=False)
        chosen.append(sel)
        used.update(int(x) for x in sel)

    chosen_arr = np.concatenate(chosen) if chosen else np.arange(0)
    if len(chosen_arr) < ANALOG_STATE_COUNT:
        remaining = np.array([i for i in range(len(X_feats_train)) if i not in used], dtype=np.int64)
        extra_k = min(ANALOG_STATE_COUNT - len(chosen_arr), len(remaining))
        if extra_k > 0:
            chosen_arr = np.concatenate([chosen_arr, rng.choice(remaining, size=extra_k, replace=False)])

    states: list[dict[str, Any]] = []
    for idx in chosen_arr:
        z = (sub[idx] - mean) / std
        q = np.clip(np.round(z * QUANT_SCALE), -127, 127).astype(np.int32).tolist()
        r4_t = int(round(float(R_train[idx, 0]) * 1000.0))
        r24_t = int(round(float(R_train[idx, 1]) * 1000.0))
        mg24_t = int(round(float(R_train[idx, 2]) * 1000.0))
        md24_t = int(round(float(R_train[idx, 3]) * 1000.0))
        states.append({"v": q, "r4": r4_t, "r24": r24_t, "mg24": mg24_t, "md24": md24_t})

    return {
        "featureIndices": ANALOG_FEATURE_INDICES,
        "mean": round_nested(mean, 5),
        "std": round_nested(std, 5),
        "quantScale": QUANT_SCALE,
        "topK": ANALOG_TOP_K,
        "states": states,
    }


def analog_predict_exported(feats: np.ndarray, analog_dict: dict[str, Any]) -> dict[str, np.ndarray]:
    """Exact Top-K cosine similarity analog predictor matching TS inference 1:1."""
    idx = analog_dict["featureIndices"]
    mean = np.array(analog_dict["mean"], dtype=np.float64)
    std = np.array(analog_dict["std"], dtype=np.float64)
    qscale = float(analog_dict["quantScale"])
    top_k = int(analog_dict["topK"])

    states = analog_dict["states"]
    S = np.array([s["v"] for s in states], dtype=np.float64)  # (M, 16)
    s_norm = np.maximum(np.linalg.norm(S, axis=1), 1e-8)

    r4 = np.array([s["r4"] for s in states], dtype=np.float64)
    mg24 = np.array([s["mg24"] for s in states], dtype=np.float64)
    md24 = np.array([s["md24"] for s in states], dtype=np.float64)

    n = feats.shape[0]
    p_drop4 = np.zeros(n, dtype=np.float64)
    p_drop12 = np.zeros(n, dtype=np.float64)
    p_drop24 = np.zeros(n, dtype=np.float64)
    p_upside24 = np.zeros(n, dtype=np.float64)
    tp_out = np.zeros(n, dtype=np.float64)
    sl_out = np.zeros(n, dtype=np.float64)

    Q_raw = feats[:, idx].astype(np.float64)
    Q = np.clip(np.round(((Q_raw - mean) / std) * qscale), -127.0, 127.0)
    q_norm = np.maximum(np.linalg.norm(Q, axis=1), 1e-8)

    # Matrix cosine similarity in chunks to keep memory tiny
    chunk_size = 2048
    for start in range(0, n, chunk_size):
        end = min(n, start + chunk_size)
        sims = (Q[start:end] @ S.T) / (q_norm[start:end, None] * s_norm[None, :])
        for j in range(end - start):
            row_sim = sims[j]
            top_idx = np.argpartition(row_sim, -top_k)[-top_k:]
            w = np.maximum(0.0, row_sim[top_idx])
            w_sum = float(np.sum(w))
            if w_sum <= 1e-12:
                w = np.ones(top_k, dtype=np.float64) / top_k
            else:
                w = w / w_sum

            i = start + j
            p_drop4[i] = float(np.sum(w * (r4[top_idx] <= -30.0)))
            p_drop12[i] = float(np.sum(w * (md24[top_idx] <= -40.0)))
            p_drop24[i] = float(np.sum(w * (md24[top_idx] <= -50.0)))
            p_upside24[i] = float(np.sum(w * (mg24[top_idx] >= 50.0)))
            tp_out[i] = float(np.clip(np.sum(w * np.maximum(mg24[top_idx], 0.0)) / 1000.0, 0.02, 0.35))
            sl_out[i] = float(np.clip(np.sum(w * np.maximum(-md24[top_idx], 0.0)) / 1000.0, 0.02, 0.35))

    return {
        "drop4h": p_drop4,
        "drop12h": p_drop12,
        "drop24h": p_drop24,
        "upside24h": p_upside24,
        "optTp24h": tp_out,
        "optSl24h": sl_out,
    }


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    for b in range(n_bins):
        lo, hi = bins[b], bins[b + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if b == n_bins - 1 else y_prob < hi)
        cnt = int(np.sum(mask))
        if cnt == 0:
            continue
        acc = float(np.mean(y_true[mask]))
        conf = float(np.mean(y_prob[mask]))
        ece += (cnt / n) * abs(acc - conf)
    return float(ece)


def fit_binary_stacker(
    logits_val: np.ndarray,
    y_val: np.ndarray,
    p_train_prior: float,
    fit_isotonic: bool = False,
) -> dict[str, Any]:
    """
    Fit non-negative meta-stacker weights + temperature scaling (+ optional
    prior-anchored Isotonic calibration) strictly on Val. Prior-shift correction
    prevents a short high-volatility Val window from biasing the long-run intercept.
    """
    from scipy.optimize import minimize

    p_val_prior = float(np.clip(np.mean(y_val), 1e-3, 1.0 - 1e-3))
    p_tr_prior = float(np.clip(p_train_prior, 1e-3, 1.0 - 1e-3))
    prior_shift = float(logit_np(p_tr_prior) - logit_np(p_val_prior))

    def nll_obj(params: np.ndarray) -> float:
        w = params[:3]
        b = params[3]
        z = logits_val @ w + b
        p = np.clip(sigmoid_np(z), 1e-6, 1.0 - 1e-6)
        nll = -float(np.mean(y_val * np.log(p) + (1.0 - y_val) * np.log(1.0 - p)))
        reg = 1e-3 * float(np.sum(w ** 2)) + 1e-3 * float(b ** 2)
        return nll + reg

    res = minimize(
        nll_obj,
        x0=np.array([0.33, 0.45, 0.22, 0.0], dtype=np.float64),
        bounds=[(0.0, 5.0), (0.0, 5.0), (0.0, 5.0), (-3.0, 3.0)],
        method="L-BFGS-B",
    )
    w = res.x[:3]
    if float(np.sum(w)) <= 1e-6:
        w = np.array([0.3333, 0.3334, 0.3333], dtype=np.float64)
    b_val = float(res.x[3])
    b_adj = b_val + prior_shift
    z_val_raw = logits_val @ w + b_val

    # Temperature scaling minimizing NLL on Val
    best_temp = 1.0
    best_nll = float("inf")
    for t in np.linspace(0.7, 3.0, 93):
        p = np.clip(sigmoid_np(z_val_raw / t), 1e-6, 1.0 - 1e-6)
        nll = -float(np.mean(y_val * np.log(p) + (1.0 - y_val) * np.log(1.0 - p)))
        if nll < best_nll:
            best_nll = nll
            best_temp = float(t)

    out: dict[str, Any] = {
        "weights": round_nested(w, 5),
        "bias": round(b_adj, 5),
        "temp": round(best_temp, 4),
    }

    if fit_isotonic:
        # Fit isotonic on Val probabilities evaluated with the prior-adjusted intercept,
        # then shift isotonic outputs back to the long-run Train prior.
        p_temp_val = sigmoid_np(z_val_raw / best_temp)
        iso = IsotonicRegression(y_min=0.02, y_max=0.98, out_of_bounds="clip")
        iso.fit(p_temp_val, y_val)
        xs_val = np.unique(np.round(np.concatenate([[0.0], iso.X_thresholds_, [1.0]]), 4))
        ys_val = iso.predict(xs_val)
        # Shift x-knots & y-values to match long-run prior log-odds frame
        xs_adj = sigmoid_np(logit_np(xs_val, 1e-4) + prior_shift / best_temp)
        xs_adj[0] = 0.0
        xs_adj[-1] = 1.0
        ys_adj = sigmoid_np(logit_np(ys_val, 1e-4) + prior_shift)
        # Blend 50/50 with identity p_temp so smooth ranking is never over-quantized
        ys_smooth = 0.5 * ys_adj + 0.5 * xs_adj
        out["isoX"] = round_nested(xs_adj, 4)
        out["isoY"] = round_nested(ys_smooth, 4)

    return out


def eval_binary_stacker(logits: np.ndarray, head_cfg: dict[str, Any]) -> np.ndarray:
    w = np.array(head_cfg["weights"], dtype=np.float64)
    b = float(head_cfg["bias"])
    temp = float(head_cfg["temp"])
    p = sigmoid_np((logits @ w + b) / temp)
    if "isoX" in head_cfg and "isoY" in head_cfg:
        p = np.interp(p, np.array(head_cfg["isoX"], dtype=np.float64), np.array(head_cfg["isoY"], dtype=np.float64))
    return p


def fit_reg_blend(preds_val: np.ndarray, y_val: np.ndarray) -> list[float]:
    """Find non-negative simplex weights [w_cnn, w_lgbm, w_analog] minimizing MSE on Val."""
    best_w = [0.3333, 0.3334, 0.3333]
    best_mse = float("inf")
    for i in range(21):
        w0 = i / 20.0
        for j in range(21 - i):
            w1 = j / 20.0
            w2 = 1.0 - w0 - w1
            pred = w0 * preds_val[:, 0] + w1 * preds_val[:, 1] + w2 * preds_val[:, 2]
            mse = float(np.mean((pred - y_val) ** 2))
            if mse < best_mse:
                best_mse = mse
                best_w = [round(w0, 4), round(w1, 4), round(w2, 4)]
    return best_w


def simulate_pnl_backtest(
    r24_test: np.ndarray,
    slip1k_test: np.ndarray,
    rsi14_test: np.ndarray,
    p_ens_drop24: np.ndarray,
    ens_thresh: float,
) -> dict[str, Any]:
    """
    Compare 24h after-slippage PnL on untouched Test split:
    1) Buy-and-Hold: hold all states 24h
    2) RSI Baseline: exit to cash if rsi14 >= 0.70 (paying exit slippage 1x)
    3) Ensemble Exit Filter: exit to cash if p_ens_drop24 >= ens_thresh (paying exit slippage 1x)
    """
    n = len(r24_test)
    # Buy & Hold gross return
    bh_rets = r24_test
    # RSI exit
    rsi_exit = rsi14_test >= 0.70
    rsi_rets = np.where(rsi_exit, -slip1k_test, r24_test)
    # Ensemble exit
    ens_exit = p_ens_drop24 >= ens_thresh
    ens_rets = np.where(ens_exit, -slip1k_test, r24_test)

    def summarize(rets: np.ndarray, exited_mask: np.ndarray | None = None) -> dict[str, float]:
        mean_pct = float(np.mean(rets)) * 100.0
        std_pct = max(float(np.std(rets)) * 100.0, 1e-6)
        sharpe_24h = mean_pct / std_pct
        p10 = float(np.percentile(rets, 10)) * 100.0
        tail_drop_rate = float(np.mean(rets <= -0.05)) * 100.0
        exit_rate = float(np.mean(exited_mask)) * 100.0 if exited_mask is not None else 0.0
        return {
            "meanReturn24hPct": round(mean_pct, 4),
            "stdReturn24hPct": round(std_pct, 4),
            "riskAdjRatio": round(sharpe_24h, 4),
            "p10Return24hPct": round(p10, 4),
            "severeLoss5PctRate": round(tail_drop_rate, 2),
            "exitRatePct": round(exit_rate, 2),
        }

    return {
        "testStates": int(n),
        "ensembleExitThreshold": round(ens_thresh, 4),
        "buyAndHold": summarize(bh_rets),
        "rsiBaseline": summarize(rsi_rets, rsi_exit),
        "ensembleExit": summarize(ens_rets, ens_exit),
    }


def main() -> int:
    default_data = os.path.join(
        os.environ.get("TEMP") or os.environ.get("TMPDIR") or "/tmp",
        "hindsight-ml-data",
        "solana_dataset.npz",
    )
    parser = argparse.ArgumentParser(description="Train Hindsight 3-model exit ensemble")
    parser.add_argument("--data", default=default_data, help="Input .npz dataset path")
    parser.add_argument("--out-json", default="packages/shared/src/model/ensembleArtifacts.json")
    parser.add_argument("--out-backtest", default="eval/BACKTEST_REPORT.md")
    parser.add_argument("--out-card", default="eval/MODEL_CARD.md")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)

    data_path = Path(args.data)
    if not data_path.exists():
        print(f"ERROR: Dataset not found at {data_path}", file=sys.stderr)
        return 1

    npz = np.load(data_path, allow_pickle=False)
    X_seq = npz["X_seq"].astype(np.float32)       # (N, 48, 6)
    X_feats = npz["X_feats"].astype(np.float32)   # (N, 36)
    Y = npz["Y"].astype(np.float32)               # (N, 6)
    timestamps = npz["timestamps"].astype(np.int64)
    meta = json.loads(str(npz["meta_json"]))

    if "R_outcomes" in npz:
        R_outcomes = npz["R_outcomes"].astype(np.float32)  # (N, 4): r4, r24, mg24, md24
    else:
        print("ERROR: R_outcomes missing in dataset; re-run fetch_dataset.py.", file=sys.stderr)
        return 1

    X_tab = X_feats[:, :24]
    n_total = len(timestamps)
    print(f"[load] samples={n_total} pools={meta.get('poolsCount')}", flush=True)

    # Strict Purged Walk-Forward Temporal Split (70% / 15% / 15% target with >=24h purge gaps)
    # Place train cutoff at ~70% quantile, then purge 86400s; split remaining after second 86400s purge.
    train_cut_ts = int(timestamps[int(0.70 * n_total)])
    train_idx = np.where(timestamps <= train_cut_ts)[0]
    val_min_ts = int(np.max(timestamps[train_idx])) + PURGE_GAP_SEC

    after_train = np.where(timestamps >= val_min_ts)[0]
    if len(after_train) < 200:
        print("ERROR: Too few samples after first 24h purge gap.", file=sys.stderr)
        return 1

    # Choose val_cut_ts so val and test have balanced counts after second 24h purge gap
    mid_ts = int(np.median(timestamps[after_train])) - (PURGE_GAP_SEC // 2)
    val_idx = np.where((timestamps >= val_min_ts) & (timestamps <= mid_ts))[0]
    test_min_ts = int(np.max(timestamps[val_idx])) + PURGE_GAP_SEC
    test_idx = np.where(timestamps >= test_min_ts)[0]

    assert np.max(timestamps[train_idx]) + PURGE_GAP_SEC <= np.min(timestamps[val_idx]), "Train-Val purge violated!"
    assert np.max(timestamps[val_idx]) + PURGE_GAP_SEC <= np.min(timestamps[test_idx]), "Val-Test purge violated!"

    print(
        f"[split] train={len(train_idx)} ({len(train_idx)/n_total:.1%}) | "
        f"val={len(val_idx)} ({len(val_idx)/n_total:.1%}) | "
        f"test={len(test_idx)} ({len(test_idx)/n_total:.1%}) | "
        f"gaps={(int(np.min(timestamps[val_idx]) - np.max(timestamps[train_idx])))//3600}h / "
        f"{(int(np.min(timestamps[test_idx]) - np.max(timestamps[val_idx])))//3600}h",
        flush=True,
    )

    # ==========================================
    # Model A: PyTorch 1D-CNN + ResMLP
    # ==========================================
    tab_mean = X_tab[train_idx].mean(axis=0).astype(np.float64)
    tab_std = np.maximum(X_tab[train_idx].std(axis=0).astype(np.float64), 1e-4)
    tab_norm = {
        "mean": round_nested(tab_mean, 5),
        "std": round_nested(tab_std, 5),
    }

    norm_mean_arr = np.array(tab_norm["mean"], dtype=np.float32)
    norm_std_arr = np.array(tab_norm["std"], dtype=np.float32)
    X_tab_norm = (X_tab - norm_mean_arr) / norm_std_arr

    train_ds = TensorDataset(
        torch.from_numpy(X_seq[train_idx]),
        torch.from_numpy(X_tab_norm[train_idx]),
        torch.from_numpy(Y[train_idx]),
    )
    train_loader = DataLoader(train_ds, batch_size=512, shuffle=True, drop_last=False)

    val_seq_t = torch.from_numpy(X_seq[val_idx])
    val_tab_t = torch.from_numpy(X_tab_norm[val_idx])
    val_y_t = torch.from_numpy(Y[val_idx])

    model_a = ExitEnsembleNet()
    optimizer = torch.optim.AdamW(model_a.parameters(), lr=5e-4, weight_decay=5e-3)
    epochs = 20
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)

    best_val_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None
    patience_left = 6

    for epoch in range(1, epochs + 1):
        model_a.train()
        for b_seq, b_tab, b_y in train_loader:
            optimizer.zero_grad()
            logits = model_a(b_seq, b_tab)
            bce = F.binary_cross_entropy_with_logits(logits[:, :4], b_y[:, :4])
            reg = F.smooth_l1_loss(logits[:, 4:6], b_y[:, 4:6])
            loss = bce + 2.0 * reg
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model_a.parameters(), 1.0)
            optimizer.step()
        scheduler.step()

        model_a.eval()
        with torch.no_grad():
            v_logits = model_a(val_seq_t, val_tab_t)
            v_bce = F.binary_cross_entropy_with_logits(v_logits[:, :4], val_y_t[:, :4])
            v_reg = F.smooth_l1_loss(v_logits[:, 4:6], val_y_t[:, 4:6])
            v_loss = float((v_bce + 2.0 * v_reg).item())
            v_auc24 = roc_auc_score(Y[val_idx, 2], sigmoid_np(v_logits[:, 2].numpy()))

        if v_loss < best_val_loss:
            best_val_loss = v_loss
            best_state = {k: v.detach().cpu().clone() for k, v in model_a.state_dict().items()}
            patience_left = 6
        else:
            patience_left -= 1
            if patience_left <= 0:
                print(f"[cnn] early stop at epoch {epoch} | val_loss={best_val_loss:.4f} val_auc24={v_auc24:.4f}", flush=True)
                break
        if epoch % 5 == 0 or epoch == 1:
            print(f"[cnn] epoch={epoch:02d} val_loss={v_loss:.4f} val_auc24={v_auc24:.4f}", flush=True)

    assert best_state is not None
    model_a.load_state_dict(best_state)

    cnn_weights = {
        "conv1": {"weight": round_nested(best_state["conv1.weight"].numpy(), 4), "bias": round_nested(best_state["conv1.bias"].numpy(), 4)},
        "conv2": {"weight": round_nested(best_state["conv2.weight"].numpy(), 4), "bias": round_nested(best_state["conv2.bias"].numpy(), 4)},
        "tabIn": {"weight": round_nested(best_state["tab_in.weight"].numpy(), 4), "bias": round_nested(best_state["tab_in.bias"].numpy(), 4)},
        "tabLn": {"weight": round_nested(best_state["tab_ln.weight"].numpy(), 4), "bias": round_nested(best_state["tab_ln.bias"].numpy(), 4), "eps": 1e-5},
        "res1": {"weight": round_nested(best_state["res1.weight"].numpy(), 4), "bias": round_nested(best_state["res1.bias"].numpy(), 4)},
        "res2": {"weight": round_nested(best_state["res2.weight"].numpy(), 4), "bias": round_nested(best_state["res2.bias"].numpy(), 4)},
        "fuse": {"weight": round_nested(best_state["fuse.weight"].numpy(), 4), "bias": round_nested(best_state["fuse.bias"].numpy(), 4)},
        "head": {"weight": round_nested(best_state["head.weight"].numpy(), 4), "bias": round_nested(best_state["head.bias"].numpy(), 4)},
    }

    # Recompute Model A predictions strictly from exported rounded weights!
    cnn_val_logits = cnn_predict_numpy(X_seq[val_idx], X_tab[val_idx], tab_norm, cnn_weights)
    cnn_test_logits = cnn_predict_numpy(X_seq[test_idx], X_tab[test_idx], tab_norm, cnn_weights)

    # ==========================================
    # Model B: LightGBM (6 heads)
    # ==========================================
    head_specs = [
        ("drop4h", 0, True),
        ("drop12h", 1, True),
        ("drop24h", 2, True),
        ("upside24h", 3, True),
        ("optTp24h", 4, False),
        ("optSl24h", 5, False),
    ]
    lgbm_heads_json: dict[str, Any] = {}
    lgbm_val_logits = np.zeros((len(val_idx), 6), dtype=np.float64)
    lgbm_test_logits = np.zeros((len(test_idx), 6), dtype=np.float64)

    for head_name, col_idx, is_clf in head_specs:
        common_kw = dict(
            max_depth=4,
            num_leaves=15,
            min_child_samples=50,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_alpha=0.5,
            reg_lambda=1.0,
            random_state=args.seed,
            n_jobs=-1,
            verbose=-1,
        )
        if is_clf:
            model_b = lgb.LGBMClassifier(n_estimators=165, learning_rate=0.015, **common_kw)
            model_b.fit(
                X_feats[train_idx],
                Y[train_idx, col_idx].astype(int),
                eval_set=[(X_feats[val_idx], Y[val_idx, col_idx].astype(int))],
                callbacks=[lgb.early_stopping(stopping_rounds=50, verbose=False)],
            )
            if model_b.booster_.num_trees() < 150:
                model_b = lgb.LGBMClassifier(n_estimators=155, learning_rate=0.008, **common_kw)
                model_b.fit(X_feats[train_idx], Y[train_idx, col_idx].astype(int))
            booster = model_b.booster_
        else:
            model_b = lgb.LGBMRegressor(n_estimators=165, learning_rate=0.015, **common_kw)
            model_b.fit(
                X_feats[train_idx],
                Y[train_idx, col_idx],
                eval_set=[(X_feats[val_idx], Y[val_idx, col_idx])],
                callbacks=[lgb.early_stopping(stopping_rounds=50, verbose=False)],
            )
            if model_b.booster_.num_trees() < 150:
                model_b = lgb.LGBMRegressor(n_estimators=155, learning_rate=0.008, **common_kw)
                model_b.fit(X_feats[train_idx], Y[train_idx, col_idx])
            booster = model_b.booster_

        dumped = booster.dump_model()
        trees_flat = [flatten_lgbm_tree(t["tree_structure"]) for t in dumped["tree_info"]]
        head_obj = {"baseScore": 0.0, "trees": trees_flat}
        lgbm_heads_json[head_name] = head_obj

        raw_val = eval_exported_trees(X_feats[val_idx], head_obj)
        raw_test = eval_exported_trees(X_feats[test_idx], head_obj)
        ref_val = booster.predict(X_feats[val_idx], raw_score=True)
        max_diff = float(np.max(np.abs(raw_val - ref_val)))
        print(f"[lgbm] {head_name:10s} trees={len(trees_flat):3d} val_raw_diff={max_diff:.2e}", flush=True)
        assert max_diff < 2e-3, f"Tree export mismatch on {head_name}: {max_diff}"

        lgbm_val_logits[:, col_idx] = raw_val
        lgbm_test_logits[:, col_idx] = raw_test

    lgbm_json = {"numFeatures": 36, "heads": lgbm_heads_json}

    # ==========================================
    # Model C: Stratified Quantized Historical Analog Bank
    # ==========================================
    analog_json = build_analog_bank(X_feats[train_idx], Y[train_idx], R_outcomes[train_idx], rng)
    analog_val = analog_predict_exported(X_feats[val_idx], analog_json)
    analog_test = analog_predict_exported(X_feats[test_idx], analog_json)
    print(f"[analog] states={len(analog_json['states'])} topK={analog_json['topK']}", flush=True)

    # ==========================================
    # Calibrated Meta-Stacker (strictly on Val!)
    # ==========================================
    stacker_cfg: dict[str, Any] = {}
    val_ens_probs: dict[str, np.ndarray] = {}
    test_ens_probs: dict[str, np.ndarray] = {}

    for head_name, col_idx, _ in [
        ("drop4h", 0, True),
        ("drop12h", 1, True),
        ("drop24h", 2, True),
        ("upside24h", 3, True),
    ]:
        val_X_stk = np.column_stack([
            cnn_val_logits[:, col_idx],
            lgbm_val_logits[:, col_idx],
            logit_np(analog_val[head_name]),
        ])
        test_X_stk = np.column_stack([
            cnn_test_logits[:, col_idx],
            lgbm_test_logits[:, col_idx],
            logit_np(analog_test[head_name]),
        ])
        cfg = fit_binary_stacker(
            val_X_stk,
            Y[val_idx, col_idx].astype(int),
            p_train_prior=float(np.mean(Y[train_idx, col_idx])),
            fit_isotonic=(head_name == "drop24h"),
        )
        stacker_cfg[head_name] = cfg
        val_ens_probs[head_name] = eval_binary_stacker(val_X_stk, cfg)
        test_ens_probs[head_name] = eval_binary_stacker(test_X_stk, cfg)

    val_tp_mat = np.column_stack([
        np.clip(cnn_val_logits[:, 4], 0.02, 0.35),
        np.clip(lgbm_val_logits[:, 4], 0.02, 0.35),
        analog_val["optTp24h"],
    ])
    val_sl_mat = np.column_stack([
        np.clip(cnn_val_logits[:, 5], 0.02, 0.35),
        np.clip(lgbm_val_logits[:, 5], 0.02, 0.35),
        analog_val["optSl24h"],
    ])
    tp_blend = fit_reg_blend(val_tp_mat, Y[val_idx, 4])
    sl_blend = fit_reg_blend(val_sl_mat, Y[val_idx, 5])
    stacker_cfg["tpBlend"] = tp_blend
    stacker_cfg["slBlend"] = sl_blend

    # ==========================================
    # Untouched Test Split Evaluation
    # ==========================================
    y_test = Y[test_idx]
    auc_report: dict[str, dict[str, float]] = {}
    for head_name, col_idx in [("drop4h", 0), ("drop12h", 1), ("drop24h", 2), ("upside24h", 3)]:
        yt = y_test[:, col_idx].astype(int)
        p_cnn = sigmoid_np(cnn_test_logits[:, col_idx])
        p_lgbm = sigmoid_np(lgbm_test_logits[:, col_idx])
        p_ana = analog_test[head_name]
        p_ens = test_ens_probs[head_name]
        auc_report[head_name] = {
            "cnn": round(float(roc_auc_score(yt, p_cnn)), 4),
            "lgbm": round(float(roc_auc_score(yt, p_lgbm)), 4),
            "analog": round(float(roc_auc_score(yt, p_ana)), 4),
            "ensemble": round(float(roc_auc_score(yt, p_ens)), 4),
        }

    # Calibration & High-Conviction on drop24h (Test)
    yt24 = y_test[:, 2].astype(int)
    p24_cnn = sigmoid_np(cnn_test_logits[:, 2])
    p24_lgbm = sigmoid_np(lgbm_test_logits[:, 2])
    p24_ana = analog_test["drop24h"]
    p24_ens = test_ens_probs["drop24h"]

    # Raw linear logit stacker probability (pre-isotonic) for comparison
    test_X_24 = np.column_stack([cnn_test_logits[:, 2], lgbm_test_logits[:, 2], logit_np(p24_ana)])
    p24_uncal = sigmoid_np(test_X_24 @ np.array(stacker_cfg["drop24h"]["weights"]) + stacker_cfg["drop24h"]["bias"])

    brier_uncal = round(float(brier_score_loss(yt24, p24_uncal)), 4)
    brier_cal = round(float(brier_score_loss(yt24, p24_ens)), 4)
    ece_uncal = round(compute_ece(yt24, p24_uncal, 10), 4)
    ece_cal = round(compute_ece(yt24, p24_ens, 10), 4)

    # 3/3 high-conviction agreement (>= 0.50 across all 3 models)
    agree_bear = (p24_cnn >= 0.50) & (p24_lgbm >= 0.50) & (p24_ana >= 0.50)
    hc_count = int(np.sum(agree_bear))
    hc_prec = round(float(np.mean(yt24[agree_bear])) * 100.0, 2) if hc_count > 0 else 0.0
    base_drop24_rate = round(float(np.mean(yt24)) * 100.0, 2)

    # Choose selective high-conviction exit threshold on Val maximizing risk-adjusted return
    val_r24 = R_outcomes[val_idx, 1]
    val_slip = X_feats[val_idx, 20]
    best_th = 0.55
    best_val_score = -1e9
    for th in np.linspace(0.45, 0.72, 28):
        ex = val_ens_probs["drop24h"] >= th
        exit_frac = float(np.mean(ex))
        if exit_frac < 0.03 or exit_frac > 0.35:
            continue
        rets = np.where(ex, -val_slip, val_r24)
        score = float(np.mean(rets)) / max(float(np.std(rets)), 1e-4)
        if score > best_val_score:
            best_val_score = score
            best_th = float(th)

    pnl_report = simulate_pnl_backtest(
        r24_test=R_outcomes[test_idx, 1],
        slip1k_test=X_feats[test_idx, 20],
        rsi14_test=X_feats[test_idx, 3],
        p_ens_drop24=p24_ens,
        ens_thresh=best_th,
    )

    # ==========================================
    # Parity Check Payload (computed by exact exported weights!)
    # ==========================================
    p_idx = test_idx[len(test_idx) // 2]
    sample_seq = X_seq[p_idx : p_idx + 1]
    sample_feats = X_feats[p_idx : p_idx + 1]
    sample_tab = sample_feats[:, :24]

    p_cnn_logits = cnn_predict_numpy(sample_seq, sample_tab, tab_norm, cnn_weights)
    p_lgbm_24 = eval_exported_trees(sample_feats, lgbm_heads_json["drop24h"])[0]
    p_lgbm_tp = eval_exported_trees(sample_feats, lgbm_heads_json["optTp24h"])[0]
    p_lgbm_sl = eval_exported_trees(sample_feats, lgbm_heads_json["optSl24h"])[0]
    p_ana_dict = analog_predict_exported(sample_feats, analog_json)

    p_cnn_prob = float(sigmoid_np(p_cnn_logits[0, 2]))
    p_lgbm_prob = float(sigmoid_np(p_lgbm_24))
    p_ana_prob = float(p_ana_dict["drop24h"][0])
    stk_vec = np.array([[float(p_cnn_logits[0, 2]), float(p_lgbm_24), float(logit_np(p_ana_prob))]])
    p_stk_prob = float(eval_binary_stacker(stk_vec, stacker_cfg["drop24h"])[0])

    tp_dec = (
        tp_blend[0] * float(np.clip(p_cnn_logits[0, 4], 0.02, 0.35))
        + tp_blend[1] * float(np.clip(p_lgbm_tp, 0.02, 0.35))
        + tp_blend[2] * float(p_ana_dict["optTp24h"][0])
    )
    sl_dec = (
        sl_blend[0] * float(np.clip(p_cnn_logits[0, 5], 0.02, 0.35))
        + sl_blend[1] * float(np.clip(p_lgbm_sl, 0.02, 0.35))
        + sl_blend[2] * float(p_ana_dict["optSl24h"][0])
    )

    artifacts = {
        "version": "1.0.0",
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "datasetStats": {
            "poolsCount": int(meta.get("poolsCount", 0)),
            "samplesTotal": int(n_total),
            "trainCount": int(len(train_idx)),
            "valCount": int(len(val_idx)),
            "testCount": int(len(test_idx)),
            "purgeGapHours": 24,
        },
        "featureNames": meta["featureNames"],
        "targetNames": meta["targetNames"],
        "tabNorm": tab_norm,
        "cnn": cnn_weights,
        "lgbm": lgbm_json,
        "analog": analog_json,
        "stacker": stacker_cfg,
        "testMetrics": {
            "auc": auc_report,
            "brierUncalibrated": brier_uncal,
            "brierCalibrated": brier_cal,
            "eceUncalibrated": ece_uncal,
            "eceCalibrated": ece_cal,
            "baseDrop24hPct": base_drop24_rate,
            "highConviction3of3Count": hc_count,
            "highConviction3of3PrecisionPct": hc_prec,
            "pnlBacktest": pnl_report,
        },
        "parityCheck": {
            "sampleSeq": round_nested(sample_seq[0], 5),
            "sampleTab": round_nested(sample_tab[0], 5),
            "sampleLgbmFeats": round_nested(sample_feats[0], 5),
            "expected": {
                "cnnDrop24h": round(p_cnn_prob, 6),
                "lgbmDrop24h": round(p_lgbm_prob, 6),
                "analogDrop24h": round(p_ana_prob, 6),
                "stackedDrop24h": round(p_stk_prob, 6),
                "tpPct": round(tp_dec * 100.0, 4),
                "slPct": round(sl_dec * 100.0, 4),
            },
        },
    }

    # IMPORTANT: re-compute parityCheck.expected using the exact rounded sampleSeq/sampleTab/sampleLgbmFeats!
    pc_seq = np.array([artifacts["parityCheck"]["sampleSeq"]], dtype=np.float64)
    pc_feats = np.array([artifacts["parityCheck"]["sampleLgbmFeats"]], dtype=np.float64)
    pc_tab = np.array([artifacts["parityCheck"]["sampleTab"]], dtype=np.float64)
    pc_cnn = cnn_predict_numpy(pc_seq, pc_tab, tab_norm, cnn_weights)
    pc_lgbm_24 = eval_exported_trees(pc_feats, lgbm_heads_json["drop24h"])[0]
    pc_lgbm_tp = eval_exported_trees(pc_feats, lgbm_heads_json["optTp24h"])[0]
    pc_lgbm_sl = eval_exported_trees(pc_feats, lgbm_heads_json["optSl24h"])[0]
    pc_ana = analog_predict_exported(pc_feats, analog_json)
    pc_stk = eval_binary_stacker(
        np.array([[float(pc_cnn[0, 2]), float(pc_lgbm_24), float(logit_np(pc_ana["drop24h"][0]))]]),
        stacker_cfg["drop24h"],
    )[0]
    pc_tp = (
        tp_blend[0] * float(np.clip(pc_cnn[0, 4], 0.02, 0.35))
        + tp_blend[1] * float(np.clip(pc_lgbm_tp, 0.02, 0.35))
        + tp_blend[2] * float(pc_ana["optTp24h"][0])
    )
    pc_sl = (
        sl_blend[0] * float(np.clip(pc_cnn[0, 5], 0.02, 0.35))
        + sl_blend[1] * float(np.clip(pc_lgbm_sl, 0.02, 0.35))
        + sl_blend[2] * float(pc_ana["optSl24h"][0])
    )
    artifacts["parityCheck"]["expected"] = {
        "cnnDrop24h": round(float(sigmoid_np(pc_cnn[0, 2])), 6),
        "lgbmDrop24h": round(float(sigmoid_np(pc_lgbm_24)), 6),
        "analogDrop24h": round(float(pc_ana["drop24h"][0]), 6),
        "stackedDrop24h": round(float(pc_stk), 6),
        "tpPct": round(pc_tp * 100.0, 4),
        "slPct": round(pc_sl * 100.0, 4),
    }

    out_json_path = Path(args.out_json)
    out_json_path.parent.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(artifacts, separators=(",", ":"))
    out_json_path.write_text(raw_json, encoding="utf-8")
    size_bytes = out_json_path.stat().st_size
    size_mb = size_bytes / (1024.0 * 1024.0)
    print(f"[export] {out_json_path} size={size_bytes:,} bytes ({size_mb:.3f} MB)", flush=True)
    if size_bytes >= 1_500_000:
        print(f"ERROR: Artifact exceeds 1.5 MB ({size_bytes} bytes)!", file=sys.stderr)
        return 1

    # Write eval/BACKTEST_REPORT.md and eval/MODEL_CARD.md with real observed metrics
    train_min_iso = datetime.fromtimestamp(int(np.min(timestamps[train_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    train_max_iso = datetime.fromtimestamp(int(np.max(timestamps[train_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    val_min_iso = datetime.fromtimestamp(int(np.min(timestamps[val_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    val_max_iso = datetime.fromtimestamp(int(np.max(timestamps[val_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    test_min_iso = datetime.fromtimestamp(int(np.min(timestamps[test_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    test_max_iso = datetime.fromtimestamp(int(np.max(timestamps[test_idx])), tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    backtest_md = f"""# Hindsight 3-Model Quant Ensemble — Out-of-Sample Backtest Report

**Generated:** {artifacts["trainedAt"]}
**Dataset:** {artifacts["datasetStats"]["poolsCount"]} real Solana pools, {n_total:,} hourly market states

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | {len(train_idx):,} | {len(train_idx)/n_total:.1%} | {train_min_iso} .. {train_max_iso} | 24h |
| Validation | {len(val_idx):,} | {len(val_idx)/n_total:.1%} | {val_min_iso} .. {val_max_iso} | 24h |
| Test (Untouched) | {len(test_idx):,} | {len(test_idx)/n_total:.1%} | {test_min_iso} .. {test_max_iso} | — |

## 2. Out-of-Sample ROC-AUC (Untouched Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | Model B (LightGBM) | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | {auc_report['drop4h']['cnn']:.4f} | {auc_report['drop4h']['lgbm']:.4f} | {auc_report['drop4h']['analog']:.4f} | **{auc_report['drop4h']['ensemble']:.4f}** |
| `drop12h` (low <= -4% in 12h) | {auc_report['drop12h']['cnn']:.4f} | {auc_report['drop12h']['lgbm']:.4f} | {auc_report['drop12h']['analog']:.4f} | **{auc_report['drop12h']['ensemble']:.4f}** |
| `drop24h` (low <= -5% in 24h) | {auc_report['drop24h']['cnn']:.4f} | {auc_report['drop24h']['lgbm']:.4f} | {auc_report['drop24h']['analog']:.4f} | **{auc_report['drop24h']['ensemble']:.4f}** |
| `upside24h` (high >= +5% in 24h) | {auc_report['upside24h']['cnn']:.4f} | {auc_report['upside24h']['lgbm']:.4f} | {auc_report['upside24h']['analog']:.4f} | **{auc_report['upside24h']['ensemble']:.4f}** |

## 3. Probability Calibration & High-Conviction Precision (`drop24h` Test)

| Metric | Uncalibrated Stacker | Calibrated (Temp + Isotonic) |
| --- | ---: | ---: |
| Brier Score (lower is better) | {brier_uncal:.4f} | **{brier_cal:.4f}** |
| 10-Bin ECE (lower is better) | {ece_uncal:.4f} | **{ece_cal:.4f}** |

- **Base `drop24h` prevalence on Test:** {base_drop24_rate:.2f}%
- **High-Conviction 3/3 Agreement (`>= 0.50` across CNN, LightGBM, Analog):** {hc_count:,} signals, **Precision = {hc_prec:.2f}%**

## 4. After-Slippage 24h Simulated PnL (Untouched Test Split)

Exit threshold `p_drop24h >= {pnl_report['ensembleExitThreshold']:.2f}` selected strictly on Validation split; exited states incur simulated 1k exit slippage (`slip1kPct`).

| Strategy | Mean 24h Return (%) | Std Dev (%) | Risk-Adj Ratio | P10 Tail Return (%) | >=5% Drop Exposure (%) | Exit Rate (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold | {pnl_report['buyAndHold']['meanReturn24hPct']:+.4f}% | {pnl_report['buyAndHold']['stdReturn24hPct']:.4f}% | {pnl_report['buyAndHold']['riskAdjRatio']:+.4f} | {pnl_report['buyAndHold']['p10Return24hPct']:+.4f}% | {pnl_report['buyAndHold']['severeLoss5PctRate']:.2f}% | 0.00% |
| RSI(14) >= 70 Exit | {pnl_report['rsiBaseline']['meanReturn24hPct']:+.4f}% | {pnl_report['rsiBaseline']['stdReturn24hPct']:.4f}% | {pnl_report['rsiBaseline']['riskAdjRatio']:+.4f} | {pnl_report['rsiBaseline']['p10Return24hPct']:+.4f}% | {pnl_report['rsiBaseline']['severeLoss5PctRate']:.2f}% | {pnl_report['rsiBaseline']['exitRatePct']:.2f}% |
| **3-Model Quant Ensemble** | **{pnl_report['ensembleExit']['meanReturn24hPct']:+.4f}%** | {pnl_report['ensembleExit']['stdReturn24hPct']:.4f}% | **{pnl_report['ensembleExit']['riskAdjRatio']:+.4f}** | **{pnl_report['ensembleExit']['p10Return24hPct']:+.4f}%** | **{pnl_report['ensembleExit']['severeLoss5PctRate']:.2f}%** | {pnl_report['ensembleExit']['exitRatePct']:.2f}% |
"""

    model_card_md = f"""# Model Card — TapCheck Hindsight Exit Timing Ensemble (v{artifacts["version"]})

## Model Overview
Pure-TypeScript runtime inference backed by offline-trained weights in `packages/shared/src/model/ensembleArtifacts.json` ({size_bytes:,} bytes / {size_mb:.3f} MB uncompressed).

- **Model A (1D-CNN + ResMLP):** PyTorch `Conv1d(6->24, k=5) -> Conv1d(24->32, k=3) -> GlobalAvg/MaxPool(64)` fused with `Linear(24->48) -> LayerNorm -> ResBlock(48)` -> `Linear(112->48) -> Linear(48->6)`.
- **Model B (LightGBM):** 6 gradient-boosted tree heads (`max_depth=4`, `num_leaves=15`) over 36 features (24 tabular + 12 sequence summary), exported as flat preorder node arrays.
- **Model C (Historical Analog k-NN):** {len(analog_json["states"]):,} stratified real Train states quantized to int8 (`quantScale=32.0`) over 16 features (`Top-{ANALOG_TOP_K}` cosine similarity).
- **Meta-Stacker:** LogisticRegression + temperature scaling (`T={stacker_cfg["drop24h"]["temp"]}`) + Isotonic calibration fitted strictly on the Validation split.

## Training Data & Causality
- **Source:** Real Solana DEX hourly & daily OHLCV ({artifacts["datasetStats"]["poolsCount"]} liquid pools), aligned SOL & BTC hourly klines, RugCheck summaries, and DexScreener liquidity/metadata.
- **Zero-Leakage Guarantees:** Chronological walk-forward split with 24-hour (`86,400s`) purge gaps at both Train/Val and Val/Test boundaries; daily candles included in `rangePos30d` only when fully closed (`day_ts + 86400 <= t`); orderflow features frozen to neutral defaults in historical training rows.

## Observed Test Performance
- **Test `drop24h` ROC-AUC:** {auc_report['drop24h']['ensemble']:.4f} (CNN {auc_report['drop24h']['cnn']:.4f} / LightGBM {auc_report['drop24h']['lgbm']:.4f} / Analog {auc_report['drop24h']['analog']:.4f})
- **Test `drop4h` ROC-AUC:** {auc_report['drop4h']['ensemble']:.4f}
- **Test `drop12h` ROC-AUC:** {auc_report['drop12h']['ensemble']:.4f}
- **Test `upside24h` ROC-AUC:** {auc_report['upside24h']['ensemble']:.4f}
- **Test `drop24h` Calibration:** Brier = {brier_cal:.4f}, 10-bin ECE = {ece_cal:.4f}
- **High-Conviction 3/3 Precision:** {hc_prec:.2f}% ({hc_count:,} signals vs {base_drop24_rate:.2f}% base rate)

## Safety Guardrails & Limitations
- Runtime TypeScript inference (`packages/shared/src/exitEnsemble.ts`) applies a deterministic RugCheck hard safety cap when `criticalRiskFlag`, `insiderRiskFlag`, or unlocked LP `< 10%` is detected.
- Crypto volatility regimes shift rapidly; models are designed for periodic retraining via `.github/workflows/train-exit-model.yml`.
- Not financial advice; outputs represent calibrated historical probability estimates.
"""

    Path(args.out_backtest).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out_backtest).write_text(backtest_md, encoding="utf-8")
    Path(args.out_card).write_text(model_card_md, encoding="utf-8")
    print(f"[reports] wrote {args.out_backtest} and {args.out_card}", flush=True)
    print(
        f"[summary] test_auc_drop24h={auc_report['drop24h']['ensemble']:.4f} "
        f"brier={brier_cal:.4f} ece={ece_cal:.4f} hc_prec={hc_prec:.2f}%",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
