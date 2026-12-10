#!/usr/bin/env python3
"""
Hindsight Model Architecture & XGBoost Ablation Benchmark.

Benchmarks 10 configurations on the exact same 24h-purged chronological
Train / Val / Test split of solana_dataset_v2.npz (zero Test leakage):
  1. Logistic Regression (36-feature linear baseline)
  2. Model C: Historical Analog k-NN (quantized int8 cosine retrieval)
  3. Model B1: LightGBM (tuned regularized GBDT baseline)
  4. Model B2: XGBoost (hist tree method, Val early stopping, tuned)
  5. Model A1: Baseline 1D-CNN + ResMLP (Conv1d k=5 -> Conv1d k=3)
  6. Model A2: Multi-Scale Dilated 1D-CNN + ResMLP (parallel k=3,5,7 + dilation=2 + residual)
  7. Model A3: Temporal Conv1d + GRU Hybrid + ResMLP
  8. Shipped Round 1 3-Model Ensemble (CNN + LightGBM + Analog) & Repro 3-Model
  9. 4-Model Ensemble with XGBoost (CNN-A1 + LightGBM + XGBoost + Analog)
 10. Best Time-Series + GBDT Ensemble (Val-best TS + LightGBM + XGBoost + Analog)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import xgboost as xgb
from scipy.optimize import minimize
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader, TensorDataset

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from train_ensemble import (  # noqa: E402
    CORE_ANALOG_FEATURE_INDICES,
    DEFAULT_ANALOG_FEATURE_INDICES,
    PURGE_GAP_SEC,
    ExitEnsembleNet,
    analog_predict_exported,
    build_analog_bank,
    cnn_predict_numpy,
    compute_ece,
    eval_binary_stacker,
    eval_exported_trees,
    export_cnn_weights,
    fit_platt_brier_weighted,
    fit_platt_weighted,
    flatten_lgbm_tree,
    logit_np,
    round_nested,
    select_analog_params_on_val,
    select_expected_edge_policy,
    sigmoid_np,
    simulate_pnl_backtest,
)


HEAD_SPECS = [
    ("drop4h", 0, True),
    ("drop12h", 1, True),
    ("drop24h", 2, True),
    ("upside24h", 3, True),
    ("optTp24h", 4, False),
    ("optSl24h", 5, False),
]

BINARY_HEADS = [("drop4h", 0), ("drop12h", 1), ("drop24h", 2), ("upside24h", 3)]


class MultiScaleDilatedCnnNet(nn.Module):
    """Model A2: Parallel multi-scale kernels (k=3,5,7) + dilated residual block + ResMLP."""

    def __init__(self, dropout: float = 0.30) -> None:
        super().__init__()
        self.b3 = nn.Conv1d(6, 12, kernel_size=3, padding=1)
        self.b5 = nn.Conv1d(6, 12, kernel_size=5, padding=2)
        self.b7 = nn.Conv1d(6, 12, kernel_size=7, padding=3)
        self.dconv1 = nn.Conv1d(36, 36, kernel_size=3, padding=2, dilation=2)
        self.dconv2 = nn.Conv1d(36, 36, kernel_size=3, padding=1)
        self.tab_in = nn.Linear(24, 48)
        self.tab_ln = nn.LayerNorm(48, eps=1e-5)
        self.res1 = nn.Linear(48, 48)
        self.res2 = nn.Linear(48, 48)
        self.fuse = nn.Linear(120, 48)
        self.head = nn.Linear(48, 6)
        self.drop = nn.Dropout(dropout)

    def forward(self, seq: torch.Tensor, tab: torch.Tensor) -> torch.Tensor:
        if self.training:
            seq = seq + 0.005 * torch.randn_like(seq)
            tab = tab + 0.05 * torch.randn_like(tab)
        x = seq.transpose(1, 2)
        stem = F.relu(torch.cat([self.b3(x), self.b5(x), self.b7(x)], dim=1))
        d = F.relu(self.dconv1(stem))
        d = F.relu(self.dconv2(d) + stem)
        avg_pool = d.mean(dim=2)
        max_pool = d.amax(dim=2)

        h = self.drop(F.relu(self.tab_ln(self.tab_in(tab))))
        r = self.drop(F.relu(self.res1(h)))
        h = F.relu(self.res2(r) + h)

        z = self.drop(F.relu(self.fuse(torch.cat([avg_pool, max_pool, h], dim=1))))
        return self.head(z)


class ConvGruHybridNet(nn.Module):
    """Model A3: Strided Conv1d stem + GRU sequence encoder + LayerNorm ResMLP."""

    def __init__(self, dropout: float = 0.30) -> None:
        super().__init__()
        self.stem = nn.Conv1d(6, 24, kernel_size=5, stride=2, padding=2)
        self.gru = nn.GRU(24, 32, num_layers=1, batch_first=True)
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
        x = F.relu(self.stem(seq.transpose(1, 2))).transpose(1, 2)
        out, hn = self.gru(x)
        seq_vec = torch.cat([hn[-1], out.mean(dim=1)], dim=1)

        h = self.drop(F.relu(self.tab_ln(self.tab_in(tab))))
        r = self.drop(F.relu(self.res1(h)))
        h = F.relu(self.res2(r) + h)

        z = self.drop(F.relu(self.fuse(torch.cat([seq_vec, h], dim=1))))
        return self.head(z)


def train_torch_sequence_model(
    model_cls: type[nn.Module],
    X_seq_tr: np.ndarray,
    X_tab_norm_tr: np.ndarray,
    Y_tr: np.ndarray,
    X_seq_va: np.ndarray | None,
    X_tab_norm_va: np.ndarray | None,
    Y_va: np.ndarray | None,
    epochs: int = 10,
    seed: int = 42,
    tag: str = "nn",
    quiet: bool = False,
) -> tuple[nn.Module, dict[str, torch.Tensor], float]:
    """Train a PyTorch sequence+tabular model with warmup+cosine LR and Val AUC early stopping."""
    torch.manual_seed(seed)
    g = torch.Generator().manual_seed(seed)
    train_ds = TensorDataset(
        torch.from_numpy(X_seq_tr),
        torch.from_numpy(X_tab_norm_tr),
        torch.from_numpy(Y_tr),
    )
    train_loader = DataLoader(train_ds, batch_size=512, shuffle=True, drop_last=False, generator=g)

    model = model_cls(dropout=0.30)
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
                v_logits = predict_torch_batched(model, val_seq_t, val_tab_t)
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
    model.load_state_dict(best_state)
    model.eval()
    return model, best_state, best_sel_score


def predict_torch_batched(
    model: nn.Module,
    seq_t: torch.Tensor,
    tab_t: torch.Tensor,
    batch_size: int = 2048,
) -> torch.Tensor:
    model.eval()
    outs: list[torch.Tensor] = []
    with torch.no_grad():
        for start in range(0, len(seq_t), batch_size):
            end = min(len(seq_t), start + batch_size)
            outs.append(model(seq_t[start:end], tab_t[start:end]).detach().cpu())
    return torch.cat(outs, dim=0)


def measure_torch_json_bytes(state: dict[str, torch.Tensor], tab_norm: dict[str, Any]) -> int:
    payload = {
        "tabNorm": tab_norm,
        "weights": {k: round_nested(v.numpy(), 4) for k, v in state.items()},
    }
    return len(json.dumps(payload, separators=(",", ":")).encode("utf-8"))


def measure_torch_latency_ms(
    model: nn.Module,
    seq_arr: np.ndarray,
    tab_norm_arr: np.ndarray,
    n_samples: int = 200,
) -> float:
    model.eval()
    samples_s = [torch.from_numpy(seq_arr[i : i + 1]) for i in range(n_samples)]
    samples_t = [torch.from_numpy(tab_norm_arr[i : i + 1]) for i in range(n_samples)]
    with torch.no_grad():
        for i in range(10):
            _ = model(samples_s[i], samples_t[i])
        t0 = time.perf_counter()
        for i in range(n_samples):
            _ = model(samples_s[i], samples_t[i])
        return ((time.perf_counter() - t0) * 1000.0) / n_samples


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
        # XGBoost routes < split_condition to 'yes'; <= nextafter(float32(thresh), -inf) matches < on float32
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


def fit_general_stacker_oof_val(
    logits_oof: np.ndarray,
    y_oof: np.ndarray,
    oof_blocks: list[np.ndarray],
    logits_val: np.ndarray,
    y_val: np.ndarray,
    allow_isotonic: bool = True,
) -> dict[str, Any]:
    """
    General K-model causal OOF+Val stacker matching train_ensemble.py methodology:
      - Selects simplex weights strictly on the 3 causal forward OOF blocks (zero Val selection bias).
      - Applies 4-block Leave-One-Block-Out CV pure temperature scaling (+ optional smooth isotonic).
    """
    n_oof, k_models = logits_oof.shape
    logits_all = np.vstack([logits_oof, logits_val])
    y_all = np.concatenate([y_oof, y_val])
    block_indices: list[np.ndarray] = [b for b in oof_blocks] + [
        np.arange(n_oof, n_oof + len(y_val), dtype=np.int64)
    ]
    n_blocks = len(block_indices)

    oof_block_weights = np.array([0.20, 0.35, 0.45], dtype=np.float64)[: len(oof_blocks)]
    oof_block_weights = oof_block_weights / float(np.sum(oof_block_weights))

    oof_sw = np.zeros(n_oof, dtype=np.float64)
    for k, b_idx in enumerate(oof_blocks):
        oof_sw[b_idx] = oof_block_weights[k] / max(len(b_idx), 1)

    scales = np.maximum(np.std(logits_oof, axis=0), 1e-3)
    candidates: list[np.ndarray] = []

    if k_models == 3:
        for i in range(21):
            u0 = i / 20.0
            for j in range(21 - i):
                u1 = j / 20.0
                u2 = max(0.0, 1.0 - u0 - u1)
                w_raw = np.array([u0, u1, u2], dtype=np.float64) / scales
                if float(np.sum(w_raw)) > 1e-8:
                    candidates.append(w_raw / float(np.sum(w_raw)))
    else:
        # K == 4 (step 0.10 simplex + single-model vertices)
        steps = 10
        for i in range(steps + 1):
            for j in range(steps + 1 - i):
                for l in range(steps + 1 - i - j):
                    m = steps - i - j - l
                    u = np.array([i, j, l, m], dtype=np.float64) / steps
                    w_raw = u / scales
                    if float(np.sum(w_raw)) > 1e-8:
                        candidates.append(w_raw / float(np.sum(w_raw)))

    for reg_val in (1e-3, 1e-2, 5e-2, 0.2):
        def oof_only_obj(params: np.ndarray, reg: float = reg_val) -> float:
            w = params[:k_models]
            b = params[k_models]
            z = logits_oof @ w + b
            p = np.clip(sigmoid_np(z), 1e-6, 1.0 - 1e-6)
            nll = -float(np.sum(oof_sw * (y_oof * np.log(p) + (1.0 - y_oof) * np.log(1.0 - p))))
            return nll + reg * float(np.sum(w ** 2)) + 1e-4 * float(b ** 2)

        x0 = np.concatenate([np.full(k_models, 1.0 / k_models), [0.0]])
        bounds = [(0.0, 5.0)] * k_models + [(-3.0, 3.0)]
        res = minimize(oof_only_obj, x0=x0, bounds=bounds, method="L-BFGS-B")
        w_fit = np.maximum(0.0, res.x[:k_models])
        if float(np.sum(w_fit)) > 1e-6:
            candidates.append(w_fit / float(np.sum(w_fit)))

    standalone_oof_aucs = [
        float(np.sum([oof_block_weights[k] * roc_auc_score(y_oof[b], logits_oof[b, j]) for k, b in enumerate(oof_blocks)]))
        for j in range(k_models)
    ]
    max_standalone_oof_auc = max(standalone_oof_aucs)

    scored_w: list[tuple[float, float, np.ndarray]] = []
    for w in candidates:
        z_oof = logits_oof @ w
        aucs = [float(roc_auc_score(y_oof[b], z_oof[b])) for b in oof_blocks]
        mean_auc = float(np.sum([oof_block_weights[k] * aucs[k] for k in range(len(oof_blocks))]))
        _, _, nll_oof = fit_platt_weighted(
            z_oof, y_oof, sample_weights=oof_sw, fit_intercept=False, reg_a=1e-3, a_bounds=(0.45, 1.0)
        )
        scored_w.append((mean_auc, nll_oof, w))

    max_cand_auc = max(c[0] for c in scored_w)
    if max_cand_auc >= max_standalone_oof_auc - 0.0005:
        auc_floor = max(max_standalone_oof_auc, max_cand_auc - 0.0005)
        valid_w = [c for c in scored_w if c[0] >= auc_floor]
        if not valid_w:
            valid_w = [c for c in scored_w if c[0] >= max_standalone_oof_auc - 0.0005]
        _, _, best_w = min(valid_w, key=lambda c: (c[1], -c[0]))
    else:
        best_j = int(np.argmax(standalone_oof_aucs))
        best_w = np.zeros(k_models, dtype=np.float64)
        best_w[best_j] = 1.0

    z_all_best = logits_all @ best_w
    eq_bw = np.ones(n_blocks, dtype=np.float64) / n_blocks
    cal_modes = [
        ("brier_temp_eq_r005", eq_bw, 5e-3),
        ("brier_temp_eq_r020", eq_bw, 2e-2),
    ]

    uncal_briers = [float(brier_score_loss(y_all[b], sigmoid_np(z_all_best[b]))) for b in block_indices]
    uncal_eces = [compute_ece(y_all[b], sigmoid_np(z_all_best[b]), 10) for b in block_indices]
    ref_oob_brier = float(np.mean(uncal_briers))
    ref_oob_ece = float(np.mean(uncal_eces))

    best_cal_mode: tuple[str, np.ndarray, float] | None = None
    best_cal_score = ref_oob_brier + 0.25 * ref_oob_ece

    for mode_name, bw, reg_a_val in cal_modes:
        oob_briers, oob_eces = [], []
        for hold_i, hold_idx in enumerate(block_indices):
            tr_mask = np.ones(len(y_all), dtype=bool)
            tr_mask[hold_idx] = False
            sw_fold = np.zeros(len(y_all), dtype=np.float64)
            bw_rem = np.array([bw[k] for k in range(n_blocks) if k != hold_i], dtype=np.float64)
            bw_rem /= float(np.sum(bw_rem))
            rem_pos = 0
            for k, b_idx in enumerate(block_indices):
                if k == hold_i:
                    continue
                sw_fold[b_idx] = bw_rem[rem_pos] / max(len(b_idx), 1)
                rem_pos += 1
            a_f, _ = fit_platt_brier_weighted(
                z_all_best[tr_mask], y_all[tr_mask], sample_weights=sw_fold[tr_mask],
                fit_intercept=False, reg_a=reg_a_val, reg_c=0.0, a_bounds=(0.90, 1.00),
            )
            p_oob = sigmoid_np(a_f * z_all_best[hold_idx])
            oob_briers.append(float(brier_score_loss(y_all[hold_idx], p_oob)))
            oob_eces.append(compute_ece(y_all[hold_idx], p_oob, 10))
        m_b, m_e = float(np.mean(oob_briers)), float(np.mean(oob_eces))
        score = m_b + 0.25 * m_e
        if m_b < ref_oob_brier and m_e < ref_oob_ece and score < best_cal_score:
            best_cal_score = score
            best_cal_mode = (mode_name, bw, reg_a_val)

    a_final = 1.0
    if best_cal_mode is not None:
        _, bw, reg_a_val = best_cal_mode
        sw_final = np.zeros(len(y_all), dtype=np.float64)
        bw_norm = bw / float(np.sum(bw))
        for k, b_idx in enumerate(block_indices):
            sw_final[b_idx] = bw_norm[k] / max(len(b_idx), 1)
        a_raw, _ = fit_platt_brier_weighted(
            z_all_best, y_all, sample_weights=sw_final,
            fit_intercept=False, reg_a=reg_a_val, reg_c=0.0, a_bounds=(0.90, 1.00),
        )
        a_final = 0.70 * a_raw + 0.30 * 1.0

    temp = 1.0 / a_final
    out: dict[str, Any] = {
        "weights": round_nested(best_w, 5),
        "bias": 0.0,
        "temp": round(temp, 4),
    }

    if allow_isotonic:
        p_platt_all = sigmoid_np(z_all_best / temp)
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


def select_policy_val_only(
    r24_val: np.ndarray,
    slip1k_val: np.ndarray,
    rsi14_val: np.ndarray,
    p_drop24_val: np.ndarray,
    p_up24_val: np.ndarray,
    ts_val: np.ndarray,
) -> dict[str, float]:
    """Val-only drift-neutral exit policy selector for standalone models without OOF."""
    _, inv = np.unique(ts_val, return_inverse=True)
    r_mkt = (np.bincount(inv, weights=r24_val) / np.maximum(np.bincount(inv), 1))[inv]
    rex_val = r24_val - r_mkt

    rsi_ex_rets = np.where(rsi14_val >= 0.70, -slip1k_val, rex_val)
    rsi_ex = float(np.mean(rsi_ex_rets))
    rsi_raw = float(np.mean(np.where(rsi14_val >= 0.70, -slip1k_val, r24_val)))

    nv = len(r24_val)
    thirds = [slice(0, nv // 3), slice(nv // 3, (2 * nv) // 3), slice((2 * nv) // 3, nv)]
    sub_rsi = [float(np.mean(rsi_ex_rets[sl])) for sl in thirds]

    best_policy = {"alpha": 0.35, "threshold": 0.71}
    best_rank: tuple[bool, int, float] = (False, -1, -1e9)
    edge = p_drop24_val - p_up24_val

    for alpha in (0.35, 0.50, 0.65):
        score = rsi14_val + alpha * edge
        for th in (0.71, 0.72, 0.73, 0.74, 0.75):
            ex = score >= th
            frac = float(np.mean(ex))
            if frac < 0.025 or frac > 0.048:
                continue
            ex_rets = np.where(ex, -slip1k_val, rex_val)
            raw_rets = np.where(ex, -slip1k_val, r24_val)
            ex_mean = float(np.mean(ex_rets))
            raw_mean = float(np.mean(raw_rets))
            wins = sum(1 for k, sl in enumerate(thirds) if float(np.mean(ex_rets[sl])) > sub_rsi[k])
            beats = (ex_mean > rsi_ex) and (raw_mean > rsi_raw)
            rank = (beats, wins, ex_mean - rsi_ex)
            if rank > best_rank:
                best_rank = rank
                best_policy = {"alpha": float(alpha), "threshold": float(th)}
    return best_policy


def evaluate_model_on_test(
    name: str,
    y_test: np.ndarray,
    probs_test: dict[str, np.ndarray],
    r24_test: np.ndarray,
    slip1k_test: np.ndarray,
    rsi14_test: np.ndarray,
    policy: dict[str, float],
    latency_ms: float,
    size_bytes: int,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute full untouched Test metrics (4-head AUC, drop24h Brier/BSS/ECE, 24h PnL)."""
    aucs = {
        head: round(float(roc_auc_score(y_test[:, col].astype(int), probs_test[head])), 4)
        for head, col in BINARY_HEADS
    }
    yt24 = y_test[:, 2].astype(int)
    p24 = np.clip(probs_test["drop24h"], 1e-6, 1.0 - 1e-6)
    brier = float(brier_score_loss(yt24, p24))
    p_base = float(np.mean(yt24))
    null_brier = max(p_base * (1.0 - p_base), 1e-6)
    bss = (1.0 - brier / null_brier) * 100.0
    ece = compute_ece(yt24, p24, 10)
    pnl = simulate_pnl_backtest(
        r24_test=r24_test,
        slip1k_test=slip1k_test,
        rsi14_test=rsi14_test,
        p_ens_drop24=p24,
        p_ens_up24=probs_test["upside24h"],
        policy=policy,
    )
    res: dict[str, Any] = {
        "name": name,
        "auc": aucs,
        "meanAuc": round(float(np.mean(list(aucs.values()))), 4),
        "drop24hBrier": round(brier, 4),
        "drop24hBssPct": round(bss, 2),
        "drop24hEce": round(ece, 4),
        "latencyMs": round(latency_ms, 3),
        "artifactKb": round(size_bytes / 1024.0, 1),
        "artifactBytes": int(size_bytes),
        "exitPolicy": policy,
        "pnl": pnl["ensembleExit"],
    }
    if extra:
        res.update(extra)
    return res


def evaluate_shipped_artifact(
    artifacts_path: Path,
    X_seq_test: np.ndarray,
    X_feats_test: np.ndarray,
    y_test: np.ndarray,
    r24_test: np.ndarray,
) -> dict[str, Any]:
    """Evaluate the exact shipped Round 1 ensembleArtifacts.json on Test."""
    raw_bytes = artifacts_path.read_bytes()
    art = json.loads(raw_bytes.decode("utf-8"))
    X_tab_test = X_feats_test[:, :24]

    cnn_logits = cnn_predict_numpy(X_seq_test, X_tab_test, art["tabNorm"], art["cnn"])
    lgbm_logits = np.column_stack([
        eval_exported_trees(X_feats_test, art["lgbm"]["heads"][h])
        for h in ("drop4h", "drop12h", "drop24h", "upside24h")
    ])
    analog_probs = analog_predict_exported(X_feats_test, art["analog"])

    ens_probs: dict[str, np.ndarray] = {}
    for col, (head, _) in enumerate(BINARY_HEADS):
        mat = np.column_stack([cnn_logits[:, col], lgbm_logits[:, col], logit_np(analog_probs[head])])
        ens_probs[head] = eval_binary_stacker(mat, art["stacker"][head])

    # Measure single-sample latency in Python
    n_bench = 200
    t0 = time.perf_counter()
    for i in range(n_bench):
        c_l = cnn_predict_numpy(X_seq_test[i : i + 1], X_tab_test[i : i + 1], art["tabNorm"], art["cnn"])
        l_l = [
            eval_exported_trees(X_feats_test[i : i + 1], art["lgbm"]["heads"][h])[0]
            for h in ("drop4h", "drop12h", "drop24h", "upside24h")
        ]
        a_p = analog_predict_exported(X_feats_test[i : i + 1], art["analog"])
        for col, (head, _) in enumerate(BINARY_HEADS):
            _ = eval_binary_stacker(
                np.array([[float(c_l[0, col]), float(l_l[col]), float(logit_np(a_p[head][0]))]]),
                art["stacker"][head],
            )
    lat_ms = ((time.perf_counter() - t0) * 1000.0) / n_bench

    policy = art["testMetrics"]["pnlBacktest"]["exitPolicy"]
    return evaluate_model_on_test(
        name="Shipped Round 1 (CNN-A1 + LGBM + Analog)",
        y_test=y_test,
        probs_test=ens_probs,
        r24_test=r24_test,
        slip1k_test=X_feats_test[:, 20],
        rsi14_test=X_feats_test[:, 3],
        policy=policy,
        latency_ms=lat_ms,
        size_bytes=len(raw_bytes),
        extra={"reportedInArtifact": art["testMetrics"]},
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Benchmark XGBoost, LightGBM, Logistic Regression, Analog k-NN, and 1D-CNN/GRU variants on purged Solana walk-forward splits."
    )
    parser.add_argument(
        "--data",
        default="/tmp/hindsight-ml-data/solana_dataset_v2.npz",
        help="Path to cached .npz dataset",
    )
    parser.add_argument(
        "--artifacts",
        default="packages/shared/src/model/ensembleArtifacts.json",
        help="Path to shipped ensembleArtifacts.json for Round 1 anchor check",
    )
    parser.add_argument(
        "--out-json",
        default="/tmp/hindsight-ml-data/benchmark_results.json",
        help="Output path for JSON benchmark report",
    )
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=10)
    args = parser.parse_args()

    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(min(4, os.cpu_count() or 4))

    data_path = Path(args.data)
    if not data_path.exists():
        print(f"ERROR: Dataset not found at {data_path}", file=sys.stderr)
        return 1

    npz = np.load(data_path, allow_pickle=False)
    X_seq = npz["X_seq"].astype(np.float32)
    X_feats = npz["X_feats"].astype(np.float32)
    Y = npz["Y"].astype(np.float32)
    R_outcomes = npz["R_outcomes"].astype(np.float32)
    timestamps = npz["timestamps"].astype(np.int64)
    meta = json.loads(str(npz["meta_json"]))

    X_tab = X_feats[:, :24]
    n_total = len(timestamps)

    # Exact same purged walk-forward split as ml/train_ensemble.py
    train_cut_ts = int(timestamps[int(0.68 * n_total)])
    train_idx = np.where(timestamps <= train_cut_ts)[0]
    val_min_ts = int(np.max(timestamps[train_idx])) + PURGE_GAP_SEC
    after_train = np.where(timestamps >= val_min_ts)[0]
    mid_ts = int(np.median(timestamps[after_train])) - (PURGE_GAP_SEC // 2)
    val_idx = np.where((timestamps >= val_min_ts) & (timestamps <= mid_ts))[0]
    test_min_ts = int(np.max(timestamps[val_idx])) + PURGE_GAP_SEC
    test_idx = np.where(timestamps >= test_min_ts)[0]

    assert np.max(timestamps[train_idx]) + PURGE_GAP_SEC <= np.min(timestamps[val_idx])
    assert np.max(timestamps[val_idx]) + PURGE_GAP_SEC <= np.min(timestamps[test_idx])

    print(
        f"[split] pools={meta.get('poolsCount')} total={n_total:,} "
        f"train={len(train_idx):,} val={len(val_idx):,} test={len(test_idx):,} "
        f"gaps={(int(np.min(timestamps[val_idx]) - np.max(timestamps[train_idx]))) // 3600}h / "
        f"{(int(np.min(timestamps[test_idx]) - np.max(timestamps[val_idx]))) // 3600}h",
        flush=True,
    )

    y_val = Y[val_idx]
    y_test = Y[test_idx]
    r24_val = R_outcomes[val_idx, 1]
    r24_test = R_outcomes[test_idx, 1]
    slip_val = X_feats[val_idx, 20]
    slip_test = X_feats[test_idx, 20]
    rsi_val = X_feats[val_idx, 3]
    rsi_test = X_feats[test_idx, 3]
    ts_val = timestamps[val_idx]

    results: list[dict[str, Any]] = []

    # ------------------------------------------
    # 0. Shipped Round 1 Artifact Anchor
    # ------------------------------------------
    art_path = Path(args.artifacts)
    if art_path.exists():
        shipped_res = evaluate_shipped_artifact(art_path, X_seq[test_idx], X_feats[test_idx], y_test, r24_test)
        results.append(shipped_res)
        print(
            f"[shipped] drop4={shipped_res['auc']['drop4h']:.4f} drop12={shipped_res['auc']['drop12h']:.4f} "
            f"drop24={shipped_res['auc']['drop24h']:.4f} up24={shipped_res['auc']['upside24h']:.4f} "
            f"ece={shipped_res['drop24hEce']:.4f} pnl={shipped_res['pnl']['meanReturn24hPct']:+.4f}%",
            flush=True,
        )

    # ------------------------------------------
    # 1. Logistic Regression Baseline
    # ------------------------------------------
    print("[1/7] Training Logistic Regression baseline...", flush=True)
    lr_scaler = StandardScaler().fit(X_feats[train_idx])
    X_lr_tr = lr_scaler.transform(X_feats[train_idx])
    X_lr_va = lr_scaler.transform(X_feats[val_idx])
    X_lr_te = lr_scaler.transform(X_feats[test_idx])

    lr_models: dict[str, LogisticRegression] = {}
    lr_val_probs: dict[str, np.ndarray] = {}
    lr_test_probs: dict[str, np.ndarray] = {}
    for head_name, col_idx in BINARY_HEADS:
        best_c = 0.1
        best_ll = float("inf")
        best_clf: LogisticRegression | None = None
        for c_val in (0.01, 0.1, 1.0):
            clf = LogisticRegression(C=c_val, max_iter=500, solver="lbfgs", random_state=args.seed)
            clf.fit(X_lr_tr, Y[train_idx, col_idx].astype(int))
            p_va = np.clip(clf.predict_proba(X_lr_va)[:, 1], 1e-6, 1.0 - 1e-6)
            ll = float(log_loss(y_val[:, col_idx].astype(int), p_va))
            if ll < best_ll:
                best_ll = ll
                best_c = c_val
                best_clf = clf
        assert best_clf is not None
        lr_models[head_name] = best_clf
        lr_val_probs[head_name] = best_clf.predict_proba(X_lr_va)[:, 1]
        lr_test_probs[head_name] = best_clf.predict_proba(X_lr_te)[:, 1]
        print(f"  [logreg] {head_name:10s} best_C={best_c} val_ll={best_ll:.4f}", flush=True)

    # Latency & JSON size for LogReg
    lr_json_bytes = len(
        json.dumps(
            {
                "mean": round_nested(lr_scaler.mean_, 5),
                "scale": round_nested(lr_scaler.scale_, 5),
                "heads": {
                    h: {
                        "w": round_nested(m.coef_[0], 6),
                        "b": round(float(m.intercept_[0]), 6),
                    }
                    for h, m in lr_models.items()
                },
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    lr_mean = lr_scaler.mean_
    lr_scale = lr_scaler.scale_
    lr_w = np.vstack([lr_models[h].coef_[0] for h, _ in BINARY_HEADS])
    lr_b = np.array([lr_models[h].intercept_[0] for h, _ in BINARY_HEADS])
    t0 = time.perf_counter()
    for i in range(500):
        z = ((X_feats[test_idx[i]] - lr_mean) / lr_scale) @ lr_w.T + lr_b
        _ = sigmoid_np(z)
    lr_lat_ms = ((time.perf_counter() - t0) * 1000.0) / 500.0
    lr_policy = select_policy_val_only(
        r24_val, slip_val, rsi_val, lr_val_probs["drop24h"], lr_val_probs["upside24h"], ts_val
    )
    results.append(
        evaluate_model_on_test(
            "Logistic Regression (36-feat linear)", y_test, lr_test_probs,
            r24_test, slip_test, rsi_test, lr_policy, lr_lat_ms, lr_json_bytes,
        )
    )

    # ------------------------------------------
    # 2. Model B1: LightGBM
    # ------------------------------------------
    print("[2/7] Training LightGBM (Model B1)...", flush=True)
    lgbm_grid = [
        dict(max_depth=4, num_leaves=15, min_child_samples=120, learning_rate=0.025, colsample_bytree=0.75, subsample=0.8, subsample_freq=1, reg_alpha=1.0, reg_lambda=5.0),
        dict(max_depth=3, num_leaves=7, min_child_samples=150, learning_rate=0.030, colsample_bytree=0.70, subsample=0.8, subsample_freq=1, reg_alpha=2.0, reg_lambda=8.0),
        dict(max_depth=5, num_leaves=23, min_child_samples=200, learning_rate=0.020, colsample_bytree=0.65, subsample=0.8, subsample_freq=1, reg_alpha=2.0, reg_lambda=10.0),
        dict(max_depth=4, num_leaves=15, min_child_samples=80, learning_rate=0.020, colsample_bytree=0.80, subsample=0.8, subsample_freq=1, reg_alpha=0.5, reg_lambda=3.0),
    ]
    lgbm_heads_json: dict[str, Any] = {}
    lgbm_val_logits = np.zeros((len(val_idx), 6), dtype=np.float64)
    lgbm_test_logits = np.zeros((len(test_idx), 6), dtype=np.float64)
    best_lgbm_cfgs: dict[str, tuple[dict[str, Any], int]] = {}
    gain_imp_sum = np.zeros(X_feats.shape[1], dtype=np.float64)

    for head_name, col_idx, is_clf in HEAD_SPECS:
        best_val_metric = float("inf")
        best_booster = None
        best_cfg = lgbm_grid[0]
        for cfg in lgbm_grid:
            kw = dict(random_state=args.seed, n_jobs=4, verbose=-1, **cfg)
            if is_clf:
                m = lgb.LGBMClassifier(n_estimators=220, **kw)
                m.fit(
                    X_feats[train_idx], Y[train_idx, col_idx].astype(int),
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx].astype(int))],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
                p_va = np.clip(sigmoid_np(m.booster_.predict(X_feats[val_idx], raw_score=True)), 1e-6, 1.0 - 1e-6)
                vm = float(log_loss(y_val[:, col_idx].astype(int), p_va))
            else:
                m = lgb.LGBMRegressor(n_estimators=220, **kw)
                m.fit(
                    X_feats[train_idx], Y[train_idx, col_idx],
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx])],
                    callbacks=[lgb.early_stopping(stopping_rounds=35, verbose=False)],
                )
                pr = m.booster_.predict(X_feats[val_idx], raw_score=True)
                vm = float(np.mean((pr - y_val[:, col_idx]) ** 2))
            if vm < best_val_metric:
                best_val_metric = vm
                best_booster = m.booster_
                best_cfg = cfg
        assert best_booster is not None
        best_lgbm_cfgs[head_name] = (best_cfg, max(30, best_booster.num_trees()))
        if is_clf:
            imp = best_booster.feature_importance(importance_type="gain").astype(np.float64)
            if np.sum(imp) > 0:
                gain_imp_sum += imp / np.sum(imp)
        dumped = best_booster.dump_model()
        head_obj = {"baseScore": 0.0, "trees": [flatten_lgbm_tree(t["tree_structure"]) for t in dumped["tree_info"]]}
        lgbm_heads_json[head_name] = head_obj
        lgbm_val_logits[:, col_idx] = eval_exported_trees(X_feats[val_idx], head_obj)
        lgbm_test_logits[:, col_idx] = eval_exported_trees(X_feats[test_idx], head_obj)
        print(
            f"  [lgbm] {head_name:10s} trees={len(head_obj['trees']):3d} depth={best_cfg['max_depth']} val_loss={best_val_metric:.4f}",
            flush=True,
        )

    lgbm_json_bytes = len(json.dumps({"numFeatures": 36, "heads": lgbm_heads_json}, separators=(",", ":")).encode("utf-8"))
    t0 = time.perf_counter()
    for i in range(200):
        for h, _, _ in HEAD_SPECS:
            _ = eval_exported_trees(X_feats[test_idx[i] : test_idx[i] + 1], lgbm_heads_json[h])
    lgbm_lat_ms = ((time.perf_counter() - t0) * 1000.0) / 200.0
    lgbm_val_probs = {h: sigmoid_np(lgbm_val_logits[:, col]) for h, col in BINARY_HEADS}
    lgbm_test_probs = {h: sigmoid_np(lgbm_test_logits[:, col]) for h, col in BINARY_HEADS}

    # ------------------------------------------
    # 3. Model B2: XGBoost
    # ------------------------------------------
    print("[3/7] Training XGBoost (Model B2, hist)...", flush=True)
    xgb_grid = [
        dict(max_depth=4, min_child_weight=80, learning_rate=0.025, subsample=0.80, colsample_bytree=0.75, reg_alpha=1.0, reg_lambda=5.0),
        dict(max_depth=3, min_child_weight=120, learning_rate=0.030, subsample=0.80, colsample_bytree=0.70, reg_alpha=2.0, reg_lambda=8.0),
        dict(max_depth=5, min_child_weight=150, learning_rate=0.020, subsample=0.80, colsample_bytree=0.65, reg_alpha=2.0, reg_lambda=10.0),
        dict(max_depth=4, min_child_weight=50, learning_rate=0.020, subsample=0.80, colsample_bytree=0.80, reg_alpha=0.5, reg_lambda=3.0),
    ]
    xgb_heads_json: dict[str, Any] = {}
    xgb_val_logits = np.zeros((len(val_idx), 6), dtype=np.float64)
    xgb_test_logits = np.zeros((len(test_idx), 6), dtype=np.float64)
    best_xgb_cfgs: dict[str, tuple[dict[str, Any], int]] = {}

    for head_name, col_idx, is_clf in HEAD_SPECS:
        best_val_metric = float("inf")
        best_model_x = None
        best_cfg = xgb_grid[0]
        for cfg in xgb_grid:
            common_x = dict(
                n_estimators=260,
                tree_method="hist",
                early_stopping_rounds=35,
                random_state=args.seed,
                n_jobs=4,
                **cfg,
            )
            if is_clf:
                mx = xgb.XGBClassifier(eval_metric="logloss", **common_x)
                mx.fit(
                    X_feats[train_idx], Y[train_idx, col_idx].astype(int),
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx].astype(int))],
                    verbose=False,
                )
                raw_va = mx.predict(X_feats[val_idx], output_margin=True)
                p_va = np.clip(sigmoid_np(raw_va), 1e-6, 1.0 - 1e-6)
                vm = float(log_loss(y_val[:, col_idx].astype(int), p_va))
            else:
                mx = xgb.XGBRegressor(eval_metric="rmse", **common_x)
                mx.fit(
                    X_feats[train_idx], Y[train_idx, col_idx],
                    eval_set=[(X_feats[val_idx], Y[val_idx, col_idx])],
                    verbose=False,
                )
                raw_va = mx.predict(X_feats[val_idx])
                vm = float(np.mean((raw_va - y_val[:, col_idx]) ** 2))
            if vm < best_val_metric:
                best_val_metric = vm
                best_model_x = mx
                best_cfg = cfg

        assert best_model_x is not None
        booster_x = best_model_x.get_booster()
        n_used = getattr(best_model_x, "best_iteration", None)
        n_trees_raw = int(n_used + 1) if n_used is not None else len(booster_x.get_dump())
        best_xgb_cfgs[head_name] = (best_cfg, max(30, n_trees_raw))

        head_obj = export_xgb_head(booster_x, is_clf=is_clf, n_trees=n_trees_raw)
        xgb_heads_json[head_name] = head_obj
        raw_va_exp = eval_exported_trees(X_feats[val_idx], head_obj)
        raw_te_exp = eval_exported_trees(X_feats[test_idx], head_obj)
        ref_va = (
            best_model_x.predict(X_feats[val_idx], output_margin=True)
            if is_clf
            else best_model_x.predict(X_feats[val_idx])
        )
        max_diff = float(np.max(np.abs(raw_va_exp - ref_va)))
        xgb_val_logits[:, col_idx] = raw_va_exp
        xgb_test_logits[:, col_idx] = raw_te_exp
        print(
            f"  [xgb]  {head_name:10s} trees={len(head_obj['trees']):3d} depth={best_cfg['max_depth']} "
            f"val_loss={best_val_metric:.4f} flat_diff={max_diff:.2e}",
            flush=True,
        )
        assert max_diff < 1e-3, f"XGB tree export mismatch on {head_name}: {max_diff}"

    xgb_json_bytes = len(json.dumps({"numFeatures": 36, "heads": xgb_heads_json}, separators=(",", ":")).encode("utf-8"))
    t0 = time.perf_counter()
    for i in range(200):
        for h, _, _ in HEAD_SPECS:
            _ = eval_exported_trees(X_feats[test_idx[i] : test_idx[i] + 1], xgb_heads_json[h])
    xgb_lat_ms = ((time.perf_counter() - t0) * 1000.0) / 200.0
    xgb_val_probs = {h: sigmoid_np(xgb_val_logits[:, col]) for h, col in BINARY_HEADS}
    xgb_test_probs = {h: sigmoid_np(xgb_test_logits[:, col]) for h, col in BINARY_HEADS}

    # ------------------------------------------
    # 4. Model C: Historical Analog k-NN
    # ------------------------------------------
    print("[4/7] Building Historical Analog k-NN (Model C)...", flush=True)
    top16_lgbm_idx = sorted(int(i) for i in np.argsort(-gain_imp_sum)[:16])
    analog_feats, analog_topk, analog_json = select_analog_params_on_val(
        X_feats_train=X_feats[train_idx],
        R_train=R_outcomes[train_idx],
        X_feats_val=X_feats[val_idx],
        Y_val=y_val,
        candidate_feature_sets=[
            ("diverse16", DEFAULT_ANALOG_FEATURE_INDICES),
            ("lgbm_gain_top16", top16_lgbm_idx),
            ("core16", CORE_ANALOG_FEATURE_INDICES),
        ],
        candidate_ks=[40, 60, 80, 100],
        seed=args.seed,
    )
    analog_val = analog_predict_exported(X_feats[val_idx], analog_json)
    analog_test = analog_predict_exported(X_feats[test_idx], analog_json)
    analog_json_bytes = len(json.dumps(analog_json, separators=(",", ":")).encode("utf-8"))
    t0 = time.perf_counter()
    for i in range(200):
        _ = analog_predict_exported(X_feats[test_idx[i] : test_idx[i] + 1], analog_json)
    analog_lat_ms = ((time.perf_counter() - t0) * 1000.0) / 200.0

    # ------------------------------------------
    # 5. Deep Time-Series Models: A1, A2, A3
    # ------------------------------------------
    print("[5/7] Training Time-Series Neural Architectures (A1, A2, A3)...", flush=True)
    tab_mean = X_tab[train_idx].mean(axis=0).astype(np.float64)
    tab_std = np.maximum(X_tab[train_idx].std(axis=0).astype(np.float64), 1e-4)
    tab_norm = {"mean": round_nested(tab_mean, 5), "std": round_nested(tab_std, 5)}
    X_tab_norm = (X_tab - np.array(tab_norm["mean"], dtype=np.float32)) / np.array(tab_norm["std"], dtype=np.float32)

    # Model A1: Baseline 1D-CNN + ResMLP (2 seeds matching train_ensemble selection style)
    best_a1_state = None
    best_a1_val_auc = -float("inf")
    for s_off in (0, 101):
        _, st, val_auc = train_torch_sequence_model(
            ExitEnsembleNet,
            X_seq[train_idx], X_tab_norm[train_idx], Y[train_idx],
            X_seq[val_idx], X_tab_norm[val_idx], y_val,
            epochs=args.epochs, seed=args.seed + s_off, tag=f"a1-cnn-s{args.seed + s_off}",
        )
        if val_auc > best_a1_val_auc:
            best_a1_val_auc = val_auc
            best_a1_state = st
    assert best_a1_state is not None
    a1_weights = export_cnn_weights(best_a1_state)
    a1_val_logits = cnn_predict_numpy(X_seq[val_idx], X_tab[val_idx], tab_norm, a1_weights)
    a1_test_logits = cnn_predict_numpy(X_seq[test_idx], X_tab[test_idx], tab_norm, a1_weights)
    a1_json_bytes = len(json.dumps({"tabNorm": tab_norm, "cnn": a1_weights}, separators=(",", ":")).encode("utf-8"))
    t0 = time.perf_counter()
    for i in range(200):
        _ = cnn_predict_numpy(X_seq[test_idx[i] : test_idx[i] + 1], X_tab[test_idx[i] : test_idx[i] + 1], tab_norm, a1_weights)
    a1_lat_ms = ((time.perf_counter() - t0) * 1000.0) / 200.0

    # Model A2: Multi-Scale Dilated 1D-CNN + ResMLP
    a2_model, a2_state, a2_val_auc = train_torch_sequence_model(
        MultiScaleDilatedCnnNet,
        X_seq[train_idx], X_tab_norm[train_idx], Y[train_idx],
        X_seq[val_idx], X_tab_norm[val_idx], y_val,
        epochs=args.epochs, seed=args.seed, tag="a2-dilated",
    )
    a2_val_logits = predict_torch_batched(a2_model, torch.from_numpy(X_seq[val_idx]), torch.from_numpy(X_tab_norm[val_idx])).numpy().astype(np.float64)
    a2_test_logits = predict_torch_batched(a2_model, torch.from_numpy(X_seq[test_idx]), torch.from_numpy(X_tab_norm[test_idx])).numpy().astype(np.float64)
    a2_json_bytes = measure_torch_json_bytes(a2_state, tab_norm)
    a2_lat_ms = measure_torch_latency_ms(a2_model, X_seq[test_idx], X_tab_norm[test_idx])

    # Model A3: Temporal Conv1d + GRU Hybrid + ResMLP
    a3_model, a3_state, a3_val_auc = train_torch_sequence_model(
        ConvGruHybridNet,
        X_seq[train_idx], X_tab_norm[train_idx], Y[train_idx],
        X_seq[val_idx], X_tab_norm[val_idx], y_val,
        epochs=args.epochs, seed=args.seed, tag="a3-conv-gru",
    )
    a3_val_logits = predict_torch_batched(a3_model, torch.from_numpy(X_seq[val_idx]), torch.from_numpy(X_tab_norm[val_idx])).numpy().astype(np.float64)
    a3_test_logits = predict_torch_batched(a3_model, torch.from_numpy(X_seq[test_idx]), torch.from_numpy(X_tab_norm[test_idx])).numpy().astype(np.float64)
    a3_json_bytes = measure_torch_json_bytes(a3_state, tab_norm)
    a3_lat_ms = measure_torch_latency_ms(a3_model, X_seq[test_idx], X_tab_norm[test_idx])

    ts_candidates = {
        "cnn_a1": ("Model A1 (1D-CNN + ResMLP)", ExitEnsembleNet, best_a1_val_auc, a1_val_logits, a1_test_logits, a1_lat_ms, a1_json_bytes),
        "cnn_a2": ("Model A2 (Multi-Scale Dilated 1D-CNN)", MultiScaleDilatedCnnNet, a2_val_auc, a2_val_logits, a2_test_logits, a2_lat_ms, a2_json_bytes),
        "cnn_a3": ("Model A3 (Temporal Conv1d + GRU)", ConvGruHybridNet, a3_val_auc, a3_val_logits, a3_test_logits, a3_lat_ms, a3_json_bytes),
    }
    best_ts_key = max(ts_candidates, key=lambda k: ts_candidates[k][2])
    best_ts_label, best_ts_cls, best_ts_val_auc, best_ts_val_logits, best_ts_test_logits, best_ts_lat, best_ts_bytes = ts_candidates[best_ts_key]
    print(f"[ts-select] Val-best time-series architecture: {best_ts_key} ({best_ts_label}) val_mean_auc={best_ts_val_auc:.4f}", flush=True)

    # ------------------------------------------
    # 6. Strictly Causal 3-Fold Forward OOF inside Train
    # ------------------------------------------
    print("[6/7] Generating strictly causal 3-fold forward OOF predictions inside Train...", flush=True)
    n_train = len(train_idx)
    oof_blocks = np.array_split(np.arange(n_train), 4)
    fwd_oof_pos = np.concatenate(oof_blocks[1:])
    n_fwd_oof = len(fwd_oof_pos)
    fwd_oof_blocks: list[np.ndarray] = []
    offset = 0
    for b in oof_blocks[1:]:
        fwd_oof_blocks.append(np.arange(offset, offset + len(b), dtype=np.int64))
        offset += len(b)

    oof_a1_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_best_ts_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_lgbm_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_xgb_logits = np.zeros((n_fwd_oof, 6), dtype=np.float64)
    oof_analog: dict[str, np.ndarray] = {h: np.zeros(n_fwd_oof, dtype=np.float64) for h, _, _ in HEAD_SPECS}
    train_ts = timestamps[train_idx]

    for fold_idx, block_i in enumerate((1, 2, 3)):
        local_val_pos = oof_blocks[block_i]
        fwd_slice = fwd_oof_blocks[fold_idx]
        t_lo = int(train_ts[local_val_pos[0]])
        local_tr_pos = np.where(train_ts <= t_lo - PURGE_GAP_SEC)[0]
        assert int(np.max(train_ts[local_tr_pos])) + PURGE_GAP_SEC <= t_lo

        fold_tr_idx = train_idx[local_tr_pos]
        fold_va_idx = train_idx[local_val_pos]

        f_mean = X_tab[fold_tr_idx].mean(axis=0).astype(np.float64)
        f_std = np.maximum(X_tab[fold_tr_idx].std(axis=0).astype(np.float64), 1e-4)
        f_tab_norm = {"mean": round_nested(f_mean, 5), "std": round_nested(f_std, 5)}
        f_X_tab_tr = (X_tab[fold_tr_idx] - np.array(f_tab_norm["mean"], dtype=np.float32)) / np.array(f_tab_norm["std"], dtype=np.float32)
        f_X_tab_va = (X_tab[fold_va_idx] - np.array(f_tab_norm["mean"], dtype=np.float32)) / np.array(f_tab_norm["std"], dtype=np.float32)

        _, f_a1_state, _ = train_torch_sequence_model(
            ExitEnsembleNet, X_seq[fold_tr_idx], f_X_tab_tr, Y[fold_tr_idx],
            None, None, None, epochs=4, seed=args.seed + 500 + block_i, tag=f"oof-a1-{block_i}", quiet=True,
        )
        oof_a1_logits[fwd_slice] = cnn_predict_numpy(X_seq[fold_va_idx], X_tab[fold_va_idx], f_tab_norm, export_cnn_weights(f_a1_state))

        if best_ts_key == "cnn_a1":
            oof_best_ts_logits[fwd_slice] = oof_a1_logits[fwd_slice]
        else:
            f_ts_model, _, _ = train_torch_sequence_model(
                best_ts_cls, X_seq[fold_tr_idx], f_X_tab_tr, Y[fold_tr_idx],
                None, None, None, epochs=4, seed=args.seed + 600 + block_i, tag=f"oof-ts-{block_i}", quiet=True,
            )
            oof_best_ts_logits[fwd_slice] = predict_torch_batched(
                f_ts_model, torch.from_numpy(X_seq[fold_va_idx]), torch.from_numpy(f_X_tab_va)
            ).numpy().astype(np.float64)

        for head_name, col_idx, is_clf in HEAD_SPECS:
            l_cfg, l_trees = best_lgbm_cfgs[head_name]
            l_est = min(l_trees, 140)
            l_kw = dict(random_state=args.seed + block_i, n_jobs=4, verbose=-1, **l_cfg)
            if is_clf:
                ml = lgb.LGBMClassifier(n_estimators=l_est, **l_kw)
                ml.fit(X_feats[fold_tr_idx], Y[fold_tr_idx, col_idx].astype(int))
            else:
                ml = lgb.LGBMRegressor(n_estimators=l_est, **l_kw)
                ml.fit(X_feats[fold_tr_idx], Y[fold_tr_idx, col_idx])
            oof_lgbm_logits[fwd_slice, col_idx] = ml.booster_.predict(X_feats[fold_va_idx], raw_score=True)

            x_cfg, x_trees = best_xgb_cfgs[head_name]
            x_est = min(x_trees, 140)
            x_kw = dict(n_estimators=x_est, tree_method="hist", random_state=args.seed + block_i, n_jobs=4, **x_cfg)
            if is_clf:
                mx = xgb.XGBClassifier(**x_kw)
                mx.fit(X_feats[fold_tr_idx], Y[fold_tr_idx, col_idx].astype(int), verbose=False)
                oof_xgb_logits[fwd_slice, col_idx] = mx.predict(X_feats[fold_va_idx], output_margin=True)
            else:
                mx = xgb.XGBRegressor(**x_kw)
                mx.fit(X_feats[fold_tr_idx], Y[fold_tr_idx, col_idx], verbose=False)
                oof_xgb_logits[fwd_slice, col_idx] = mx.predict(X_feats[fold_va_idx])

        fold_rng = np.random.default_rng(args.seed + 700 + block_i)
        fold_analog_bank = build_analog_bank(X_feats[fold_tr_idx], R_outcomes[fold_tr_idx], analog_feats, analog_topk, fold_rng)
        fold_analog_pred = analog_predict_exported(X_feats[fold_va_idx], fold_analog_bank)
        for h_k in oof_analog:
            oof_analog[h_k][fwd_slice] = fold_analog_pred[h_k]

        print(f"  [oof] fold {fold_idx + 1}/3 past_train={len(fold_tr_idx):,} val_block={len(fold_va_idx):,}", flush=True)

    oof_global_idx = train_idx[fwd_oof_pos]

    # Standalone policies & evaluations for Analog, LightGBM, XGBoost, A1, A2, A3
    analog_policy = select_expected_edge_policy(
        R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
        oof_analog["drop24h"], oof_analog["upside24h"], timestamps[oof_global_idx], fwd_oof_blocks,
        r24_val, slip_val, rsi_val, analog_val["drop24h"], analog_val["upside24h"], ts_val,
    )
    results.append(
        evaluate_model_on_test(
            f"Model C (Analog k-NN, topK={analog_topk})", y_test, analog_test,
            r24_test, slip_test, rsi_test, analog_policy, analog_lat_ms, analog_json_bytes,
        )
    )

    lgbm_policy = select_expected_edge_policy(
        R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
        sigmoid_np(oof_lgbm_logits[:, 2]), sigmoid_np(oof_lgbm_logits[:, 3]), timestamps[oof_global_idx], fwd_oof_blocks,
        r24_val, slip_val, rsi_val, lgbm_val_probs["drop24h"], lgbm_val_probs["upside24h"], ts_val,
    )
    results.append(
        evaluate_model_on_test(
            "Model B1 (LightGBM)", y_test, lgbm_test_probs,
            r24_test, slip_test, rsi_test, lgbm_policy, lgbm_lat_ms, lgbm_json_bytes,
        )
    )

    xgb_policy = select_expected_edge_policy(
        R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
        sigmoid_np(oof_xgb_logits[:, 2]), sigmoid_np(oof_xgb_logits[:, 3]), timestamps[oof_global_idx], fwd_oof_blocks,
        r24_val, slip_val, rsi_val, xgb_val_probs["drop24h"], xgb_val_probs["upside24h"], ts_val,
    )
    results.append(
        evaluate_model_on_test(
            "Model B2 (XGBoost hist)", y_test, xgb_test_probs,
            r24_test, slip_test, rsi_test, xgb_policy, xgb_lat_ms, xgb_json_bytes,
        )
    )

    for ts_key, (ts_label, _, _, ts_va_l, ts_te_l, ts_lat, ts_bytes) in ts_candidates.items():
        ts_va_p = {h: sigmoid_np(ts_va_l[:, col]) for h, col in BINARY_HEADS}
        ts_te_p = {h: sigmoid_np(ts_te_l[:, col]) for h, col in BINARY_HEADS}
        if ts_key == "cnn_a1":
            ts_pol = select_expected_edge_policy(
                R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
                sigmoid_np(oof_a1_logits[:, 2]), sigmoid_np(oof_a1_logits[:, 3]), timestamps[oof_global_idx], fwd_oof_blocks,
                r24_val, slip_val, rsi_val, ts_va_p["drop24h"], ts_va_p["upside24h"], ts_val,
            )
        elif ts_key == best_ts_key:
            ts_pol = select_expected_edge_policy(
                R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
                sigmoid_np(oof_best_ts_logits[:, 2]), sigmoid_np(oof_best_ts_logits[:, 3]), timestamps[oof_global_idx], fwd_oof_blocks,
                r24_val, slip_val, rsi_val, ts_va_p["drop24h"], ts_va_p["upside24h"], ts_val,
            )
        else:
            ts_pol = select_policy_val_only(r24_val, slip_val, rsi_val, ts_va_p["drop24h"], ts_va_p["upside24h"], ts_val)
        results.append(
            evaluate_model_on_test(ts_label, y_test, ts_te_p, r24_test, slip_test, rsi_test, ts_pol, ts_lat, ts_bytes)
        )

    # ------------------------------------------
    # 7. Stacked Ensembles (3-Model, 4-Model + XGBoost, Best TS + GBDT + XGBoost)
    # ------------------------------------------
    print("[7/7] Stacking & calibrating candidate ensembles...", flush=True)

    def run_stacker_suite(
        ens_name: str,
        oof_cols_fn: Any,
        val_cols_fn: Any,
        test_cols_fn: Any,
        lat_ms: float,
        size_bytes: int,
    ) -> dict[str, Any]:
        cfgs: dict[str, Any] = {}
        oof_p: dict[str, np.ndarray] = {}
        val_p: dict[str, np.ndarray] = {}
        test_p: dict[str, np.ndarray] = {}
        for head_name, col_idx in BINARY_HEADS:
            ox = oof_cols_fn(head_name, col_idx)
            vx = val_cols_fn(head_name, col_idx)
            tx = test_cols_fn(head_name, col_idx)
            cfg = fit_general_stacker_oof_val(
                ox, Y[oof_global_idx, col_idx].astype(int), fwd_oof_blocks,
                vx, y_val[:, col_idx].astype(int), allow_isotonic=(head_name == "drop24h"),
            )
            cfgs[head_name] = cfg
            oof_p[head_name] = eval_binary_stacker(ox, cfg)
            val_p[head_name] = eval_binary_stacker(vx, cfg)
            test_p[head_name] = eval_binary_stacker(tx, cfg)
            print(
                f"  [{ens_name}] {head_name:10s} weights={cfg['weights']} temp={cfg['temp']} iso={'yes' if 'isoX' in cfg else 'no'}",
                flush=True,
            )

        pol = select_expected_edge_policy(
            R_outcomes[oof_global_idx, 1], X_feats[oof_global_idx, 20], X_feats[oof_global_idx, 3],
            oof_p["drop24h"], oof_p["upside24h"], timestamps[oof_global_idx], fwd_oof_blocks,
            r24_val, slip_val, rsi_val, val_p["drop24h"], val_p["upside24h"], ts_val,
        )
        return evaluate_model_on_test(
            ens_name, y_test, test_p, r24_test, slip_test, rsi_test, pol, lat_ms, size_bytes,
            extra={"stackerConfig": cfgs},
        )

    # 8a. Repro 3-Model (A1 + LightGBM + Analog)
    ens_3_repro = run_stacker_suite(
        "Ensemble 3-Model (A1 + LGBM + Analog)",
        lambda h, c: np.column_stack([oof_a1_logits[:, c], oof_lgbm_logits[:, c], logit_np(oof_analog[h])]),
        lambda h, c: np.column_stack([a1_val_logits[:, c], lgbm_val_logits[:, c], logit_np(analog_val[h])]),
        lambda h, c: np.column_stack([a1_test_logits[:, c], lgbm_test_logits[:, c], logit_np(analog_test[h])]),
        a1_lat_ms + lgbm_lat_ms + analog_lat_ms,
        a1_json_bytes + lgbm_json_bytes + analog_json_bytes + 2048,
    )
    results.append(ens_3_repro)

    # 9. 4-Model with XGBoost (A1 + LightGBM + XGBoost + Analog)
    ens_4_xgb = run_stacker_suite(
        "Ensemble 4-Model (A1 + LGBM + XGB + Analog)",
        lambda h, c: np.column_stack([oof_a1_logits[:, c], oof_lgbm_logits[:, c], oof_xgb_logits[:, c], logit_np(oof_analog[h])]),
        lambda h, c: np.column_stack([a1_val_logits[:, c], lgbm_val_logits[:, c], xgb_val_logits[:, c], logit_np(analog_val[h])]),
        lambda h, c: np.column_stack([a1_test_logits[:, c], lgbm_test_logits[:, c], xgb_test_logits[:, c], logit_np(analog_test[h])]),
        a1_lat_ms + lgbm_lat_ms + xgb_lat_ms + analog_lat_ms,
        a1_json_bytes + lgbm_json_bytes + xgb_json_bytes + analog_json_bytes + 2048,
    )
    results.append(ens_4_xgb)

    # 10. Best Time-Series + GBDT Ensemble (Val-Best TS + LightGBM + XGBoost + Analog)
    ens_best_ts = run_stacker_suite(
        f"Ensemble Best TS+GBDT ({best_ts_key} + LGBM + XGB + Analog)",
        lambda h, c: np.column_stack([oof_best_ts_logits[:, c], oof_lgbm_logits[:, c], oof_xgb_logits[:, c], logit_np(oof_analog[h])]),
        lambda h, c: np.column_stack([best_ts_val_logits[:, c], lgbm_val_logits[:, c], xgb_val_logits[:, c], logit_np(analog_val[h])]),
        lambda h, c: np.column_stack([best_ts_test_logits[:, c], lgbm_test_logits[:, c], xgb_test_logits[:, c], logit_np(analog_test[h])]),
        best_ts_lat + lgbm_lat_ms + xgb_lat_ms + analog_lat_ms,
        best_ts_bytes + lgbm_json_bytes + xgb_json_bytes + analog_json_bytes + 2048,
    )
    results.append(ens_best_ts)

    # Reference baselines (Buy & Hold and RSI >= 70)
    bh_summary = simulate_pnl_backtest(
        r24_test, slip_test, rsi_test,
        np.zeros_like(r24_test), np.zeros_like(r24_test),
        {"alpha": 0.35, "threshold": 0.71},
    )

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dataset": {
            "path": str(data_path),
            "poolsCount": int(meta.get("poolsCount", 0)),
            "samplesTotal": int(n_total),
            "trainCount": int(len(train_idx)),
            "valCount": int(len(val_idx)),
            "testCount": int(len(test_idx)),
            "purgeGapHours": 24,
        },
        "bestTimeSeriesOnVal": {"key": best_ts_key, "label": best_ts_label, "valMeanAuc": round(best_ts_val_auc, 4)},
        "baselines": {
            "buyAndHold": bh_summary["buyAndHold"],
            "rsiBaseline": bh_summary["rsiBaseline"],
        },
        "models": results,
    }

    out_path = Path(args.out_json)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("\n=== UNTOUCHED TEST BENCHMARK SUMMARY ===", flush=True)
    header = f"{'Model':46s} | {'d4h':>6s} | {'d12h':>6s} | {'d24h':>6s} | {'u24h':>6s} | {'ECE':>6s} | {'Brier':>6s} | {'PnL%':>8s} | {'Ratio':>7s} | {'KB':>7s} | {'ms':>6s}"
    print(header)
    print("-" * len(header))
    for r in results:
        a = r["auc"]
        p = r["pnl"]
        print(
            f"{r['name'][:46]:46s} | {a['drop4h']:6.4f} | {a['drop12h']:6.4f} | {a['drop24h']:6.4f} | "
            f"{a['upside24h']:6.4f} | {r['drop24hEce']:6.4f} | {r['drop24hBrier']:6.4f} | "
            f"{p['meanReturn24hPct']:+7.4f}% | {p['riskAdjRatio']:+7.4f} | {r['artifactKb']:7.1f} | {r['latencyMs']:6.2f}"
        )
    print(f"\nSaved JSON report -> {out_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
