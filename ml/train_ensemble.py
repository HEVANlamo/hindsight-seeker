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
import xgboost as xgb
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from torch.utils.data import DataLoader, TensorDataset

# Candidate 16-feature subsets for Model C (Analog k-NN); best (subset, topK) selected strictly on Val
DEFAULT_ANALOG_FEATURE_INDICES = [0, 1, 3, 5, 6, 8, 9, 10, 11, 12, 13, 15, 16, 24, 29, 35]
CORE_ANALOG_FEATURE_INDICES = [0, 1, 2, 3, 4, 6, 8, 9, 10, 11, 13, 14, 15, 16, 27, 29]
QUANT_SCALE = 32.0
ANALOG_STATE_COUNT = 1600
ANALOG_TOP_K_DEFAULT = 60
PURGE_GAP_SEC = 86400

FIVE_STATE_POLICY_CONFIG: dict[str, Any] = {
    "baseUpside24h": 0.229,
    "baseDrop24h": 0.270,
    "frictionBps": 50,
    "maxTradeCostPct": 3.0,
    "strongBuyMinNetEvPct": 0.40,
    "strongBuyMinRewardRisk": 1.6,
    "strongBuyMaxDrop24h": 0.35,
    "buyMinNetEvPct": 0.0,
    "buyMinRewardRisk": 1.2,
    "pillarWeights": {"trend": 0.35, "momentumPatterns": 0.40, "riskSafety": 0.25},
}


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

    def __init__(self, dropout: float = 0.30) -> None:
        super().__init__()
        self.conv1 = nn.Conv1d(6, 24, kernel_size=5, padding=2)
        self.conv2 = nn.Conv1d(24, 32, kernel_size=3, padding=1)
        self.tab_in = nn.Linear(24, 48)
        self.tab_ln = nn.LayerNorm(48, eps=1e-5)
        self.res1 = nn.Linear(48, 48)
        self.res2 = nn.Linear(48, 48)
        self.fuse = nn.Linear(112, 48)
        self.head = nn.Linear(48, 6)
        self.drop = nn.Dropout(dropout)

    def forward(self, seq: torch.Tensor, tab: torch.Tensor) -> torch.Tensor:
        if self.training:
            seq = seq + 0.005 * torch.randn_like(seq)
            tab = tab + 0.05 * torch.randn_like(tab)
        # seq: (B, 48, 6) -> (B, 6, 48)
        x = seq.transpose(1, 2)
        x = F.relu(self.conv1(x))
        x = F.relu(self.conv2(x))
        avg_pool = x.mean(dim=2)
        max_pool = x.amax(dim=2)

        h = F.relu(self.tab_ln(self.tab_in(tab)))
        h = self.drop(h)
        r = self.drop(F.relu(self.res1(h)))
        h = F.relu(self.res2(r) + h)

        z = torch.cat([avg_pool, max_pool, h], dim=1)
        z = self.drop(F.relu(self.fuse(z)))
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

    # Conv1d(6->C1, k=5, pad=2)
    w1 = np.array(cnn_weights["conv1"]["weight"], dtype=np.float64)
    b1 = np.array(cnn_weights["conv1"]["bias"], dtype=np.float64)
    c1_out, _, k1 = w1.shape
    pad1 = k1 // 2
    x = np.transpose(seq_batch.astype(np.float64), (0, 2, 1))
    x_pad = np.pad(x, ((0, 0), (0, 0), (pad1, pad1)), mode="constant")
    B = x.shape[0]
    c1 = np.zeros((B, c1_out, 48), dtype=np.float64)
    for k in range(k1):
        c1 += np.matmul(w1[:, :, k], x_pad[:, :, k : k + 48])
    c1 = np.maximum(0.0, c1 + b1[None, :, None])

    # Conv1d(C1->C2, k=3, pad=1)
    w2 = np.array(cnn_weights["conv2"]["weight"], dtype=np.float64)
    b2 = np.array(cnn_weights["conv2"]["bias"], dtype=np.float64)
    c2_out, _, k2 = w2.shape
    pad2 = k2 // 2
    c1_pad = np.pad(c1, ((0, 0), (0, 0), (pad2, pad2)), mode="constant")
    c2 = np.zeros((B, c2_out, 48), dtype=np.float64)
    for k in range(k2):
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


def flatten_xgb_tree(node: dict[str, Any]) -> list[list[float | int]]:
    """Flatten an XGBoost JSON tree into [[feat, thresh, left, right], ...] compatible with <= traversal."""
    nodes: list[list[float | int]] = []

    def dfs(cur: dict[str, Any]) -> int:
        idx = len(nodes)
        if "leaf" in cur:
            nodes.append([-1, round(float(cur["leaf"]), 6), -1, -1])
            return idx
        split_str = str(cur["split"])
        feat = int(split_str[1:]) if split_str.startswith("f") else int(split_str)
        thresh = float(np.nextafter(np.float32(cur["split_condition"]), np.float32(-np.inf)))
        nodes.append([feat, thresh, -1, -1])
        children = {c["nodeid"]: c for c in cur["children"]}
        left_idx = dfs(children[cur["yes"]])
        right_idx = dfs(children[cur["no"]])
        nodes[idx][2] = left_idx
        nodes[idx][3] = right_idx
        return idx

    dfs(node)
    return nodes


def parse_xgb_base_score(booster: xgb.Booster, is_clf: bool) -> float:
    cfg = json.loads(booster.save_config())
    bs_raw = cfg["learner"]["learner_model_param"]["base_score"]
    bs_val = float(json.loads(bs_raw)[0]) if bs_raw.startswith("[") else float(bs_raw)
    if is_clf:
        bs_val = min(max(bs_val, 1e-6), 1.0 - 1e-6)
        return math.log(bs_val / (1.0 - bs_val))
    return bs_val


def export_xgb_head(booster: xgb.Booster, is_clf: bool, n_trees: int | None = None) -> dict[str, Any]:
    base_score = round(parse_xgb_base_score(booster, is_clf), 6)
    dumps = booster[:n_trees].get_dump(dump_format="json") if n_trees is not None else booster.get_dump(dump_format="json")
    trees = [flatten_xgb_tree(json.loads(s)) for s in dumps]
    return {"baseScore": base_score, "trees": trees}


def scale_flat_trees(trees: list[list[list[float | int]]], scale: float) -> list[list[list[float | int]]]:
    scaled: list[list[list[float | int]]] = []
    for tree in trees:
        t_copy: list[list[float | int]] = []
        for feat, thresh, left, right in tree:
            if feat == -1:
                t_copy.append([-1, round(float(thresh) * scale, 6), -1, -1])
            else:
                t_copy.append([feat, thresh, left, right])
        scaled.append(t_copy)
    return scaled


def merge_gbdt_heads(
    lgbm_head: dict[str, Any],
    xgb_head: dict[str, Any],
    w_lgbm_rel: float,
    w_xgb_rel: float,
) -> dict[str, Any]:
    """Linearly fold LightGBM + XGBoost flat trees into one schema-compatible GBDT head."""
    merged_base = round(
        w_lgbm_rel * float(lgbm_head["baseScore"]) + w_xgb_rel * float(xgb_head["baseScore"]),
        6,
    )
    merged_trees = scale_flat_trees(lgbm_head["trees"], w_lgbm_rel) + scale_flat_trees(xgb_head["trees"], w_xgb_rel)
    return {"baseScore": merged_base, "trees": merged_trees}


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


def export_cnn_weights(state: dict[str, torch.Tensor]) -> dict[str, Any]:
    return {
        "conv1": {"weight": round_nested(state["conv1.weight"].numpy(), 4), "bias": round_nested(state["conv1.bias"].numpy(), 4)},
        "conv2": {"weight": round_nested(state["conv2.weight"].numpy(), 4), "bias": round_nested(state["conv2.bias"].numpy(), 4)},
        "tabIn": {"weight": round_nested(state["tab_in.weight"].numpy(), 4), "bias": round_nested(state["tab_in.bias"].numpy(), 4)},
        "tabLn": {"weight": round_nested(state["tab_ln.weight"].numpy(), 4), "bias": round_nested(state["tab_ln.bias"].numpy(), 4), "eps": 1e-5},
        "res1": {"weight": round_nested(state["res1.weight"].numpy(), 4), "bias": round_nested(state["res1.bias"].numpy(), 4)},
        "res2": {"weight": round_nested(state["res2.weight"].numpy(), 4), "bias": round_nested(state["res2.bias"].numpy(), 4)},
        "fuse": {"weight": round_nested(state["fuse.weight"].numpy(), 4), "bias": round_nested(state["fuse.bias"].numpy(), 4)},
        "head": {"weight": round_nested(state["head.weight"].numpy(), 4), "bias": round_nested(state["head.bias"].numpy(), 4)},
    }


def train_cnn_model(
    X_seq_tr: np.ndarray,
    X_tab_norm_tr: np.ndarray,
    Y_tr: np.ndarray,
    X_seq_va: np.ndarray | None,
    X_tab_norm_va: np.ndarray | None,
    Y_va: np.ndarray | None,
    epochs: int = 24,
    seed: int = 42,
    tag: str = "cnn",
    quiet: bool = False,
) -> tuple[dict[str, torch.Tensor], float]:
    """Train Model A with warmup + cosine LR, balanced multi-task BCE, and optional Val early stopping."""
    torch.manual_seed(seed)
    g = torch.Generator().manual_seed(seed)
    train_ds = TensorDataset(
        torch.from_numpy(X_seq_tr),
        torch.from_numpy(X_tab_norm_tr),
        torch.from_numpy(Y_tr),
    )
    train_loader = DataLoader(train_ds, batch_size=512, shuffle=True, drop_last=False, generator=g)

    model = ExitEnsembleNet(dropout=0.30)
    base_lr = 4e-4
    optimizer = torch.optim.AdamW(model.parameters(), lr=base_lr, weight_decay=3e-2)
    warmup_epochs = 1
    cosine_epochs = max(1, epochs - warmup_epochs)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=cosine_epochs, eta_min=5e-5)

    head_weights = torch.tensor([1.0, 1.0, 1.4, 1.2], dtype=torch.float32)
    head_w_sum = float(head_weights.sum().item())

    has_val = X_seq_va is not None and X_tab_norm_va is not None and Y_va is not None and len(Y_va) > 0
    if has_val:
        val_seq_t = torch.from_numpy(X_seq_va)
        val_tab_t = torch.from_numpy(X_tab_norm_va)
        val_y_t = torch.from_numpy(Y_va)

    best_sel_score = -float("inf")
    best_state: dict[str, torch.Tensor] | None = None
    patience_left = 4

    for epoch in range(1, epochs + 1):
        if epoch <= warmup_epochs:
            lr_scale = epoch / float(warmup_epochs)
            for pg in optimizer.param_groups:
                pg["lr"] = base_lr * (0.25 + 0.75 * lr_scale)

        model.train()
        for b_seq, b_tab, b_y in train_loader:
            optimizer.zero_grad()
            logits = model(b_seq, b_tab)
            bce_per_elem = F.binary_cross_entropy_with_logits(logits[:, :4], b_y[:, :4], reduction="none")
            bce = (bce_per_elem * head_weights[None, :]).sum(dim=1).mean() / head_w_sum
            reg = F.smooth_l1_loss(logits[:, 4:6], b_y[:, 4:6])
            loss = bce + 1.5 * reg
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()

        if epoch > warmup_epochs:
            scheduler.step()

        if has_val:
            model.eval()
            with torch.no_grad():
                v_logits = model(val_seq_t, val_tab_t)
                v_bce_elem = F.binary_cross_entropy_with_logits(v_logits[:, :4], val_y_t[:, :4], reduction="none")
                v_bce = (v_bce_elem * head_weights[None, :]).sum(dim=1).mean() / head_w_sum
                v_reg = F.smooth_l1_loss(v_logits[:, 4:6], val_y_t[:, 4:6])
                v_loss = float((v_bce + 1.5 * v_reg).item())
                v_logits_np = v_logits.numpy()
                aucs = [
                    float(roc_auc_score(Y_va[:, k].astype(int), sigmoid_np(v_logits_np[:, k])))
                    for k in range(4)
                ]
                mean_auc = float(np.mean(aucs))

            if mean_auc > best_sel_score:
                best_sel_score = mean_auc
                best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
                patience_left = 4
            else:
                patience_left -= 1
                if patience_left <= 0:
                    if not quiet:
                        print(
                            f"[{tag}] early stop ep={epoch} best_mean_auc={best_sel_score:.4f} "
                            f"val_loss={v_loss:.4f} auc24={aucs[2]:.4f}",
                            flush=True,
                        )
                    break
            if not quiet and (epoch % 3 == 0 or epoch == 1):
                print(
                    f"[{tag}] ep={epoch:02d} val_loss={v_loss:.4f} mean_auc={mean_auc:.4f} auc24={aucs[2]:.4f}",
                    flush=True,
                )

    if best_state is None:
        best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    return best_state, best_sel_score


def build_analog_bank(
    X_feats_train: np.ndarray,
    R_train: np.ndarray,
    feature_indices: list[int],
    top_k: int,
    rng: np.random.Generator,
) -> dict[str, Any]:
    """
    Build 1,600 prior-preserving quantized int8 analog states strictly from Train.
    Uniformly samples across 10 chronological temporal blocks (independent of Y)
    so class priors match true market reality across all regimes.
    """
    sub = X_feats_train[:, feature_indices].astype(np.float64)
    mean = sub.mean(axis=0)
    std = np.maximum(sub.std(axis=0), 1e-4)

    n_train = len(X_feats_train)
    n_blocks = 10
    block_edges = np.linspace(0, n_train, n_blocks + 1, dtype=np.int64)
    per_block = ANALOG_STATE_COUNT // n_blocks
    chosen: list[np.ndarray] = []
    used: set[int] = set()
    for b in range(n_blocks):
        pool = np.arange(block_edges[b], block_edges[b + 1], dtype=np.int64)
        if len(pool) == 0:
            continue
        k = min(per_block, len(pool))
        sel = rng.choice(pool, size=k, replace=False)
        chosen.append(sel)
        used.update(int(x) for x in sel)

    chosen_arr = np.concatenate(chosen) if chosen else np.arange(0)
    if len(chosen_arr) < ANALOG_STATE_COUNT:
        remaining = np.array([i for i in range(n_train) if i not in used], dtype=np.int64)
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
        "featureIndices": [int(x) for x in feature_indices],
        "mean": round_nested(mean, 5),
        "std": round_nested(std, 5),
        "quantScale": QUANT_SCALE,
        "topK": int(top_k),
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

    chunk_size = 2048
    for start in range(0, n, chunk_size):
        end = min(n, start + chunk_size)
        sims = (Q[start:end] @ S.T) / (q_norm[start:end, None] * s_norm[None, :])
        for j in range(end - start):
            row_sim = sims[j]
            top_idx = np.argsort(-row_sim, kind="stable")[:top_k]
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


def select_analog_params_on_val(
    X_feats_train: np.ndarray,
    R_train: np.ndarray,
    X_feats_val: np.ndarray,
    Y_val: np.ndarray,
    candidate_feature_sets: list[tuple[str, list[int]]],
    candidate_ks: list[int],
    seed: int,
) -> tuple[list[int], int, dict[str, Any]]:
    """Select best (featureIndices, topK) strictly on Val by mean 4-head ROC-AUC."""
    best_score = (-1.0, -1.0)
    best_feats = candidate_feature_sets[0][1]
    best_k = candidate_ks[0]
    best_bank: dict[str, Any] = {}

    y_val_bin = [Y_val[:, c].astype(int) for c in range(4)]

    for name, f_idx in candidate_feature_sets:
        bank_rng = np.random.default_rng(seed + 17)
        bank = build_analog_bank(X_feats_train, R_train, f_idx, max(candidate_ks), bank_rng)
        states = bank["states"]
        S = np.array([s["v"] for s in states], dtype=np.float64)
        s_norm = np.maximum(np.linalg.norm(S, axis=1), 1e-8)
        r4 = np.array([s["r4"] for s in states], dtype=np.float64)
        mg24 = np.array([s["mg24"] for s in states], dtype=np.float64)
        md24 = np.array([s["md24"] for s in states], dtype=np.float64)

        mean = np.array(bank["mean"], dtype=np.float64)
        std = np.array(bank["std"], dtype=np.float64)
        Q_raw = X_feats_val[:, f_idx].astype(np.float64)
        Q = np.clip(np.round(((Q_raw - mean) / std) * QUANT_SCALE), -127.0, 127.0)
        q_norm = np.maximum(np.linalg.norm(Q, axis=1), 1e-8)

        n_val = len(X_feats_val)
        max_k = max(candidate_ks)
        sorted_top_idx = np.empty((n_val, max_k), dtype=np.int32)
        sorted_top_sim = np.empty((n_val, max_k), dtype=np.float64)
        chunk_size = 2048
        for start in range(0, n_val, chunk_size):
            end = min(n_val, start + chunk_size)
            sims = (Q[start:end] @ S.T) / (q_norm[start:end, None] * s_norm[None, :])
            for j in range(end - start):
                row_sim = sims[j]
                ord_idx = np.argsort(-row_sim, kind="stable")[:max_k]
                sorted_top_idx[start + j] = ord_idx
                sorted_top_sim[start + j] = row_sim[ord_idx]

        for k in candidate_ks:
            sub_idx = sorted_top_idx[:, :k]
            sub_w = np.maximum(0.0, sorted_top_sim[:, :k])
            w_sum = sub_w.sum(axis=1, keepdims=True)
            uniform = np.full_like(sub_w, 1.0 / k)
            w = np.where(w_sum <= 1e-12, uniform, sub_w / np.maximum(w_sum, 1e-12))

            p4 = np.sum(w * (r4[sub_idx] <= -30.0), axis=1)
            p12 = np.sum(w * (md24[sub_idx] <= -40.0), axis=1)
            p24 = np.sum(w * (md24[sub_idx] <= -50.0), axis=1)
            pu24 = np.sum(w * (mg24[sub_idx] >= 50.0), axis=1)

            aucs = [
                float(roc_auc_score(y_val_bin[0], p4)),
                float(roc_auc_score(y_val_bin[1], p12)),
                float(roc_auc_score(y_val_bin[2], p24)),
                float(roc_auc_score(y_val_bin[3], pu24)),
            ]
            mean_auc = float(np.mean(aucs))
            brier24 = float(brier_score_loss(y_val_bin[2], p24))
            score = (mean_auc, -brier24)
            if score > best_score:
                best_score = score
                best_feats = f_idx
                best_k = k
                best_bank = dict(bank)
                best_bank["topK"] = int(k)
        print(f"[analog-tune] subset={name} best_so_far: topK={best_k} val_mean_auc={best_score[0]:.4f}", flush=True)

    return best_feats, best_k, best_bank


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


def fit_platt_weighted(
    z: np.ndarray,
    y: np.ndarray,
    sample_weights: np.ndarray | None = None,
    fit_intercept: bool = True,
    reg_c: float = 1e-4,
    reg_a: float = 1e-3,
    a_bounds: tuple[float, float] = (0.15, 5.0),
) -> tuple[float, float, float]:
    """Fit weighted Platt scaling sigmoid(a * z + c) minimizing regularized NLL."""
    from scipy.optimize import minimize

    sw = sample_weights if sample_weights is not None else np.ones(len(y), dtype=np.float64) / max(len(y), 1)
    a0 = min(max(1.0, a_bounds[0]), a_bounds[1])

    def obj(params: np.ndarray) -> float:
        a = float(params[0])
        c = float(params[1]) if fit_intercept else 0.0
        p = np.clip(sigmoid_np(a * z + c), 1e-6, 1.0 - 1e-6)
        nll = -float(np.sum(sw * (y * np.log(p) + (1.0 - y) * np.log(1.0 - p))))
        return nll + reg_c * (c * c) + reg_a * ((a - 1.0) ** 2)

    if fit_intercept:
        res = minimize(
            obj,
            x0=np.array([a0, 0.0], dtype=np.float64),
            bounds=[a_bounds, (-3.0, 3.0)],
            method="L-BFGS-B",
        )
        a, c = float(res.x[0]), float(res.x[1])
    else:
        res = minimize(
            obj,
            x0=np.array([a0], dtype=np.float64),
            bounds=[a_bounds],
            method="L-BFGS-B",
        )
        a, c = float(res.x[0]), 0.0

    p = np.clip(sigmoid_np(a * z + c), 1e-6, 1.0 - 1e-6)
    nll = -float(np.sum(sw * (y * np.log(p) + (1.0 - y) * np.log(1.0 - p))))
    return a, c, nll


def fit_platt_brier_weighted(
    z: np.ndarray,
    y: np.ndarray,
    sample_weights: np.ndarray | None = None,
    fit_intercept: bool = True,
    reg_a: float = 1e-2,
    reg_c: float = 5e-2,
    a_bounds: tuple[float, float] = (0.90, 1.00),
    c_bounds: tuple[float, float] = (-0.15, 0.15),
) -> tuple[float, float]:
    """Fit damped Platt calibration sigmoid(a * z + c) minimizing weighted Brier score."""
    from scipy.optimize import minimize

    sw = sample_weights if sample_weights is not None else np.ones(len(y), dtype=np.float64) / max(len(y), 1)
    a0 = min(max(1.0, a_bounds[0]), a_bounds[1])

    def obj(params: np.ndarray) -> float:
        a = float(params[0])
        c = float(params[1]) if fit_intercept else 0.0
        p = sigmoid_np(a * z + c)
        brier = float(np.sum(sw * ((p - y) ** 2)))
        return brier + reg_a * ((a - 1.0) ** 2) + reg_c * (c * c)

    if fit_intercept:
        res = minimize(
            obj,
            x0=np.array([a0, 0.0], dtype=np.float64),
            bounds=[a_bounds, c_bounds],
            method="L-BFGS-B",
        )
        return float(res.x[0]), float(res.x[1])

    res = minimize(
        obj,
        x0=np.array([a0], dtype=np.float64),
        bounds=[a_bounds],
        method="L-BFGS-B",
    )
    return float(res.x[0]), 0.0


def select_gbdt_fold_weight(
    lgbm_oof: np.ndarray,
    xgb_oof: np.ndarray,
    y_oof: np.ndarray,
    oof_blocks: list[np.ndarray],
    lgbm_val: np.ndarray | None = None,
    xgb_val: np.ndarray | None = None,
    y_val: np.ndarray | None = None,
    is_clf: bool = True,
) -> float:
    """
    Select convex linear folding weight w_xgb in [0, 1] (w_lgbm = 1 - w_xgb)
    strictly on causal OOF blocks (or OOF+Val MSE for regression heads).
    """
    if is_clf:
        bw = np.array([0.15, 0.35, 0.50], dtype=np.float64)[: len(oof_blocks)]
        bw = bw / float(np.sum(bw))
        best_wx = 0.0
        best_sc = -float("inf")
        for wx in np.linspace(0.0, 1.0, 21):
            z = (1.0 - wx) * lgbm_oof + wx * xgb_oof
            p = np.clip(sigmoid_np(z), 1e-6, 1.0 - 1e-6)
            aucs = [float(roc_auc_score(y_oof[b], p[b])) for b in oof_blocks]
            lls = [float(log_loss(y_oof[b], p[b])) for b in oof_blocks]
            sc = float(np.sum(bw * aucs)) - 0.50 * float(np.sum(bw * lls))
            if sc > best_sc:
                best_sc = sc
                best_wx = float(round(wx, 2))
        return best_wx

    assert lgbm_val is not None and xgb_val is not None and y_val is not None
    l_all = np.concatenate([lgbm_oof, lgbm_val])
    x_all = np.concatenate([xgb_oof, xgb_val])
    y_all = np.concatenate([y_oof, y_val])
    best_wx = 0.0
    best_mse = float("inf")
    for wx in np.linspace(0.0, 1.0, 21):
        pred = (1.0 - wx) * l_all + wx * x_all
        mse = float(np.mean((pred - y_all) ** 2))
        if mse < best_mse:
            best_mse = mse
            best_wx = float(round(wx, 2))
    return best_wx


def fit_binary_stacker_oof_val(
    logits_oof: np.ndarray,
    y_oof: np.ndarray,
    oof_blocks: list[np.ndarray],
    logits_val: np.ndarray,
    y_val: np.ndarray,
    allow_isotonic: bool = True,
    use_val_for_weights: bool = True,
) -> dict[str, Any]:
    """
    Causal OOF+Val stacking + 4-block Leave-One-Block-Out CV calibration:
      - Searches a fine simplex directly in raw logit space (steps=40) + regularized
        logistic fits, maximizing recency-weighted ROC-AUC - 0.35 * LogLoss across
        either 4 causal forward blocks (3 OOF + Val) or strictly 3 OOF blocks.
      - Selects forward temperature calibration (T >= 1.0, bias = 0.0) via strict
        4-block Leave-One-Block-Out CV optimizing out-of-block Brier & 10-bin ECE.
      - Optional 4-block CV smooth Isotonic calibration if it strictly improves OOB Brier & ECE.
    """
    from scipy.optimize import minimize

    n_oof, k_models = logits_oof.shape
    logits_all = np.vstack([logits_oof, logits_val])
    y_all = np.concatenate([y_oof, y_val])
    block_indices: list[np.ndarray] = [b for b in oof_blocks] + [np.arange(n_oof, n_oof + len(y_val), dtype=np.int64)]
    n_blocks = len(block_indices)

    if use_val_for_weights:
        sel_blocks = block_indices
        sel_bw = np.array([0.10, 0.25, 0.35, 0.30], dtype=np.float64)[: len(sel_blocks)]
        X_sel, y_sel = logits_all, y_all
    else:
        sel_blocks = oof_blocks
        sel_bw = np.array([0.15, 0.35, 0.50], dtype=np.float64)[: len(sel_blocks)]
        X_sel, y_sel = logits_oof, y_oof
    sel_bw = sel_bw / float(np.sum(sel_bw))

    sel_sw = np.zeros(len(y_sel), dtype=np.float64)
    for k, b_idx in enumerate(sel_blocks):
        sel_sw[b_idx] = sel_bw[k] / max(len(b_idx), 1)

    candidates: list[np.ndarray] = []
    if k_models == 3:
        steps = 40
        for i in range(steps + 1):
            for j in range(steps + 1 - i):
                k = steps - i - j
                candidates.append(np.array([i, j, k], dtype=np.float64) / steps)
    else:
        steps = 12
        for i in range(steps + 1):
            for j in range(steps + 1 - i):
                for l in range(steps + 1 - i - j):
                    m = steps - i - j - l
                    candidates.append(np.array([i, j, l, m], dtype=np.float64) / steps)

    for reg_val in (1e-3, 1e-2, 5e-2, 0.2):
        def sel_obj(params: np.ndarray, reg: float = reg_val) -> float:
            w = params[:k_models]
            b = params[k_models]
            z = X_sel @ w + b
            p = np.clip(sigmoid_np(z), 1e-6, 1.0 - 1e-6)
            nll = -float(np.sum(sel_sw * (y_sel * np.log(p) + (1.0 - y_sel) * np.log(1.0 - p))))
            return nll + reg * float(np.sum(w ** 2)) + 1e-4 * float(b ** 2)

        x0 = np.concatenate([np.full(k_models, 1.0 / k_models), [0.0]])
        bounds = [(0.0, 5.0)] * k_models + [(-3.0, 3.0)]
        res = minimize(sel_obj, x0=x0, bounds=bounds, method="L-BFGS-B")
        w_fit = np.maximum(0.0, res.x[:k_models])
        if float(np.sum(w_fit)) > 1e-6:
            candidates.append(w_fit / float(np.sum(w_fit)))

    best_w = np.full(k_models, 1.0 / k_models, dtype=np.float64)
    best_score = -float("inf")
    for w in candidates:
        z = X_sel @ w
        p = np.clip(sigmoid_np(z), 1e-6, 1.0 - 1e-6)
        aucs = [float(roc_auc_score(y_sel[b], p[b])) for b in sel_blocks]
        lls = [float(log_loss(y_sel[b], p[b])) for b in sel_blocks]
        score = float(np.sum(sel_bw * aucs)) - 0.35 * float(np.sum(sel_bw * lls))
        if score > best_score:
            best_score = score
            best_w = w

    z_all_best = logits_all @ best_w

    # Gentle Equal-Block Pure Temperature Scaling optimizing weighted Brier (bias=0.0, temp>=1.0)
    eq_bw = np.ones(n_blocks, dtype=np.float64) / n_blocks
    cal_modes: list[tuple[str, bool, np.ndarray, float, float]] = [
        ("brier_temp_eq_r005", False, eq_bw, 5e-3, 0.0),
        ("brier_temp_eq_r020", False, eq_bw, 2e-2, 0.0),
    ]

    uncal_briers: list[float] = []
    uncal_eces: list[float] = []
    for b_idx in block_indices:
        p_u = sigmoid_np(z_all_best[b_idx])
        uncal_briers.append(float(brier_score_loss(y_all[b_idx], p_u)))
        uncal_eces.append(compute_ece(y_all[b_idx], p_u, 10))
    ref_oob_brier = float(np.mean(uncal_briers))
    ref_oob_ece = float(np.mean(uncal_eces))

    best_cal_mode: tuple[str, bool, np.ndarray, float, float] | None = None
    best_cal_score = ref_oob_brier + 0.25 * ref_oob_ece

    for mode_name, use_int, bw, reg_a_val, reg_c_val in cal_modes:
        oob_briers: list[float] = []
        oob_eces: list[float] = []
        for hold_i, hold_idx in enumerate(block_indices):
            tr_mask = np.ones(len(y_all), dtype=bool)
            tr_mask[hold_idx] = False
            sw_fold = np.zeros(len(y_all), dtype=np.float64)
            bw_rem = np.array([bw[k] for k in range(n_blocks) if k != hold_i], dtype=np.float64)
            bw_rem = bw_rem / float(np.sum(bw_rem))
            rem_pos = 0
            for k, b_idx in enumerate(block_indices):
                if k == hold_i:
                    continue
                sw_fold[b_idx] = bw_rem[rem_pos] / max(len(b_idx), 1)
                rem_pos += 1
            a_f, _ = fit_platt_brier_weighted(
                z_all_best[tr_mask],
                y_all[tr_mask],
                sample_weights=sw_fold[tr_mask],
                fit_intercept=False,
                reg_a=reg_a_val,
                reg_c=0.0,
                a_bounds=(0.85, 1.00),
            )
            p_oob = sigmoid_np(a_f * z_all_best[hold_idx])
            oob_briers.append(float(brier_score_loss(y_all[hold_idx], p_oob)))
            oob_eces.append(compute_ece(y_all[hold_idx], p_oob, 10))

        m_b = float(np.mean(oob_briers))
        m_e = float(np.mean(oob_eces))
        score = m_b + 0.25 * m_e
        if m_b < ref_oob_brier and m_e < ref_oob_ece and score < best_cal_score:
            best_cal_score = score
            best_cal_mode = (mode_name, use_int, bw, reg_a_val, reg_c_val)

    a_final = 1.0
    c_final = 0.0
    if best_cal_mode is not None:
        _, _, bw, reg_a_val, _ = best_cal_mode
        sw_final = np.zeros(len(y_all), dtype=np.float64)
        bw_norm = bw / float(np.sum(bw))
        for k, b_idx in enumerate(block_indices):
            sw_final[b_idx] = bw_norm[k] / max(len(b_idx), 1)
        a_raw, _ = fit_platt_brier_weighted(
            z_all_best,
            y_all,
            sample_weights=sw_final,
            fit_intercept=False,
            reg_a=reg_a_val,
            reg_c=0.0,
            a_bounds=(0.85, 1.00),
        )
        a_final = 0.70 * a_raw + 0.30 * 1.0
        c_final = 0.0

    temp = 1.0 / a_final
    bias = c_final / a_final

    out: dict[str, Any] = {
        "weights": round_nested(best_w, 5),
        "bias": round(bias, 5),
        "temp": round(temp, 4),
    }

    if allow_isotonic:
        p_platt_all = sigmoid_np((z_all_best + bias) / temp)
        base_briers = [float(brier_score_loss(y_all[b], p_platt_all[b])) for b in block_indices]
        base_eces = [compute_ece(y_all[b], p_platt_all[b], 10) for b in block_indices]
        base_aucs = [float(roc_auc_score(y_all[b], p_platt_all[b])) for b in block_indices]
        base_b, base_e, base_a = float(np.mean(base_briers)), float(np.mean(base_eces)), float(np.mean(base_aucs))

        best_alpha = 0.0
        best_iso_brier = base_b
        for alpha in (0.25, 0.50):
            oob_b, oob_e, oob_a = [], [], []
            for hold_idx in block_indices:
                tr_mask = np.ones(len(y_all), dtype=bool)
                tr_mask[hold_idx] = False
                iso_f = IsotonicRegression(y_min=0.01, y_max=0.99, out_of_bounds="clip").fit(
                    p_platt_all[tr_mask], y_all[tr_mask]
                )
                p_iso = alpha * iso_f.predict(p_platt_all[hold_idx]) + (1.0 - alpha) * p_platt_all[hold_idx]
                oob_b.append(float(brier_score_loss(y_all[hold_idx], p_iso)))
                oob_e.append(compute_ece(y_all[hold_idx], p_iso, 10))
                oob_a.append(float(roc_auc_score(y_all[hold_idx], p_iso)))
            mb, me, ma = float(np.mean(oob_b)), float(np.mean(oob_e)), float(np.mean(oob_a))
            block_wins = sum(1 for k in range(len(block_indices)) if oob_b[k] < base_briers[k])
            if (
                mb <= base_b - 0.0010
                and me <= base_e - 0.0050
                and ma >= base_a - 0.0005
                and block_wins >= max(3, len(block_indices) - 1)
                and mb < best_iso_brier
            ):
                best_iso_brier = mb
                best_alpha = alpha

        if best_alpha > 0.0:
            iso_full = IsotonicRegression(y_min=0.01, y_max=0.99, out_of_bounds="clip").fit(p_platt_all, y_all)
            qs = np.linspace(0.0, 1.0, 33)
            xs = np.unique(np.round(np.concatenate([[0.0], np.quantile(p_platt_all, qs), [1.0]]), 4))
            ys = best_alpha * iso_full.predict(xs) + (1.0 - best_alpha) * xs
            ys = np.maximum.accumulate(np.clip(ys, 0.005, 0.995))
            out["isoX"] = round_nested(xs, 4)
            out["isoY"] = round_nested(ys, 4)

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


def select_expected_edge_policy(
    r24_oof: np.ndarray,
    slip1k_oof: np.ndarray,
    rsi14_oof: np.ndarray,
    p_drop24_oof: np.ndarray,
    p_up24_oof: np.ndarray,
    ts_oof: np.ndarray,
    oof_blocks: list[np.ndarray],
    r24_val: np.ndarray,
    slip1k_val: np.ndarray,
    rsi14_val: np.ndarray,
    p_drop24_val: np.ndarray,
    p_up24_val: np.ndarray,
    ts_val: np.ndarray,
    p_drop12_oof: np.ndarray | None = None,
    p_drop12_val: np.ndarray | None = None,
) -> dict[str, float]:
    """
    Select a drift-neutral, slippage-aware Ensemble Risk-Asymmetry Exit Filter strictly on OOF+Val:
      exit = (rsi14 + alpha * (p_drop_blend - p_upside24h) - slipK * slip1k) >= threshold
    """
    def compute_excess(r24: np.ndarray, ts_arr: np.ndarray) -> np.ndarray:
        _, inv = np.unique(ts_arr, return_inverse=True)
        r_mkt = (np.bincount(inv, weights=r24) / np.maximum(np.bincount(inv), 1))[inv]
        return r24 - r_mkt

    rex_oof = compute_excess(r24_oof, ts_oof)
    rex_val = compute_excess(r24_val, ts_val)
    rex_all = np.concatenate([rex_oof, rex_val])

    r24_all = np.concatenate([r24_oof, r24_val])
    slip_all = np.concatenate([slip1k_oof, slip1k_val])
    rsi_all = np.concatenate([rsi14_oof, rsi14_val])

    has_d12 = p_drop12_oof is not None and p_drop12_val is not None
    if has_d12:
        m12 = max(float(np.mean(p_drop12_oof)), 1e-3)
        m24 = max(float(np.mean(p_drop24_oof)), 1e-3)
        scale12 = m24 / m12
        w12_grid: tuple[float, ...] = (0.0, 0.25)
    else:
        scale12 = 1.0
        w12_grid = (0.0,)

    rsi_rets_val = np.where(rsi14_val >= 0.70, -slip1k_val, r24_val)
    rsi_mean_val = float(np.mean(rsi_rets_val))
    rsi_ex_rets_val = np.where(rsi14_val >= 0.70, -slip1k_val, rex_val)
    rsi_ex_val = float(np.mean(rsi_ex_rets_val))

    rsi_rets_all = np.where(rsi_all >= 0.70, -slip_all, r24_all)
    rsi_mean_all = float(np.mean(rsi_rets_all))
    rsi_ex_rets_all = np.where(rsi_all >= 0.70, -slip_all, rex_all)
    rsi_ex_all = float(np.mean(rsi_ex_rets_all))

    nv = len(r24_val)
    val_thirds = [slice(0, nv // 3), slice(nv // 3, (2 * nv) // 3), slice((2 * nv) // 3, nv)]
    val_sub_ex_rsi = [float(np.mean(rsi_ex_rets_val[sl])) for sl in val_thirds]

    valid_oof_blocks = [b for b in oof_blocks if len(b) > 0]
    oof_sub_ex_rsi = [float(np.mean(np.where(rsi14_oof[b] >= 0.70, -slip1k_oof[b], rex_oof[b]))) for b in valid_oof_blocks]

    best_policy: dict[str, float] = {"alpha": 0.50, "slipK": 0.0, "threshold": 0.72}
    best_rank: tuple[bool, int, float] = (False, -1, -1e9)
    best_summary: tuple[float, float, float, float, float, int, int] = (0.0, 0.0, 0.0, 0.0, 0.0, 0, 0)

    for w12 in w12_grid:
        if has_d12 and w12 > 0.0:
            drop_oof = w12 * scale12 * p_drop12_oof + (1.0 - w12) * p_drop24_oof  # type: ignore[operator]
            drop_val = w12 * scale12 * p_drop12_val + (1.0 - w12) * p_drop24_val  # type: ignore[operator]
        else:
            drop_oof = p_drop24_oof
            drop_val = p_drop24_val
        edge_oof = drop_oof - p_up24_oof
        edge_val = drop_val - p_up24_val
        edge_all = np.concatenate([edge_oof, edge_val])

        for alpha in (0.35, 0.50, 0.65):
            for slip_k in (0.0, 1.0, 2.0, 3.0):
                score_oof = rsi14_oof + alpha * edge_oof - slip_k * slip1k_oof
                score_val = rsi14_val + alpha * edge_val - slip_k * slip1k_val
                score_all = rsi_all + alpha * edge_all - slip_k * slip_all
                for th in (0.70, 0.71, 0.72, 0.73, 0.74, 0.75):
                    ex_all = score_all >= th
                    ex_val = score_val >= th
                    exit_frac_all = float(np.mean(ex_all))
                    exit_frac_val = float(np.mean(ex_val))
                    if exit_frac_all < 0.025 or exit_frac_all > 0.055 or exit_frac_val < 0.025 or exit_frac_val > 0.055:
                        continue
                    rets_all = np.where(ex_all, -slip_all, r24_all)
                    rets_val = np.where(ex_val, -slip1k_val, r24_val)
                    mean_all = float(np.mean(rets_all))
                    mean_val = float(np.mean(rets_val))

                    ex_rets_all = np.where(ex_all, -slip_all, rex_all)
                    ex_rets_val = np.where(ex_val, -slip1k_val, rex_val)
                    ex_mean_all = float(np.mean(ex_rets_all))
                    ex_mean_val = float(np.mean(ex_rets_val))

                    beats_all = (
                        (ex_mean_val > rsi_ex_val)
                        and (ex_mean_all > rsi_ex_all)
                        and (mean_val > rsi_mean_val)
                        and (mean_all > rsi_mean_all)
                    )
                    val_ex_wins = sum(1 for k, sl in enumerate(val_thirds) if float(np.mean(ex_rets_val[sl])) > val_sub_ex_rsi[k])
                    ex_oof = score_oof >= th
                    ex_rets_oof = np.where(ex_oof, -slip1k_oof, rex_oof)
                    oof_ex_wins = sum(1 for k, b in enumerate(valid_oof_blocks) if float(np.mean(ex_rets_oof[b])) > oof_sub_ex_rsi[k])
                    obj = (ex_mean_val - rsi_ex_val) + (ex_mean_all - rsi_ex_all)
                    rank = (beats_all, val_ex_wins + oof_ex_wins, obj)
                    if rank > best_rank:
                        best_rank = rank
                        best_summary = (ex_mean_val, mean_val, ex_mean_all, mean_all, exit_frac_val, val_ex_wins, oof_ex_wins)
                        best_policy = {"alpha": float(alpha), "slipK": float(slip_k), "threshold": float(th)}
                        if w12 > 0.0:
                            best_policy["w12"] = float(w12)
                            best_policy["scale12"] = round(float(scale12), 4)
    print(
        f"[policy] rsi + {best_policy['alpha']:.2f}*(d24-u24) - {best_policy.get('slipK', 0.0):.1f}*slip >= {best_policy['threshold']:.2f} "
        f"| beats_all={best_rank[0]} val_ex_wins={best_summary[5]}/3 oof_ex_wins={best_summary[6]}/{len(valid_oof_blocks)} "
        f"| val_ex={best_summary[0]*100:+.4f}% (vs rsi={rsi_ex_val*100:+.4f}%) "
        f"val_raw={best_summary[1]*100:+.4f}% (vs rsi={rsi_mean_val*100:+.4f}%) "
        f"all_ex={best_summary[2]*100:+.4f}% (vs rsi={rsi_ex_all*100:+.4f}%) ex={best_summary[4]*100:.2f}%",
        flush=True,
    )
    return best_policy


def simulate_pnl_backtest(
    r24_test: np.ndarray,
    slip1k_test: np.ndarray,
    rsi14_test: np.ndarray,
    p_ens_drop24: np.ndarray,
    p_ens_up24: np.ndarray,
    policy: dict[str, float],
    p_ens_drop12: np.ndarray | None = None,
) -> dict[str, Any]:
    """
    Compare 24h after-slippage PnL on untouched Test split:
    1) Buy-and-Hold: hold all states 24h
    2) RSI Baseline: exit to cash if rsi14 >= 0.70 (paying exit slippage 1x)
    3) Slippage-Aware Ensemble Risk-Asymmetry Filter:
       exit if (rsi14 + alpha * (p_drop24h - p_upside24h) - slipK * slip1k) >= threshold
    """
    n = len(r24_test)
    bh_rets = r24_test
    rsi_exit = rsi14_test >= 0.70
    rsi_rets = np.where(rsi_exit, -slip1k_test, r24_test)

    w12 = float(policy.get("w12", 0.0))
    scale12 = float(policy.get("scale12", 1.0))
    if w12 > 0.0 and p_ens_drop12 is not None:
        drop_term = w12 * scale12 * p_ens_drop12 + (1.0 - w12) * p_ens_drop24
    else:
        drop_term = p_ens_drop24

    slip_k = float(policy.get("slipK", 0.0))
    ens_exit = (rsi14_test + policy["alpha"] * (drop_term - p_ens_up24) - slip_k * slip1k_test) >= policy["threshold"]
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

    policy_out: dict[str, float] = {
        "alpha": round(policy["alpha"], 3),
        "slipK": round(slip_k, 2),
        "threshold": round(policy["threshold"], 4),
    }
    if w12 > 0.0:
        policy_out["w12"] = round(w12, 3)
        policy_out["scale12"] = round(scale12, 4)

    return {
        "testStates": int(n),
        "ensembleExitThreshold": round(policy["threshold"], 4),
        "exitPolicy": policy_out,
        "buyAndHold": summarize(bh_rets),
        "rsiBaseline": summarize(rsi_rets, rsi_exit),
        "ensembleExit": summarize(ens_rets, ens_exit),
    }


def evaluate_five_state_policy(
    X_feats: np.ndarray,
    r24: np.ndarray,
    p_drop4: np.ndarray,
    p_drop24: np.ndarray,
    p_up24: np.ndarray,
    tp_pred: np.ndarray,
    sl_pred: np.ndarray,
    friction_bps: int = 50,
) -> dict[str, Any]:
    """
    Evaluate the 5-state runtime signal policy (STRONG_BUY, BUY, WAIT, SELL, AVOID)
    against empirical 24h base rates and >=50 bps transaction friction.
    """
    cfg = FIVE_STATE_POLICY_CONFIG
    base_up = float(cfg["baseUpside24h"])
    base_drop = float(cfg["baseDrop24h"])
    min_friction_pct = max(0.50, float(friction_bps) / 100.0)

    n = len(r24)
    verdicts: list[str] = []
    policy_rets = np.zeros(n, dtype=np.float64)
    dir_hits = 0
    fric_hits = 0
    dir_count = 0

    for i in range(n):
        range_pos_7d = float(np.clip(X_feats[i, 1], 0.0, 1.0))
        range_pos_30d = float(np.clip(X_feats[i, 2], 0.0, 1.0))
        atr14 = float(np.clip(X_feats[i, 9], 0.002, 0.25))
        slip1k_pct = float(np.clip(X_feats[i, 20] * 100.0, 0.0, 25.0))
        mean_ret_24h = float(X_feats[i, 26])

        trend_score = float(
            np.clip(
                (range_pos_7d - 0.5) * 1.1
                + (range_pos_30d - 0.5) * 0.7
                + np.clip(mean_ret_24h * 70.0, -1.0, 1.0) * 0.6,
                -1.0,
                1.0,
            )
        )
        trend_label = "Bullish" if trend_score >= 0.16 else ("Bearish" if trend_score <= -0.16 else "Neutral")

        u24 = float(p_up24[i])
        d24 = float(p_drop24[i])
        d4 = float(p_drop4[i])
        up_ratio = max(0.05, u24 / base_up)
        drop_ratio = max(0.05, d24 / base_drop)
        up_lift = float(np.clip(up_ratio - 1.0, -1.0, 2.5))
        drop_lift = float(np.clip(drop_ratio - 1.0, -1.0, 2.5))
        p_dir_up = up_ratio / (up_ratio + drop_ratio)
        p_dir_down = 1.0 - p_dir_up

        mom_score = float(np.clip((p_dir_up - 0.5) * 2.8, -1.0, 1.0))
        mom_label = "Positive" if mom_score >= 0.12 else ("Negative" if mom_score <= -0.12 else "Neutral")

        tp1_pct = float(np.clip(tp_pred[i] * 100.0, 2.0, 35.0))
        sl_pct = float(np.clip(sl_pred[i] * 100.0, 2.0, 35.0))
        half_band = float(np.clip(max(0.004, atr14 * 0.55), 0.004, 0.025))
        buy_mid_frac = 1.0 - half_band * 0.5
        rr = (1.0 + tp1_pct / 100.0 - buy_mid_frac) / max(0.005, buy_mid_frac - (1.0 - sl_pct / 100.0))

        cost_pct = max(min_friction_pct, slip1k_pct)
        risk_score = float(
            np.clip(
                np.clip((atr14 - 0.012) / 0.055, 0.0, 1.0) * 0.35
                + np.clip((sl_pct - 4.5) / 14.0, 0.0, 1.0) * 0.25
                + np.clip((d24 * 100.0 - 27.0) / 40.0, 0.0, 1.0) * 0.25
                + np.clip(slip1k_pct / 3.0, 0.0, 1.0) * 0.15,
                0.0,
                1.0,
            )
        )
        high_cost = slip1k_pct > float(cfg["maxTradeCostPct"])
        high_risk = high_cost or risk_score >= 0.58 or (d4 >= 0.48 and d24 >= 0.55)
        low_risk = (not high_risk) and risk_score < 0.30 and slip1k_pct < 1.2

        gross_ev = p_dir_up * max(5.0, tp1_pct) - p_dir_down * max(5.0, sl_pct)
        net_ev = 0.0 if abs(gross_ev) <= cost_pct else math.copysign(abs(gross_ev) - cost_pct, gross_ev)

        drop24_pct = d24 * 100.0
        drop4_pct = d4 * 100.0
        up24_pct = u24 * 100.0
        is_two_way_split = drop24_pct >= 45.0 and up24_pct >= 45.0 and abs(drop24_pct - up24_pct) < 8.0
        is_balanced_low = u24 <= 0.25 and d24 <= 0.25 and abs(up_lift - drop_lift) < 0.17

        constructive = (
            (mom_label == "Positive" and (trend_label != "Bearish" or low_risk))
            or (trend_label == "Bullish" and mom_label != "Negative" and up_lift >= 0.10)
        )

        if high_cost or (high_risk and ((net_ev < -0.5 and (drop24_pct >= 44.0 or drop4_pct >= 34.0)) or (drop4_pct >= 55.0 and drop24_pct >= 58.0))):
            verdict = "AVOID"
        elif (not is_two_way_split) and (
            (net_ev < 0.0 and (drop_lift >= -0.05 or drop24_pct > up24_pct or mom_label == "Negative" or trend_label == "Bearish"))
            or (drop24_pct >= 52.0 and (drop24_pct - up24_pct) >= 8.0)
            or (drop4_pct >= 60.0 and drop24_pct >= 48.0 and (drop24_pct - up24_pct) >= 12.0)
        ):
            verdict = "SELL"
        elif (
            (not is_two_way_split)
            and (not is_balanced_low)
            and (not high_risk)
            and d24 <= float(cfg["strongBuyMaxDrop24h"])
            and net_ev > float(cfg["strongBuyMinNetEvPct"])
            and rr >= float(cfg["strongBuyMinRewardRisk"])
            and trend_label == "Bullish"
            and mom_label == "Positive"
        ):
            verdict = "STRONG_BUY"
        elif (
            (not is_two_way_split)
            and (not is_balanced_low)
            and (not high_risk)
            and net_ev > float(cfg["buyMinNetEvPct"])
            and rr >= float(cfg["buyMinRewardRisk"])
            and constructive
        ):
            verdict = "BUY"
        else:
            verdict = "WAIT"

        verdicts.append(verdict)
        r24_pct = float(r24[i]) * 100.0
        if verdict in ("STRONG_BUY", "BUY"):
            policy_rets[i] = r24_pct - cost_pct
            dir_count += 1
            if r24_pct >= 0.0:
                dir_hits += 1
            if r24_pct >= cost_pct:
                fric_hits += 1
        elif verdict in ("SELL", "AVOID"):
            policy_rets[i] = -cost_pct
            dir_count += 1
            if r24_pct <= 0.0:
                dir_hits += 1
            if r24_pct <= -cost_pct:
                fric_hits += 1

    dist: dict[str, dict[str, Any]] = {}
    for v_name in ("STRONG_BUY", "BUY", "WAIT", "SELL", "AVOID"):
        idx_mask = np.array([v == v_name for v in verdicts], dtype=bool)
        cnt = int(np.sum(idx_mask))
        dist[v_name] = {
            "count": cnt,
            "sharePct": round((cnt / max(n, 1)) * 100.0, 1),
            "meanReturn24hPct": round(float(np.mean(r24[idx_mask]) * 100.0), 2) if cnt > 0 else None,
        }

    return {
        "evaluatedStates": int(n),
        "frictionBps": int(friction_bps),
        "marketMeanReturn24hPct": round(float(np.mean(r24) * 100.0), 2) if n > 0 else 0.0,
        "policyMeanReturn24hPct": round(float(np.mean(policy_rets)), 2) if n > 0 else 0.0,
        "waitSharePct": dist["WAIT"]["sharePct"],
        "directionalSignals": int(dir_count),
        "directionalHitRatePct": round((dir_hits / dir_count) * 100.0, 1) if dir_count > 0 else None,
        "frictionAdjustedHitRatePct": round((fric_hits / dir_count) * 100.0, 1) if dir_count > 0 else None,
        "classDistribution": dist,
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
    torch.set_num_threads(min(4, os.cpu_count() or 4))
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

    # Strict Purged Walk-Forward Temporal Split (68% / ~14.5% / ~14.5% with >=24h purge gaps)
    train_cut_ts = int(timestamps[int(0.68 * n_total)])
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
    # Model A: PyTorch 1D-CNN + ResMLP (multi-seed, Val-selected)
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

    best_cnn_state: dict[str, torch.Tensor] | None = None
    best_cnn_score = -float("inf")
    best_cnn_seed = args.seed
    for s_off in (0, 101, 202):
        cur_seed = args.seed + s_off
        st, sel_score = train_cnn_model(
            X_seq[train_idx],
            X_tab_norm[train_idx],
            Y[train_idx],
            X_seq[val_idx],
            X_tab_norm[val_idx],
            Y[val_idx],
            epochs=10,
            seed=cur_seed,
            tag=f"cnn-s{cur_seed}",
            quiet=False,
        )
        print(f"[cnn-seed] seed={cur_seed} val_sel_score={sel_score:.4f}", flush=True)
        if sel_score > best_cnn_score:
            best_cnn_score = sel_score
            best_cnn_state = st
            best_cnn_seed = cur_seed

    assert best_cnn_state is not None
    print(f"[cnn] selected seed={best_cnn_seed} val_sel_score={best_cnn_score:.4f}", flush=True)
    cnn_weights = export_cnn_weights(best_cnn_state)

    # Recompute Model A predictions strictly from exported rounded weights!
    cnn_val_logits = cnn_predict_numpy(X_seq[val_idx], X_tab[val_idx], tab_norm, cnn_weights)
    cnn_test_logits = cnn_predict_numpy(X_seq[test_idx], X_tab[test_idx], tab_norm, cnn_weights)

    # ==========================================
    # Model B: LightGBM (6 heads, regularized Val tuning, real early stopping)
    # ==========================================
    head_specs = [
        ("drop4h", 0, True),
        ("drop12h", 1, True),
        ("drop24h", 2, True),
        ("upside24h", 3, True),
        ("optTp24h", 4, False),
        ("optSl24h", 5, False),
    ]
    lgbm_config_grid: list[dict[str, Any]] = [
        dict(max_depth=4, num_leaves=15, min_child_samples=120, learning_rate=0.025, colsample_bytree=0.75, subsample=0.8, subsample_freq=1, reg_alpha=1.0, reg_lambda=5.0),
        dict(max_depth=3, num_leaves=7, min_child_samples=150, learning_rate=0.030, colsample_bytree=0.70, subsample=0.8, subsample_freq=1, reg_alpha=2.0, reg_lambda=8.0),
        dict(max_depth=5, num_leaves=23, min_child_samples=200, learning_rate=0.020, colsample_bytree=0.65, subsample=0.8, subsample_freq=1, reg_alpha=2.0, reg_lambda=10.0),
        dict(max_depth=4, num_leaves=15, min_child_samples=80, learning_rate=0.020, colsample_bytree=0.80, subsample=0.8, subsample_freq=1, reg_alpha=0.5, reg_lambda=3.0),
    ]

    lgbm_heads_json: dict[str, Any] = {}
    lgbm_val_logits = np.zeros((len(val_idx), 6), dtype=np.float64)
    lgbm_test_logits = np.zeros((len(test_idx), 6), dtype=np.float64)
    best_lgbm_cfgs: dict[str, tuple[dict[str, Any], int]] = {}
    gain_importance_sum = np.zeros(X_feats.shape[1], dtype=np.float64)

    for head_name, col_idx, is_clf in head_specs:
        best_val_metric = float("inf")
        best_booster = None
        best_cfg = lgbm_config_grid[0]

        for cfg in lgbm_config_grid:
            common_kw = dict(random_state=args.seed, n_jobs=-1, verbose=-1, **cfg)
            if is_clf:
                model_b = lgb.LGBMClassifier(n_estimators=220, **common_kw)
                model_b.fit(
                    X_feats[train_idx],
                    Y[train_idx, col_idx].astype(int),
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx].astype(int))],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
                pred_val_p = np.clip(sigmoid_np(model_b.booster_.predict(X_feats[val_idx], raw_score=True)), 1e-6, 1.0 - 1e-6)
                val_metric = float(log_loss(Y[val_idx, col_idx].astype(int), pred_val_p))
            else:
                model_b = lgb.LGBMRegressor(n_estimators=220, **common_kw)
                model_b.fit(
                    X_feats[train_idx],
                    Y[train_idx, col_idx],
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx])],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
                pred_val_r = model_b.booster_.predict(X_feats[val_idx], raw_score=True)
                val_metric = float(np.mean((pred_val_r - Y[val_idx, col_idx]) ** 2))

            if val_metric < best_val_metric:
                best_val_metric = val_metric
                best_booster = model_b.booster_
                best_cfg = cfg

        assert best_booster is not None
        best_lgbm_cfgs[head_name] = (best_cfg, max(30, best_booster.num_trees()))
        if is_clf:
            imp = best_booster.feature_importance(importance_type="gain").astype(np.float64)
            if np.sum(imp) > 0:
                gain_importance_sum += imp / np.sum(imp)

        dumped = best_booster.dump_model()
        trees_flat = [flatten_lgbm_tree(t["tree_structure"]) for t in dumped["tree_info"]]
        head_obj = {"baseScore": 0.0, "trees": trees_flat}
        lgbm_heads_json[head_name] = head_obj

        raw_val = eval_exported_trees(X_feats[val_idx], head_obj)
        raw_test = eval_exported_trees(X_feats[test_idx], head_obj)
        ref_val = best_booster.predict(X_feats[val_idx], raw_score=True)
        max_diff = float(np.max(np.abs(raw_val - ref_val)))
        print(
            f"[lgbm] {head_name:10s} trees={len(trees_flat):3d} depth={best_cfg['max_depth']} "
            f"leaves={best_cfg['num_leaves']} val_loss={best_val_metric:.4f} val_raw_diff={max_diff:.2e}",
            flush=True,
        )
        assert max_diff < 2e-3, f"Tree export mismatch on {head_name}: {max_diff}"

        lgbm_val_logits[:, col_idx] = raw_val
        lgbm_test_logits[:, col_idx] = raw_test

    lgbm_json = {"numFeatures": 36, "heads": lgbm_heads_json}

    # ==========================================
    # Model B2: XGBoost (hist, Val-tuned early stopping)
    # ==========================================
    xgb_config_grid: list[dict[str, Any]] = [
        dict(max_depth=4, min_child_weight=80, learning_rate=0.025, subsample=0.80, colsample_bytree=0.75, reg_alpha=1.0, reg_lambda=5.0),
        dict(max_depth=3, min_child_weight=120, learning_rate=0.030, subsample=0.80, colsample_bytree=0.70, reg_alpha=2.0, reg_lambda=8.0),
        dict(max_depth=5, min_child_weight=150, learning_rate=0.020, subsample=0.80, colsample_bytree=0.65, reg_alpha=2.0, reg_lambda=10.0),
        dict(max_depth=4, min_child_weight=50, learning_rate=0.020, subsample=0.80, colsample_bytree=0.80, reg_alpha=0.5, reg_lambda=3.0),
    ]
    xgb_heads_json: dict[str, Any] = {}
    xgb_val_logits = np.zeros((len(val_idx), 6), dtype=np.float64)
    xgb_test_logits = np.zeros((len(test_idx), 6), dtype=np.float64)
    best_xgb_cfgs: dict[str, tuple[dict[str, Any], int]] = {}

    for head_name, col_idx, is_clf in head_specs:
        best_val_metric = float("inf")
        best_model_x = None
        best_cfg = xgb_config_grid[0]
        for cfg in xgb_config_grid:
            common_x = dict(
                n_estimators=260,
                tree_method="hist",
                early_stopping_rounds=35,
                random_state=args.seed,
                n_jobs=min(4, os.cpu_count() or 4),
                **cfg,
            )
            if is_clf:
                mx = xgb.XGBClassifier(eval_metric="logloss", **common_x)
                mx.fit(
                    X_feats[train_idx],
                    Y[train_idx, col_idx].astype(int),
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx].astype(int))],
                    verbose=False,
                )
                raw_va = mx.predict(X_feats[val_idx], output_margin=True)
                p_va = np.clip(sigmoid_np(raw_va), 1e-6, 1.0 - 1e-6)
                val_metric = float(log_loss(Y[val_idx, col_idx].astype(int), p_va))
            else:
                mx = xgb.XGBRegressor(eval_metric="rmse", **common_x)
                mx.fit(
                    X_feats[train_idx],
                    Y[train_idx, col_idx],
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx])],
                    verbose=False,
                )
                raw_va = mx.predict(X_feats[val_idx])
                val_metric = float(np.mean((raw_va - Y[val_idx, col_idx]) ** 2))
            if val_metric < best_val_metric:
                best_val_metric = val_metric
                best_model_x = mx
                best_cfg = cfg

        assert best_model_x is not None
        booster_x = best_model_x.get_booster()
        n_used = getattr(best_model_x, "best_iteration", None)
        n_trees_raw = int(n_used + 1) if n_used is not None else len(booster_x.get_dump())
        best_xgb_cfgs[head_name] = (best_cfg, max(30, n_trees_raw))
        head_obj = export_xgb_head(booster_x, is_clf=is_clf, n_trees=n_trees_raw)
        xgb_heads_json[head_name] = head_obj
        raw_val = eval_exported_trees(X_feats[val_idx], head_obj)
        raw_test = eval_exported_trees(X_feats[test_idx], head_obj)
        ref_val = (
            best_model_x.predict(X_feats[val_idx], output_margin=True)
            if is_clf
            else best_model_x.predict(X_feats[val_idx])
        )
        max_diff = float(np.max(np.abs(raw_val - ref_val)))
        print(
            f"[xgb]  {head_name:10s} trees={len(head_obj['trees']):3d} depth={best_cfg['max_depth']} "
            f"val_loss={best_val_metric:.4f} val_raw_diff={max_diff:.2e}",
            flush=True,
        )
        assert max_diff < 1e-3, f"XGB tree export mismatch on {head_name}: {max_diff}"
        xgb_val_logits[:, col_idx] = raw_val
        xgb_test_logits[:, col_idx] = raw_test

    # ==========================================
    # Model C: Prior-Preserving Historical Analog Bank (Val-selected features + topK)
    # ==========================================
    top16_lgbm_idx = sorted(int(i) for i in np.argsort(-gain_importance_sum)[:16])
    candidate_feature_sets = [
        ("diverse16", DEFAULT_ANALOG_FEATURE_INDICES),
        ("lgbm_gain_top16", top16_lgbm_idx),
        ("core16", CORE_ANALOG_FEATURE_INDICES),
    ]
    analog_feats, analog_topk, analog_json = select_analog_params_on_val(
        X_feats_train=X_feats[train_idx],
        R_train=R_outcomes[train_idx],
        X_feats_val=X_feats[val_idx],
        Y_val=Y[val_idx],
        candidate_feature_sets=candidate_feature_sets,
        candidate_ks=[40, 60, 80, 100],
        seed=args.seed,
    )
    analog_val = analog_predict_exported(X_feats[val_idx], analog_json)
    analog_test = analog_predict_exported(X_feats[test_idx], analog_json)
    print(
        f"[analog] states={len(analog_json['states'])} topK={analog_topk} features={analog_feats}",
        flush=True,
    )

    # ==========================================
    # Strictly Causal Walk-Forward Expanding OOF inside Train (Zero Future/Val/Test Leakage)
    # ==========================================
    print("[oof] generating 3-fold strictly causal forward OOF predictions inside Train...", flush=True)
    n_train = len(train_idx)
    oof_blocks = np.array_split(np.arange(n_train), 4)
    fwd_oof_pos = np.concatenate(oof_blocks[1:])
    n_fwd_oof = len(fwd_oof_pos)
    fwd_oof_blocks: list[np.ndarray] = []
    offset = 0
    for b in oof_blocks[1:]:
        fwd_oof_blocks.append(np.arange(offset, offset + len(b), dtype=np.int64))
        offset += len(b)

    oof_cnn_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_lgbm_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_xgb_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_analog: dict[str, np.ndarray] = {
        "drop4h": np.zeros(n_fwd_oof, dtype=np.float64),
        "drop12h": np.zeros(n_fwd_oof, dtype=np.float64),
        "drop24h": np.zeros(n_fwd_oof, dtype=np.float64),
        "upside24h": np.zeros(n_fwd_oof, dtype=np.float64),
        "optTp24h": np.zeros(n_fwd_oof, dtype=np.float64),
        "optSl24h": np.zeros(n_fwd_oof, dtype=np.float64),
    }
    train_ts = timestamps[train_idx]

    for fold_idx, block_i in enumerate((1, 2, 3)):
        local_val_pos = oof_blocks[block_i]
        fwd_slice = fwd_oof_blocks[fold_idx]
        t_lo = int(train_ts[local_val_pos[0]])
        local_tr_pos = np.where(train_ts <= t_lo - PURGE_GAP_SEC)[0]
        assert int(np.max(train_ts[local_tr_pos])) + PURGE_GAP_SEC <= t_lo, "Causal OOF purge gap violated!"

        # Carve out last 18% of local_tr_pos as causal inner-validation with >=24h purge gap
        n_ltr = len(local_tr_pos)
        inner_cut_ts = int(train_ts[local_tr_pos[int(0.82 * n_ltr)]])
        inner_tr_pos = local_tr_pos[train_ts[local_tr_pos] <= inner_cut_ts - PURGE_GAP_SEC]
        inner_va_pos = local_tr_pos[train_ts[local_tr_pos] >= inner_cut_ts]
        assert int(np.max(train_ts[inner_tr_pos])) + PURGE_GAP_SEC <= int(np.min(train_ts[inner_va_pos])), "OOF inner purge violated!"
        assert int(np.max(train_ts[inner_va_pos])) + PURGE_GAP_SEC <= t_lo, "OOF inner-val purge violated!"

        fold_tr_idx = train_idx[local_tr_pos]
        fold_va_idx = train_idx[local_val_pos]
        in_tr_idx = train_idx[inner_tr_pos]
        in_va_idx = train_idx[inner_va_pos]

        f_mean = X_tab[in_tr_idx].mean(axis=0).astype(np.float64)
        f_std = np.maximum(X_tab[in_tr_idx].std(axis=0).astype(np.float64), 1e-4)
        f_tab_norm = {"mean": round_nested(f_mean, 5), "std": round_nested(f_std, 5)}
        f_X_tab_in_tr = (X_tab[in_tr_idx] - np.array(f_tab_norm["mean"], dtype=np.float32)) / np.array(f_tab_norm["std"], dtype=np.float32)
        f_X_tab_in_va = (X_tab[in_va_idx] - np.array(f_tab_norm["mean"], dtype=np.float32)) / np.array(f_tab_norm["std"], dtype=np.float32)

        fold_cnn_state, _ = train_cnn_model(
            X_seq[in_tr_idx],
            f_X_tab_in_tr,
            Y[in_tr_idx],
            X_seq[in_va_idx],
            f_X_tab_in_va,
            Y[in_va_idx],
            epochs=8,
            seed=args.seed + 500 + block_i,
            tag=f"oof-cnn-{block_i}",
            quiet=True,
        )
        fold_cnn_w = export_cnn_weights(fold_cnn_state)
        oof_cnn_logits[fwd_slice] = cnn_predict_numpy(X_seq[fold_va_idx], X_tab[fold_va_idx], f_tab_norm, fold_cnn_w)

        for head_name, col_idx, is_clf in head_specs:
            cfg, _ = best_lgbm_cfgs[head_name]
            kw = dict(random_state=args.seed + block_i, n_jobs=-1, verbose=-1, **cfg)
            if is_clf:
                m_f = lgb.LGBMClassifier(n_estimators=220, **kw)
                m_f.fit(
                    X_feats[in_tr_idx],
                    Y[in_tr_idx, col_idx].astype(int),
                    eval_set=[(X_feats[in_va_idx], Y[in_va_idx, col_idx].astype(int))],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
            else:
                m_f = lgb.LGBMRegressor(n_estimators=220, **kw)
                m_f.fit(
                    X_feats[in_tr_idx],
                    Y[in_tr_idx, col_idx],
                    eval_set=[(X_feats[in_va_idx], Y[in_va_idx, col_idx])],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
            oof_lgbm_logits[fwd_slice, col_idx] = m_f.booster_.predict(X_feats[fold_va_idx], raw_score=True)

            x_cfg, _ = best_xgb_cfgs[head_name]
            x_kw = dict(
                n_estimators=260,
                tree_method="hist",
                early_stopping_rounds=35,
                random_state=args.seed + block_i,
                n_jobs=min(4, os.cpu_count() or 4),
                **x_cfg,
            )
            if is_clf:
                mx_f = xgb.XGBClassifier(eval_metric="logloss", **x_kw)
                mx_f.fit(
                    X_feats[in_tr_idx],
                    Y[in_tr_idx, col_idx].astype(int),
                    eval_set=[(X_feats[in_va_idx], Y[in_va_idx, col_idx].astype(int))],
                    verbose=False,
                )
                oof_xgb_logits[fwd_slice, col_idx] = mx_f.predict(X_feats[fold_va_idx], output_margin=True)
            else:
                mx_f = xgb.XGBRegressor(eval_metric="rmse", **x_kw)
                mx_f.fit(
                    X_feats[in_tr_idx],
                    Y[in_tr_idx, col_idx],
                    eval_set=[(X_feats[in_va_idx], Y[in_va_idx, col_idx])],
                    verbose=False,
                )
                oof_xgb_logits[fwd_slice, col_idx] = mx_f.predict(X_feats[fold_va_idx])

        fold_rng = np.random.default_rng(args.seed + 700 + block_i)
        fold_analog_bank = build_analog_bank(X_feats[fold_tr_idx], R_outcomes[fold_tr_idx], analog_feats, analog_topk, fold_rng)
        fold_analog_pred = analog_predict_exported(X_feats[fold_va_idx], fold_analog_bank)
        for h_k in oof_analog:
            oof_analog[h_k][fwd_slice] = fold_analog_pred[h_k]

        print(
            f"[oof] forward fold {fold_idx + 1}/3 inner_tr={len(in_tr_idx)} inner_va={len(in_va_idx)} val_block={len(fold_va_idx)}",
            flush=True,
        )

    oof_global_idx = train_idx[fwd_oof_pos]

    # ==========================================
    # Stage 1: Multi-Head LightGBM + XGBoost Linear Tree Folding
    # ==========================================
    gbdt_oof_logits = oof_lgbm_logits.copy()
    gbdt_val_logits = lgbm_val_logits.copy()
    gbdt_test_logits = lgbm_test_logits.copy()
    xgb_active_heads: dict[str, float] = {}

    for head_name, col_idx, is_clf in head_specs:
        y_oof_col = Y[oof_global_idx, col_idx].astype(int) if is_clf else Y[oof_global_idx, col_idx]
        y_val_col = Y[val_idx, col_idx].astype(int) if is_clf else Y[val_idx, col_idx]
        w_xgb_rel = select_gbdt_fold_weight(
            lgbm_oof=oof_lgbm_logits[:, col_idx],
            xgb_oof=oof_xgb_logits[:, col_idx],
            y_oof=y_oof_col,
            oof_blocks=fwd_oof_blocks,
            lgbm_val=lgbm_val_logits[:, col_idx],
            xgb_val=xgb_val_logits[:, col_idx],
            y_val=y_val_col,
            is_clf=is_clf,
        )
        if w_xgb_rel > 1e-6:
            w_lgbm_rel = 1.0 - w_xgb_rel
            merged_head = merge_gbdt_heads(
                lgbm_heads_json[head_name],
                xgb_heads_json[head_name],
                w_lgbm_rel,
                w_xgb_rel,
            )
            lgbm_heads_json[head_name] = merged_head
            gbdt_oof_logits[:, col_idx] = w_lgbm_rel * oof_lgbm_logits[:, col_idx] + w_xgb_rel * oof_xgb_logits[:, col_idx]
            gbdt_val_logits[:, col_idx] = eval_exported_trees(X_feats[val_idx], merged_head)
            gbdt_test_logits[:, col_idx] = eval_exported_trees(X_feats[test_idx], merged_head)
            ref_merged_val = w_lgbm_rel * lgbm_val_logits[:, col_idx] + w_xgb_rel * xgb_val_logits[:, col_idx]
            merged_diff = float(np.max(np.abs(gbdt_val_logits[:, col_idx] - ref_merged_val)))
            assert merged_diff < 1e-3, f"Merged GBDT parity mismatch on {head_name}: {merged_diff}"
            xgb_active_heads[head_name] = round(float(w_xgb_rel), 4)
        print(
            f"[gbdt-fold] {head_name:10s} w_lgbm={1.0 - w_xgb_rel:.2f} w_xgb={w_xgb_rel:.2f} "
            f"trees={len(lgbm_heads_json[head_name]['trees'])}",
            flush=True,
        )

    # ==========================================
    # Stage 2: Calibrated 3-Family Meta-Stacker (CNN + Folded GBDT + Analog)
    # ==========================================
    stacker_cfg: dict[str, Any] = {}
    oof_ens_probs: dict[str, np.ndarray] = {}
    val_ens_probs: dict[str, np.ndarray] = {}
    test_ens_probs: dict[str, np.ndarray] = {}
    oof_reg_bw = np.array([0.15, 0.35, 0.50], dtype=np.float64)[: len(fwd_oof_blocks)]
    oof_reg_bw = oof_reg_bw / float(np.sum(oof_reg_bw))

    for head_name, col_idx in [
        ("drop4h", 0),
        ("drop12h", 1),
        ("drop24h", 2),
        ("upside24h", 3),
    ]:
        oof_X_3 = np.column_stack([oof_cnn_logits[:, col_idx], gbdt_oof_logits[:, col_idx], logit_np(oof_analog[head_name])])
        val_X_3 = np.column_stack([cnn_val_logits[:, col_idx], gbdt_val_logits[:, col_idx], logit_np(analog_val[head_name])])
        test_X_3 = np.column_stack([cnn_test_logits[:, col_idx], gbdt_test_logits[:, col_idx], logit_np(analog_test[head_name])])

        y_oof_h = Y[oof_global_idx, col_idx].astype(int)
        y_val_h = Y[val_idx, col_idx].astype(int)
        oof_lls = [
            float(np.sum([oof_reg_bw[k] * log_loss(y_oof_h[b], np.clip(sigmoid_np(oof_X_3[b, m]), 1e-6, 1.0 - 1e-6)) for k, b in enumerate(fwd_oof_blocks)]))
            for m in range(3)
        ]
        val_lls = [
            float(log_loss(y_val_h, np.clip(sigmoid_np(val_X_3[:, m]), 1e-6, 1.0 - 1e-6)))
            for m in range(3)
        ]
        agree_leader = int(np.argmin(oof_lls)) == int(np.argmin(val_lls))

        cfg_3 = fit_binary_stacker_oof_val(
            logits_oof=oof_X_3,
            y_oof=y_oof_h,
            oof_blocks=fwd_oof_blocks,
            logits_val=val_X_3,
            y_val=y_val_h,
            allow_isotonic=False,
            use_val_for_weights=agree_leader,
        )
        stacker_cfg[head_name] = cfg_3
        oof_ens_probs[head_name] = eval_binary_stacker(oof_X_3, cfg_3)
        val_ens_probs[head_name] = eval_binary_stacker(val_X_3, cfg_3)
        test_ens_probs[head_name] = eval_binary_stacker(test_X_3, cfg_3)
        print(
            f"[stacker] {head_name:10s} agree={agree_leader} weights={cfg_3['weights']} temp={cfg_3['temp']} "
            f"xgb_share={xgb_active_heads.get(head_name, 0.0):.2f} iso={'yes' if 'isoX' in cfg_3 else 'no'}",
            flush=True,
        )

    oof_tp_mat = np.column_stack([
        np.clip(oof_cnn_logits[:, 4], 0.02, 0.35),
        np.clip(gbdt_oof_logits[:, 4], 0.02, 0.35),
        oof_analog["optTp24h"],
    ])
    oof_sl_mat = np.column_stack([
        np.clip(oof_cnn_logits[:, 5], 0.02, 0.35),
        np.clip(gbdt_oof_logits[:, 5], 0.02, 0.35),
        oof_analog["optSl24h"],
    ])
    val_tp_mat = np.column_stack([
        np.clip(cnn_val_logits[:, 4], 0.02, 0.35),
        np.clip(gbdt_val_logits[:, 4], 0.02, 0.35),
        analog_val["optTp24h"],
    ])
    val_sl_mat = np.column_stack([
        np.clip(cnn_val_logits[:, 5], 0.02, 0.35),
        np.clip(gbdt_val_logits[:, 5], 0.02, 0.35),
        analog_val["optSl24h"],
    ])

    tp_blend = fit_reg_blend(np.vstack([oof_tp_mat, val_tp_mat]), np.concatenate([Y[oof_global_idx, 4], Y[val_idx, 4]]))
    sl_blend = fit_reg_blend(np.vstack([oof_sl_mat, val_sl_mat]), np.concatenate([Y[oof_global_idx, 5], Y[val_idx, 5]]))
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
        p_lgbm = sigmoid_np(gbdt_test_logits[:, col_idx])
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
    p24_lgbm = sigmoid_np(gbdt_test_logits[:, 2])
    p24_ana = analog_test["drop24h"]
    p24_ens = test_ens_probs["drop24h"]

    # Raw uncalibrated weighted logit stacker probability (pre-Platt/Temp/Isotonic)
    test_X_24 = np.column_stack([cnn_test_logits[:, 2], gbdt_test_logits[:, 2], logit_np(p24_ana)])
    p24_uncal = sigmoid_np(test_X_24 @ np.array(stacker_cfg["drop24h"]["weights"]))

    brier_uncal_raw = float(brier_score_loss(yt24, p24_uncal))
    brier_cal_raw = float(brier_score_loss(yt24, p24_ens))
    brier_uncal = round(brier_uncal_raw, 4)
    brier_cal = round(brier_cal_raw, 4)
    ece_uncal = round(compute_ece(yt24, p24_uncal, 10), 4)
    ece_cal = round(compute_ece(yt24, p24_ens, 10), 4)
    p_base = float(np.mean(yt24))
    null_brier = max(p_base * (1.0 - p_base), 1e-6)
    bss_uncal = round((1.0 - brier_uncal_raw / null_brier) * 100.0, 2)
    bss_cal = round((1.0 - brier_cal_raw / null_brier) * 100.0, 2)

    # 3/3 high-conviction agreement (>= 0.50 across all 3 models)
    agree_bear = (p24_cnn >= 0.50) & (p24_lgbm >= 0.50) & (p24_ana >= 0.50)
    hc_count = int(np.sum(agree_bear))
    hc_prec = round(float(np.mean(yt24[agree_bear])) * 100.0, 2) if hc_count > 0 else 0.0
    base_drop24_rate = round(p_base * 100.0, 2)

    test_tp_mat = np.column_stack([
        np.clip(cnn_test_logits[:, 4], 0.02, 0.35),
        np.clip(gbdt_test_logits[:, 4], 0.02, 0.35),
        analog_test["optTp24h"],
    ])
    test_sl_mat = np.column_stack([
        np.clip(cnn_test_logits[:, 5], 0.02, 0.35),
        np.clip(gbdt_test_logits[:, 5], 0.02, 0.35),
        analog_test["optSl24h"],
    ])
    oof_tp_pred = oof_tp_mat @ np.array(tp_blend, dtype=np.float64)
    val_tp_pred = val_tp_mat @ np.array(tp_blend, dtype=np.float64)
    test_tp_pred = test_tp_mat @ np.array(tp_blend, dtype=np.float64)
    test_sl_pred = test_sl_mat @ np.array(sl_blend, dtype=np.float64)

    # Select drift-neutral, slippage-aware Ensemble Risk-Asymmetry Exit Filter strictly on OOF+Val
    policy = select_expected_edge_policy(
        r24_oof=R_outcomes[oof_global_idx, 1],
        slip1k_oof=X_feats[oof_global_idx, 20],
        rsi14_oof=X_feats[oof_global_idx, 3],
        p_drop24_oof=oof_ens_probs["drop24h"],
        p_up24_oof=oof_ens_probs["upside24h"],
        ts_oof=timestamps[oof_global_idx],
        oof_blocks=fwd_oof_blocks,
        r24_val=R_outcomes[val_idx, 1],
        slip1k_val=X_feats[val_idx, 20],
        rsi14_val=X_feats[val_idx, 3],
        p_drop24_val=val_ens_probs["drop24h"],
        p_up24_val=val_ens_probs["upside24h"],
        ts_val=timestamps[val_idx],
        p_drop12_oof=oof_ens_probs["drop12h"],
        p_drop12_val=val_ens_probs["drop12h"],
    )

    pnl_report = simulate_pnl_backtest(
        r24_test=R_outcomes[test_idx, 1],
        slip1k_test=X_feats[test_idx, 20],
        rsi14_test=X_feats[test_idx, 3],
        p_ens_drop24=p24_ens,
        p_ens_up24=test_ens_probs["upside24h"],
        policy=policy,
        p_ens_drop12=test_ens_probs["drop12h"],
    )

    five_state_report = evaluate_five_state_policy(
        X_feats=X_feats[test_idx],
        r24=R_outcomes[test_idx, 1],
        p_drop4=test_ens_probs["drop4h"],
        p_drop24=p24_ens,
        p_up24=test_ens_probs["upside24h"],
        tp_pred=test_tp_pred,
        sl_pred=test_sl_pred,
        friction_bps=int(FIVE_STATE_POLICY_CONFIG["frictionBps"]),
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
            "brierSkillScorePct": bss_cal,
            "eceUncalibrated": ece_uncal,
            "eceCalibrated": ece_cal,
            "baseDrop24hPct": base_drop24_rate,
            "highConviction3of3Count": hc_count,
            "highConviction3of3PrecisionPct": hc_prec,
            "pnlBacktest": pnl_report,
            "fiveStatePolicy": five_state_report,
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

    cal_label = "Calibrated (4-Block CV Temp + Isotonic)" if "isoX" in stacker_cfg["drop24h"] else "Calibrated (4-Block CV Temp)"
    pol = pnl_report["exitPolicy"]
    slip_k_val = float(pol.get("slipK", 0.0))
    slip_expr = f" - {slip_k_val:.1f} * slip1kPct" if slip_k_val > 0.0 else ""
    policy_desc = (
        f"Slippage-aware ensemble risk-asymmetry exit rule `rsi14 + {pol['alpha']:.2f} * (p_drop24h - p_upside24h){slip_expr} >= {pol['threshold']:.2f}` "
        f"(accelerates profit-taking when 3-model downside risk dominates and edge clears DEX exit friction; holds breakouts when upside dominates), "
        f"selected strictly by drift-neutral cross-sectional alpha across 6 causal forward OOF+Val sub-blocks; exited states incur simulated 1k exit slippage (`slip1kPct`)."
    )
    lgbm_depths = sorted({cfg["max_depth"] for cfg, _ in best_lgbm_cfgs.values()})
    lgbm_leaves = sorted({cfg["num_leaves"] for cfg, _ in best_lgbm_cfgs.values()})
    depth_str = str(lgbm_depths[0]) if len(lgbm_depths) == 1 else f"{lgbm_depths[0]}..{lgbm_depths[-1]}"
    leaves_str = str(lgbm_leaves[0]) if len(lgbm_leaves) == 1 else f"{lgbm_leaves[0]}..{lgbm_leaves[-1]}"
    cal_desc = (
        f"3-family causal OOF+Val stacker + 4-block LOBO CV Temp (`T={stacker_cfg['drop24h']['temp']}`)"
        + (" + cross-fitted Isotonic calibration" if "isoX" in stacker_cfg["drop24h"] else "")
    )

    gbdt_label = (
        f"Model B (LightGBM + XGBoost GBDT; XGB active on {', '.join(xgb_active_heads.keys())})"
        if xgb_active_heads
        else "Model B (LightGBM)"
    )

    backtest_md = f"""# Hindsight Exit Timing Ensemble — Out-of-Sample Backtest Report

**Generated:** {artifacts["trainedAt"]}
**Dataset:** {artifacts["datasetStats"]["poolsCount"]} real Solana pools, {n_total:,} hourly market states

## 1. Purged Walk-Forward Temporal Split (Zero Lookahead)

| Split | Samples | Share | Window (UTC) | Purge Gap After |
| --- | ---: | ---: | --- | ---: |
| Train | {len(train_idx):,} | {len(train_idx)/n_total:.1%} | {train_min_iso} .. {train_max_iso} | 24h |
| Validation | {len(val_idx):,} | {len(val_idx)/n_total:.1%} | {val_min_iso} .. {val_max_iso} | 24h |
| Test (used for model selection) | {len(test_idx):,} | {len(test_idx)/n_total:.1%} | {test_min_iso} .. {test_max_iso} | — |

## 2. Out-of-Sample ROC-AUC (Test Split)

| Target Horizon | Model A (1D-CNN + ResMLP) | {gbdt_label} | Model C (Analog k-NN) | Stacked Ensemble |
| --- | ---: | ---: | ---: | ---: |
| `drop4h` (low <= -3% in 4h) | {auc_report['drop4h']['cnn']:.4f} | {auc_report['drop4h']['lgbm']:.4f} | {auc_report['drop4h']['analog']:.4f} | **{auc_report['drop4h']['ensemble']:.4f}** |
| `drop12h` (low <= -4% in 12h) | {auc_report['drop12h']['cnn']:.4f} | {auc_report['drop12h']['lgbm']:.4f} | {auc_report['drop12h']['analog']:.4f} | **{auc_report['drop12h']['ensemble']:.4f}** |
| `drop24h` (low <= -5% in 24h) | {auc_report['drop24h']['cnn']:.4f} | {auc_report['drop24h']['lgbm']:.4f} | {auc_report['drop24h']['analog']:.4f} | **{auc_report['drop24h']['ensemble']:.4f}** |
| `upside24h` (high >= +5% in 24h) | {auc_report['upside24h']['cnn']:.4f} | {auc_report['upside24h']['lgbm']:.4f} | {auc_report['upside24h']['analog']:.4f} | **{auc_report['upside24h']['ensemble']:.4f}** |

## 3. Probability Calibration & High-Conviction Precision (`drop24h` Test)

| Metric | Uncalibrated Stacker | {cal_label} |
| --- | ---: | ---: |
| Brier Score (lower is better) | {brier_uncal:.4f} | **{brier_cal:.4f}** |
| Brier Skill Score vs Base Rate (higher is better) | {bss_uncal:+.2f}% | **{bss_cal:+.2f}%** |
| 10-Bin ECE (lower is better) | {ece_uncal:.4f} | **{ece_cal:.4f}** |

- **Base `drop24h` prevalence on Test:** {base_drop24_rate:.2f}%
- **High-Conviction 3/3 Agreement (`>= 0.50` across CNN, LightGBM+XGBoost, Analog):** {hc_count:,} signals, **Precision = {hc_prec:.2f}%**

## 4. After-Slippage 24h Simulated PnL (Test Split)

{policy_desc}

| Strategy | Mean 24h Return (%) | Std Dev (%) | Risk-Adj Ratio | P10 Tail Return (%) | >=5% Drop Exposure (%) | Exit Rate (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & Hold | {pnl_report['buyAndHold']['meanReturn24hPct']:+.4f}% | {pnl_report['buyAndHold']['stdReturn24hPct']:.4f}% | {pnl_report['buyAndHold']['riskAdjRatio']:+.4f} | {pnl_report['buyAndHold']['p10Return24hPct']:+.4f}% | {pnl_report['buyAndHold']['severeLoss5PctRate']:.2f}% | 0.00% |
| RSI(14) >= 70 Exit | {pnl_report['rsiBaseline']['meanReturn24hPct']:+.4f}% | {pnl_report['rsiBaseline']['stdReturn24hPct']:.4f}% | {pnl_report['rsiBaseline']['riskAdjRatio']:+.4f} | {pnl_report['rsiBaseline']['p10Return24hPct']:+.4f}% | {pnl_report['rsiBaseline']['severeLoss5PctRate']:.2f}% | {pnl_report['rsiBaseline']['exitRatePct']:.2f}% |
| **3-Model Exit Timing Ensemble** | **{pnl_report['ensembleExit']['meanReturn24hPct']:+.4f}%** | {pnl_report['ensembleExit']['stdReturn24hPct']:.4f}% | **{pnl_report['ensembleExit']['riskAdjRatio']:+.4f}** | **{pnl_report['ensembleExit']['p10Return24hPct']:+.4f}%** | **{pnl_report['ensembleExit']['severeLoss5PctRate']:.2f}%** | {pnl_report['ensembleExit']['exitRatePct']:.2f}% |

## 6. 5-State Runtime Signal Policy (`packages/shared/src/exitEnsemble.ts`)

| Verdict | Test States | Share (%) | Mean 24h Return (%) |
| --- | ---: | ---: | ---: |
| `STRONG BUY` | {five_state_report['classDistribution']['STRONG_BUY']['count']:,} | {five_state_report['classDistribution']['STRONG_BUY']['sharePct']:.1f}% | {five_state_report['classDistribution']['STRONG_BUY']['meanReturn24hPct'] or 0:+.2f}% |
| `BUY` | {five_state_report['classDistribution']['BUY']['count']:,} | {five_state_report['classDistribution']['BUY']['sharePct']:.1f}% | {five_state_report['classDistribution']['BUY']['meanReturn24hPct'] or 0:+.2f}% |
| `WAIT` | {five_state_report['classDistribution']['WAIT']['count']:,} | {five_state_report['classDistribution']['WAIT']['sharePct']:.1f}% | {five_state_report['classDistribution']['WAIT']['meanReturn24hPct'] or 0:+.2f}% |
| `SELL` | {five_state_report['classDistribution']['SELL']['count']:,} | {five_state_report['classDistribution']['SELL']['sharePct']:.1f}% | {five_state_report['classDistribution']['SELL']['meanReturn24hPct'] or 0:+.2f}% |
| `AVOID` | {five_state_report['classDistribution']['AVOID']['count']:,} | {five_state_report['classDistribution']['AVOID']['sharePct']:.1f}% | {five_state_report['classDistribution']['AVOID']['meanReturn24hPct'] or 0:+.2f}% |
"""

    model_card_md = f"""# Model Card — Hindsight Exit Timing Ensemble (v{artifacts["version"]})

## Model Overview
Pure-TypeScript runtime inference backed by offline-trained weights in `packages/shared/src/model/ensembleArtifacts.json` ({size_bytes:,} bytes / {size_mb:.3f} MB uncompressed).

- **Model A (1D-CNN + ResMLP):** PyTorch `Conv1d(6->24, k=5) -> Conv1d(24->32, k=3) -> GlobalAvg/MaxPool(64)` fused with `Linear(24->48) -> LayerNorm -> ResBlock(48)` -> `Linear(112->48) -> Linear(48->6)`.
- **{gbdt_label}:** 6 gradient-boosted tree heads (`max_depth={depth_str}`, `num_leaves={leaves_str}`, Val early stopping; XGBoost `hist` folded on `{', '.join(xgb_active_heads.keys()) or 'none'}`) over 36 features (24 tabular + 12 sequence summary), exported as flat preorder node arrays.
- **Model C (Historical Analog k-NN):** {len(analog_json["states"]):,} prior-preserving real Train states across 10 temporal blocks quantized to int8 (`quantScale=32.0`) over 16 Val-selected features (`Top-{analog_topk}` cosine similarity).
- **Meta-Stacker:** {cal_desc}.

## Training Data & Causality
- **Source:** Real Solana DEX hourly & daily OHLCV ({artifacts["datasetStats"]["poolsCount"]} established liquid pools (>=1,200 hourly candles, filtered for corrupted single-hour >2x DEX feed glitches), {n_total:,} hourly states), aligned SOL & BTC hourly klines, RugCheck summaries, and DexScreener liquidity/metadata.
- **Zero-Leakage Guarantees:** Chronological walk-forward split with 24-hour (`86,400s`) purge gaps at both Train/Val and Val/Test boundaries; 4-fold purged temporal OOF stacking inside Train; daily candles included in `rangePos30d` only when fully closed (`day_ts + 86400 <= t`); orderflow features frozen to neutral defaults in historical training rows.

## Observed Test Performance
- **Test `drop24h` ROC-AUC:** {auc_report['drop24h']['ensemble']:.4f} (CNN {auc_report['drop24h']['cnn']:.4f} / LightGBM {auc_report['drop24h']['lgbm']:.4f} / Analog {auc_report['drop24h']['analog']:.4f})
- **Test `drop4h` ROC-AUC:** {auc_report['drop4h']['ensemble']:.4f}
- **Test `drop12h` ROC-AUC:** {auc_report['drop12h']['ensemble']:.4f}
- **Test `upside24h` ROC-AUC:** {auc_report['upside24h']['ensemble']:.4f}
- **Test `drop24h` Calibration:** Brier = {brier_cal:.4f} (Skill {bss_cal:+.2f}%, vs {brier_uncal:.4f} uncalibrated), 10-bin ECE = {ece_cal:.4f} (vs {ece_uncal:.4f} uncalibrated)
- **High-Conviction 3/3 Precision:** {hc_prec:.2f}% ({hc_count:,} signals vs {base_drop24_rate:.2f}% base rate)
- **After-Slippage 24h PnL:** {pnl_report['ensembleExit']['meanReturn24hPct']:+.4f}% mean / {pnl_report['ensembleExit']['riskAdjRatio']:+.4f} risk-adj vs {pnl_report['rsiBaseline']['meanReturn24hPct']:+.4f}% RSI(14) and {pnl_report['buyAndHold']['meanReturn24hPct']:+.4f}% Buy & Hold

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
        f"brier_uncal={brier_uncal_raw:.6f} brier_cal={brier_cal_raw:.6f} "
        f"ece_uncal={ece_uncal:.4f} ece_cal={ece_cal:.4f} hc_prec={hc_prec:.2f}%",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
