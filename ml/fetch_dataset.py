#!/usr/bin/env python3
"""
Hindsight ML Dataset Fetcher for Solana Exit Timing Ensemble.

Discovers 100-150 liquid Solana pools via CoinGecko Pro Onchain API (when
COINGECKO_API_KEY is set) or public Raydium v3 + DexScreener + GeckoTerminal,
pulls >=168h hourly OHLCV (up to 720h), daily OHLCV fallback, RugCheck
summaries, DexScreener pair stats, and aligned SOL/BTC hourly klines, and
builds leak-free causal feature tensors + forward targets saved to .npz.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import requests

GECKO_PUBLIC_BASE = "https://api.geckoterminal.com/api/v2"
CG_PRO_ONCHAIN_BASE = "https://pro-api.coingecko.com/api/v3/onchain"
CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3"
CG_PUBLIC_BASE = "https://api.coingecko.com/api/v3"
RAYDIUM_POOLS_URL = "https://api-v3.raydium.io/pools/info/list"
DEXSCREENER_BATCH_URL = "https://api.dexscreener.com/tokens/v1/solana"
DEXSCREENER_BOOSTS_URL = "https://api.dexscreener.com/token-boosts/top/v1"
RUGCHECK_SUMMARY_URL = "https://api.rugcheck.xyz/v1/tokens"

# Blue-chip Solana ecosystem seed mints to guarantee core coverage
SEED_MINTS: list[tuple[str, str]] = [
    ("SOL", "So11111111111111111111111111111111111111112"),
    ("JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"),
    ("JTO", "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL"),
    ("PYTH", "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3"),
    ("WIF", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"),
    ("BONK", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"),
    ("RAY", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R"),
    ("ORCA", "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE"),
    ("RENDER", "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof"),
    ("HNT", "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux"),
    ("POPCAT", "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"),
    ("KMNO", "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS"),
    ("DRIFT", "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7"),
    ("PENGU", "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv"),
    ("MEW", "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5"),
    ("BOME", "ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82"),
    ("W", "85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ"),
    ("TNSR", "TNSRxcUxoT9xBG3de7PiJyTDYu7kskLqcpddxnEJAS6"),
    ("NOS", "nosXBVoaCTtYdLvKY6Csb4AC8JCdQKKAaWYtx2ZMoo7"),
    ("CLOUD", "CLoUDKc4Ane7HeQcPpE3YHnznRxhMimJ4MyaUqyHFzAu"),
    ("MNDE", "MNDEFzGvMt87ueuHvVU9VcTqsAP5b3fTGPsHuuPA5ey"),
    ("JLP", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4"),
    ("FARTCOIN", "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump"),
    ("JITOSOL", "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn"),
    ("MSOL", "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So"),
    ("TRUMP", "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN"),
]

STABLE_MINTS = {
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",  # USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",  # USDT
    "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo",  # PYUSD
    "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA",   # USDS
    "EjmyN6qEC1Tf1JxiG1ae7UTJhUxSwk1TCWNWqxWV4J6o",  # DAI
    "USDH1SM1ojwWUga67PGrgFWUHibbjqMvuMaDkRJTgkX",   # USDH
}

FEATURE_NAMES_36 = [
    "rangePos24h",
    "rangePos7d",
    "rangePos30d",
    "rsi14",
    "rsi6",
    "macdHistNorm",
    "momentum4h",
    "momentum12h",
    "momentum24h",
    "volatilityAtr14Pct",
    "volatilityRatio6v48",
    "volumeSpike6v72",
    "upperWickAvg6h",
    "drawdownFrom7dHigh",
    "solReturn4h",
    "solReturn24h",
    "btcReturn24h",
    "buySellRatio1h",
    "sellAccel5mVs1h",
    "top10HoldersPct",
    "slippage1kPct",
    "liquidityCliff5kVs1k",
    "rugRiskNorm",
    "poolAgeLog",
    "seqMeanRet6h",
    "seqStdRet6h",
    "seqMeanRet24h",
    "seqStdRet24h",
    "seqMaxRange12h",
    "seqMeanRange24h",
    "seqUpperWick12h",
    "seqLowerWick12h",
    "seqVolZMean6h",
    "seqVolZMax12h",
    "seqRelSolMean6h",
    "seqRelSolMean24h",
]

TARGET_NAMES_6 = [
    "y_drop_4h",
    "y_drop_12h",
    "y_drop_24h",
    "y_upside_24h",
    "y_opt_tp_24h",
    "y_opt_sl_24h",
]


def clamp(val: float, lo: float, hi: float) -> float:
    return lo if val < lo else (hi if val > hi else val)


def safe_float(val: Any, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def parse_iso_ts(val: Any) -> float | None:
    if not isinstance(val, str) or not val.strip():
        return None
    try:
        s = val.strip().replace("Z", "+00:00")
        return datetime.fromisoformat(s).timestamp()
    except ValueError:
        return None


class GeckoClient:
    """Rate-limited CoinGecko Pro Onchain / public GeckoTerminal client."""

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key or "").strip()
        self.use_pro = bool(self.api_key)
        self.base = CG_PRO_ONCHAIN_BASE if self.use_pro else GECKO_PUBLIC_BASE
        self.min_interval = 0.15 if self.use_pro else 2.3
        self._last_req = 0.0
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Accept": "application/json",
                "User-Agent": "Hindsight-ML-Pipeline/1.0",
            }
        )
        if self.use_pro:
            self.session.headers["x-cg-pro-api-key"] = self.api_key

    def get(self, path: str, params: dict[str, Any] | None = None, max_retries: int = 4) -> dict[str, Any] | None:
        url = f"{self.base}/{path.lstrip('/')}"
        for attempt in range(max_retries):
            elapsed = time.monotonic() - self._last_req
            if elapsed < self.min_interval:
                time.sleep(self.min_interval - elapsed)
            self._last_req = time.monotonic()
            try:
                resp = self.session.get(url, params=params, timeout=20)
                if resp.status_code == 200:
                    return resp.json()
                if resp.status_code == 429:
                    retry_after = safe_float(resp.headers.get("Retry-After"), 0.0)
                    wait_s = max(retry_after, 12.0 * (attempt + 1))
                    wait_s = min(wait_s, 60.0)
                    if not self.use_pro:
                        self.min_interval = min(self.min_interval + 0.4, 5.0)
                    print(f"[gecko 429] {path} -> sleeping {wait_s:.1f}s (interval={self.min_interval:.2f}s)", flush=True)
                    time.sleep(wait_s)
                    continue
                if resp.status_code >= 500:
                    time.sleep(2.0 * (attempt + 1))
                    continue
                return None
            except requests.RequestException as exc:
                if attempt == max_retries - 1:
                    print(f"[gecko err] {path}: {exc}", flush=True)
                time.sleep(2.0 * (attempt + 1))
        return None


def fetch_binance_klines(symbol: str, target_hours: int = 2500) -> dict[int, float]:
    """Fetch paginated hourly close prices from Binance or Binance.US."""
    max_pages = max(1, math.ceil(target_hours / 1000))
    base_urls = [
        "https://api.binance.com/api/v3/klines",
        "https://api.binance.us/api/v3/klines",
    ]
    for base_url in base_urls:
        out: dict[int, float] = {}
        end_time: int | None = None
        for _ in range(max_pages):
            params: dict[str, Any] = {"symbol": symbol, "interval": "1h", "limit": 1000}
            if end_time is not None:
                params["endTime"] = end_time
            try:
                resp = requests.get(base_url, params=params, timeout=15, headers={"User-Agent": "Hindsight-ML/1.0"})
                if resp.status_code != 200:
                    break
                rows = resp.json()
                if not isinstance(rows, list) or not rows:
                    break
                earliest_ms = int(rows[0][0])
                added = 0
                for row in rows:
                    ts = int(row[0] // 1000)
                    bucket = (ts // 3600) * 3600
                    c = safe_float(row[4], 0.0)
                    if c > 0 and bucket not in out:
                        out[bucket] = c
                        added += 1
                if len(rows) < 1000 or added == 0 or len(out) >= target_hours:
                    break
                end_time = earliest_ms - 1
            except requests.RequestException:
                break
        if len(out) >= 200:
            return out
    return {}


def fetch_gecko_sol_btc_klines(
    gecko: GeckoClient, target_hours: int = 2500
) -> tuple[dict[int, float], dict[int, float]]:
    """Fetch paginated SOL and BTC hourly closes via Binance, Gate.io, or CoinGecko fallback."""
    sol_map = fetch_binance_klines("SOLUSDT", target_hours=target_hours)
    btc_map = fetch_binance_klines("BTCUSDT", target_hours=target_hours)

    min_desired = min(target_hours, 1800)
    if len(sol_map) >= min_desired and len(btc_map) >= min_desired:
        return sol_map, btc_map

    # Gate.io paginated fallback for SOL/BTC if Binance geo-blocked or truncated
    max_pages = max(1, math.ceil(target_hours / 1000))
    for pair, target_map in [("SOL_USDT", sol_map), ("BTC_USDT", btc_map)]:
        if len(target_map) >= min_desired:
            continue
        to_sec: int | None = None
        for _ in range(max_pages):
            params: dict[str, Any] = {"currency_pair": pair, "interval": "1h", "limit": 1000}
            if to_sec is not None:
                params["to"] = to_sec
            try:
                r = requests.get(
                    "https://api.gateio.ws/api/v4/spot/candlesticks",
                    params=params,
                    timeout=15,
                    headers={"User-Agent": "Hindsight-ML/1.0"},
                )
                if r.status_code != 200 or not isinstance(r.json(), list) or not r.json():
                    break
                rows = r.json()
                earliest_sec = min(int(float(row[0])) for row in rows)
                added = 0
                for row in rows:
                    bucket = (int(float(row[0])) // 3600) * 3600
                    c = safe_float(row[2], 0.0)
                    if c > 0 and bucket not in target_map:
                        target_map[bucket] = c
                        added += 1
                if len(rows) < 900 or added == 0 or len(target_map) >= target_hours:
                    break
                to_sec = earliest_sec - 1
            except requests.RequestException:
                break

    if len(sol_map) >= 200 and len(btc_map) >= 200:
        return sol_map, btc_map

    # Final fallback via CoinGecko market_chart
    headers = {"Accept": "application/json", "User-Agent": "Hindsight-ML/1.0"}
    cg_base = CG_PRO_BASE if gecko.use_pro else CG_PUBLIC_BASE
    if gecko.use_pro:
        headers["x-cg-pro-api-key"] = gecko.api_key

    for coin_id, target_map in [("solana", sol_map), ("bitcoin", btc_map)]:
        if len(target_map) >= 200:
            continue
        try:
            r = requests.get(
                f"{cg_base}/coins/{coin_id}/market_chart",
                params={"vs_currency": "usd", "days": "90"},
                headers=headers,
                timeout=20,
            )
            if r.status_code == 200:
                for pt in r.json().get("prices", []):
                    ts = int(pt[0] // 1000)
                    bucket = (ts // 3600) * 3600
                    p = safe_float(pt[1], 0.0)
                    if p > 0:
                        target_map[bucket] = p
        except requests.RequestException:
            pass

    return sol_map, btc_map


def parse_pool_record(item: dict[str, Any]) -> dict[str, Any] | None:
    attrs = item.get("attributes") or {}
    rels = item.get("relationships") or {}
    addr = attrs.get("address")
    if not addr:
        return None
    name = str(attrs.get("name") or "")
    reserve_usd = safe_float(attrs.get("reserve_in_usd"), 0.0)
    vol_24h = safe_float((attrs.get("volume_usd") or {}).get("h24"), 0.0)

    base_id = str(((rels.get("base_token") or {}).get("data") or {}).get("id") or "")
    quote_id = str(((rels.get("quote_token") or {}).get("data") or {}).get("id") or "")
    base_mint = base_id.split("_", 1)[-1] if "_" in base_id else base_id
    quote_mint = quote_id.split("_", 1)[-1] if "_" in quote_id else quote_id

    if not base_mint or base_mint in STABLE_MINTS:
        return None

    return {
        "address": addr,
        "name": name,
        "symbol": name.split("/")[0].strip().upper() if "/" in name else "",
        "base_mint": base_mint,
        "quote_mint": quote_mint,
        "reserve_usd": reserve_usd,
        "vol_24h": vol_24h,
        "created_at_ts": parse_iso_ts(attrs.get("pool_created_at")),
        "price_usd": safe_float(attrs.get("base_token_price_usd"), 0.0) or None,
    }


def discover_pools(gecko: GeckoClient, target_pools: int) -> list[dict[str, Any]]:
    """Discover 100-150 liquid Solana pools cleanly without exhausting public rate limits."""
    candidates: dict[str, dict[str, Any]] = {}

    def add_candidate(rec: dict[str, Any] | None) -> None:
        if not rec:
            return
        if rec["reserve_usd"] < 20_000.0 or rec["vol_24h"] < 5_000.0:
            return
        if rec["base_mint"] in STABLE_MINTS:
            return
        existing = candidates.get(rec["address"])
        if not existing or rec["vol_24h"] > existing["vol_24h"]:
            candidates[rec["address"]] = rec

    if gecko.use_pro:
        for page in range(1, 5):
            resp = gecko.get("networks/solana/trending_pools", {"page": page})
            for item in (resp or {}).get("data") or []:
                add_candidate(parse_pool_record(item))
        for page in range(1, 6):
            resp = gecko.get("networks/solana/pools", {"sort": "h24_volume_usd_desc", "page": page})
            for item in (resp or {}).get("data") or []:
                add_candidate(parse_pool_record(item))
    else:
        # 1) Fast Raydium v3 top volume Solana pools (pages 1..5 => up to 500 pools)
        for page in range(1, 6):
            try:
                r = requests.get(
                    RAYDIUM_POOLS_URL,
                    params={
                        "poolType": "all",
                        "poolSortField": "volume24h",
                        "sortType": "desc",
                        "pageSize": 100,
                        "page": page,
                    },
                    timeout=15,
                    headers={"Accept": "application/json", "User-Agent": "Hindsight-ML/1.0"},
                )
                if r.status_code != 200:
                    continue
                rows = ((r.json().get("data") or {}).get("data")) or []
                for p in rows:
                    addr = p.get("id")
                    ma = p.get("mintA") or {}
                    mb = p.get("mintB") or {}
                    mint_a = ma.get("address")
                    mint_b = mb.get("address")
                    if not addr or not mint_a or not mint_b:
                        continue
                    # Orient base vs quote (prefer non-stable, non-SOL as base)
                    sol_mint = "So11111111111111111111111111111111111111112"
                    if mint_a in STABLE_MINTS or (mint_a == sol_mint and mint_b not in STABLE_MINTS):
                        base, quote = mb, ma
                    else:
                        base, quote = ma, mb
                    b_mint = base.get("address")
                    q_mint = quote.get("address")
                    if not b_mint or b_mint in STABLE_MINTS:
                        continue
                    tvl = safe_float(p.get("tvl"), 0.0)
                    vol24 = safe_float((p.get("day") or {}).get("volume"), 0.0)
                    open_ts = safe_float(p.get("openTime"), 0.0)
                    sym = str(base.get("symbol") or "").strip().upper()
                    if sym == "WSOL":
                        sym = "SOL"
                    qsym = str(quote.get("symbol") or "").strip().upper()
                    add_candidate({
                        "address": addr,
                        "name": f"{sym} / {qsym}",
                        "symbol": sym,
                        "base_mint": b_mint,
                        "quote_mint": q_mint,
                        "reserve_usd": tvl,
                        "vol_24h": vol24,
                        "created_at_ts": open_ts if open_ts > 1_500_000_000 else None,
                        "price_usd": safe_float(p.get("price"), 0.0) if base is ma else None,
                    })
            except requests.RequestException:
                continue

        # 2) DexScreener top boosted tokens + blue-chip SEED_MINTS (1-2 instant requests!)
        seed_mints = [m for _, m in SEED_MINTS]
        try:
            r_boost = requests.get(DEXSCREENER_BOOSTS_URL, timeout=12, headers={"User-Agent": "Hindsight-ML/1.0"})
            if r_boost.status_code == 200 and isinstance(r_boost.json(), list):
                for item in r_boost.json():
                    if item.get("chainId") == "solana" and item.get("tokenAddress"):
                        seed_mints.append(item["tokenAddress"])
        except requests.RequestException:
            pass

        unique_seed_mints = list(dict.fromkeys(seed_mints))
        for i in range(0, min(len(unique_seed_mints), 120), 30):
            chunk = unique_seed_mints[i : i + 30]
            try:
                r_ds = requests.get(
                    f"{DEXSCREENER_BATCH_URL}/{','.join(chunk)}",
                    timeout=15,
                    headers={"Accept": "application/json", "User-Agent": "Hindsight-ML/1.0"},
                )
                if r_ds.status_code != 200 or not isinstance(r_ds.json(), list):
                    continue
                for pair in r_ds.json():
                    if pair.get("chainId") != "solana":
                        continue
                    addr = pair.get("pairAddress")
                    bt = pair.get("baseToken") or {}
                    qt = pair.get("quoteToken") or {}
                    base_mint = bt.get("address")
                    quote_mint = qt.get("address") or ""
                    liq = safe_float((pair.get("liquidity") or {}).get("usd"), 0.0)
                    vol24 = safe_float((pair.get("volume") or {}).get("h24"), 0.0)
                    created_ms = safe_float(pair.get("pairCreatedAt"), 0.0)
                    sym = str(bt.get("symbol") or "").strip().upper()
                    if sym == "WSOL":
                        sym = "SOL"
                    if not addr or not base_mint or base_mint in STABLE_MINTS:
                        continue
                    add_candidate({
                        "address": addr,
                        "name": f"{sym} / {qt.get('symbol', '?')}",
                        "symbol": sym,
                        "base_mint": base_mint,
                        "quote_mint": quote_mint,
                        "reserve_usd": liq,
                        "vol_24h": vol24,
                        "created_at_ts": created_ms / 1000.0 if created_ms > 0 else None,
                        "price_usd": safe_float(pair.get("priceUsd"), 0.0) or None,
                    })
            except requests.RequestException:
                continue

        # 3) GeckoTerminal top volume & trending Solana pools (includes Orca/Meteora/PumpSwap)
        for page in range(1, 3):
            resp = gecko.get("networks/solana/pools", {"sort": "h24_volume_usd_desc", "page": page})
            for item in (resp or {}).get("data") or []:
                add_candidate(parse_pool_record(item))
        resp_trend = gecko.get("networks/solana/trending_pools", {"page": 1})
        for item in (resp_trend or {}).get("data") or []:
            add_candidate(parse_pool_record(item))

    # Deduplicate by base_mint first (keep highest vol_24h pool per token),
    # then fill up to target_pools with top secondary pools if needed.
    by_mint: dict[str, list[dict[str, Any]]] = {}
    for rec in candidates.values():
        by_mint.setdefault(rec["base_mint"], []).append(rec)

    primary: list[dict[str, Any]] = []
    secondary: list[dict[str, Any]] = []
    for recs in by_mint.values():
        recs.sort(key=lambda r: r["vol_24h"], reverse=True)
        primary.append(recs[0])
        if len(recs) > 1:
            secondary.append(recs[1])

    primary.sort(key=lambda r: r["vol_24h"], reverse=True)
    secondary.sort(key=lambda r: r["vol_24h"], reverse=True)

    # Prioritize blue-chip SEED_MINTS first so they are always included
    seed_set = {m for _, m in SEED_MINTS}
    seed_primary = [p for p in primary if p["base_mint"] in seed_set]
    other_primary = [p for p in primary if p["base_mint"] not in seed_set]
    ordered_primary = seed_primary + other_primary

    selected = ordered_primary[:target_pools]
    if len(selected) < target_pools:
        selected.extend(secondary[: target_pools - len(selected)])

    print(
        f"[discover] candidates={len(candidates)} unique_mints={len(primary)} selected={len(selected)}",
        flush=True,
    )
    return selected


def fetch_dexscreener_stats(mints: list[str]) -> dict[str, dict[str, Any]]:
    """Batch fetch DexScreener pair stats (30 mints per request)."""
    out: dict[str, dict[str, Any]] = {}
    session = requests.Session()
    session.headers.update({"Accept": "application/json", "User-Agent": "Hindsight-ML/1.0"})
    for i in range(0, len(mints), 30):
        chunk = mints[i : i + 30]
        url = f"{DEXSCREENER_BATCH_URL}/{','.join(chunk)}"
        try:
            resp = session.get(url, timeout=15)
            if resp.status_code != 200:
                continue
            pairs = resp.json()
            if not isinstance(pairs, list):
                continue
            for pair in pairs:
                if pair.get("chainId") != "solana":
                    continue
                base_addr = (pair.get("baseToken") or {}).get("address")
                if not base_addr:
                    continue
                liq = safe_float((pair.get("liquidity") or {}).get("usd"), 0.0)
                cur = out.get(base_addr)
                if not cur or liq > cur["liquidity_usd"]:
                    txns = pair.get("txns") or {}
                    h1 = txns.get("h1") or {}
                    m5 = txns.get("m5") or {}
                    b1, s1 = safe_float(h1.get("buys"), 0.0), safe_float(h1.get("sells"), 0.0)
                    b5, s5 = safe_float(m5.get("buys"), 0.0), safe_float(m5.get("sells"), 0.0)
                    pair_created_ms = safe_float(pair.get("pairCreatedAt"), 0.0)
                    out[base_addr] = {
                        "liquidity_usd": liq,
                        "price_usd": safe_float(pair.get("priceUsd"), 0.0) or None,
                        "symbol": str((pair.get("baseToken") or {}).get("symbol") or "").strip().upper(),
                        "buy_sell_ratio_1h": b1 / (b1 + s1) if (b1 + s1) > 0 else 0.5,
                        "sell_accel": (s5 / (b5 + s5) if (b5 + s5) > 0 else 0.5)
                        - (s1 / (b1 + s1) if (b1 + s1) > 0 else 0.5),
                        "created_ts": pair_created_ms / 1000.0 if pair_created_ms > 0 else None,
                    }
        except requests.RequestException:
            continue
    return out


def fetch_rugcheck_one(mint: str) -> tuple[str, dict[str, float]]:
    default = {"rug_risk_norm": 0.2, "top10_pct": 0.35}
    try:
        resp = requests.get(
            f"{RUGCHECK_SUMMARY_URL}/{mint}/report/summary",
            timeout=10,
            headers={"Accept": "application/json", "User-Agent": "Hindsight-ML/1.0"},
        )
        if resp.status_code != 200:
            return mint, default
        data = resp.json()
        score_norm = data.get("score_normalised")
        if score_norm is not None:
            rn = clamp(safe_float(score_norm, 20.0) / 100.0, 0.0, 1.0)
        else:
            raw_score = safe_float(data.get("score"), 400.0)
            rn = clamp(raw_score / 5000.0, 0.0, 1.0)

        top_holders = data.get("topHolders") or []
        top10 = default["top10_pct"]
        if isinstance(top_holders, list) and len(top_holders) > 0:
            pct_sum = sum(safe_float(h.get("pct"), 0.0) for h in top_holders[:10])
            if pct_sum > 0:
                top10 = clamp(pct_sum / 100.0, 0.0, 1.0)
        return mint, {"rug_risk_norm": rn, "top10_pct": top10}
    except requests.RequestException:
        return mint, default


def fetch_rugcheck_all(mints: list[str]) -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for mint, stats in ex.map(fetch_rugcheck_one, mints):
            out[mint] = stats
    return out


def fetch_cex_hourly_ohlcv(
    symbol: str,
    ref_price_usd: float | None,
    target_hours: int = 2000,
    min_hours: int = 168,
) -> list[list[float]] | None:
    """
    Fetch paginated real hourly OHLCV (up to target_hours) from Binance -> Gate.io -> OKX
    for major listed Solana tokens, strictly verified against DexScreener spot price
    (within 15%) to rule out ticker collisions! Keeps the longest verified history.
    """
    if not symbol or not ref_price_usd or ref_price_usd <= 0:
        return None
    sym = symbol.upper().replace("$", "")
    if sym in ("WSOL", "SOL"):
        sym = "SOL"
    if not sym.isalnum() or len(sym) > 12:
        return None

    def dedup_and_verify(rows: list[list[float]]) -> list[list[float]] | None:
        by_ts: dict[int, list[float]] = {}
        for r in rows:
            by_ts[int(r[0])] = r
        cleaned = [by_ts[k] for k in sorted(by_ts.keys())]
        if len(cleaned) < min_hours:
            return None
        last_close = cleaned[-1][4]
        ratio = last_close / ref_price_usd
        if not (0.85 <= ratio <= 1.15):
            return None
        return cleaned

    best_rows: list[list[float]] | None = None
    early_stop_len = int(target_hours * 0.95)

    # 1) Binance (paginated via endTime)
    max_pages_bin = max(1, math.ceil(target_hours / 1000))
    for base_url in ("https://api.binance.com", "https://api.binance.us"):
        all_rows: list[list[float]] = []
        end_time: int | None = None
        seen_ts: set[int] = set()
        for _ in range(max_pages_bin):
            params: dict[str, Any] = {"symbol": f"{sym}USDT", "interval": "1h", "limit": 1000}
            if end_time is not None:
                params["endTime"] = end_time
            try:
                r = requests.get(
                    f"{base_url}/api/v3/klines",
                    params=params,
                    timeout=10,
                    headers={"User-Agent": "Hindsight-ML/1.0"},
                )
                if r.status_code != 200 or not isinstance(r.json(), list) or not r.json():
                    break
                batch = r.json()
                earliest_ms = int(batch[0][0])
                added = 0
                for row in batch:
                    ts_s = int(row[0] // 1000)
                    if ts_s not in seen_ts:
                        seen_ts.add(ts_s)
                        all_rows.append([
                            ts_s,
                            safe_float(row[1]),
                            safe_float(row[2]),
                            safe_float(row[3]),
                            safe_float(row[4]),
                            safe_float(row[7]),  # USD quote volume
                        ])
                        added += 1
                if len(batch) < 1000 or added == 0 or len(seen_ts) >= target_hours:
                    break
                end_time = earliest_ms - 1
            except requests.RequestException:
                break
        verified = dedup_and_verify(all_rows)
        if verified is not None:
            if best_rows is None or len(verified) > len(best_rows):
                best_rows = verified
            if len(best_rows) >= early_stop_len:
                return best_rows

    # 2) Gate.io (paginated via to)
    gate_rows: list[list[float]] = []
    gate_seen: set[int] = set()
    to_sec: int | None = None
    for _ in range(max(1, math.ceil(target_hours / 1000))):
        params = {"currency_pair": f"{sym}_USDT", "interval": "1h", "limit": 1000}
        if to_sec is not None:
            params["to"] = to_sec
        try:
            r = requests.get(
                "https://api.gateio.ws/api/v4/spot/candlesticks",
                params=params,
                timeout=10,
                headers={"User-Agent": "Hindsight-ML/1.0"},
            )
            if r.status_code != 200 or not isinstance(r.json(), list) or not r.json():
                break
            batch = r.json()
            earliest_sec = min(int(float(row[0])) for row in batch)
            added = 0
            for row in batch:
                ts_s = int(float(row[0]))
                if ts_s not in gate_seen:
                    gate_seen.add(ts_s)
                    gate_rows.append([
                        ts_s,
                        safe_float(row[5]),  # open
                        safe_float(row[3]),  # high
                        safe_float(row[4]),  # low
                        safe_float(row[2]),  # close
                        safe_float(row[1]),  # quote volume USD
                    ])
                    added += 1
            if len(batch) < 900 or added == 0 or len(gate_seen) >= target_hours:
                break
            to_sec = earliest_sec - 1
        except requests.RequestException:
            break
    verified_gate = dedup_and_verify(gate_rows)
    if verified_gate is not None:
        if best_rows is None or len(verified_gate) > len(best_rows):
            best_rows = verified_gate
        if len(best_rows) >= early_stop_len:
            return best_rows

    # 3) OKX (paginated via after, 300 candles/page)
    okx_rows: list[list[float]] = []
    okx_seen: set[int] = set()
    after_param = ""
    max_pages_okx = max(1, math.ceil(target_hours / 300))
    try:
        for _ in range(max_pages_okx):
            url = f"https://www.okx.com/api/v5/market/candles?instId={sym}-USDT&bar=1H&limit=300{after_param}"
            r = requests.get(url, timeout=10, headers={"User-Agent": "Hindsight-ML/1.0"})
            if r.status_code != 200:
                break
            data = (r.json() or {}).get("data") or []
            if not data:
                break
            added = 0
            for row in data:
                ts_s = int(row[0]) // 1000
                if ts_s not in okx_seen:
                    okx_seen.add(ts_s)
                    okx_rows.append([
                        ts_s,
                        safe_float(row[1]),
                        safe_float(row[2]),
                        safe_float(row[3]),
                        safe_float(row[4]),
                        safe_float(row[7]),  # quote vol USD
                    ])
                    added += 1
            if len(data) < 250 or added == 0 or len(okx_seen) >= target_hours:
                break
            after_param = f"&after={data[-1][0]}"
    except requests.RequestException:
        pass
    verified_okx = dedup_and_verify(okx_rows)
    if verified_okx is not None and (best_rows is None or len(verified_okx) > len(best_rows)):
        best_rows = verified_okx

    return best_rows


def fetch_gecko_hourly_ohlcv(
    gecko: GeckoClient,
    addr: str,
    target_hours: int = 2000,
    min_hours: int = 168,
) -> list[list[float]]:
    """Fetch paginated GeckoTerminal hourly OHLCV using before_timestamp."""
    max_pages = max(1, math.ceil(target_hours / 1000))
    by_ts: dict[int, list[float]] = {}
    before_ts: int | None = None

    for page in range(max_pages):
        params: dict[str, Any] = {"aggregate": 1, "limit": 1000, "currency": "usd"}
        if before_ts is not None:
            params["before_timestamp"] = before_ts
        h_resp = gecko.get(f"networks/solana/pools/{addr}/ohlcv/hour", params)
        h_raw = ((h_resp or {}).get("data") or {}).get("attributes", {}).get("ohlcv_list") or []
        if not h_raw:
            break
        added = 0
        min_page_ts: int | None = None
        for row in h_raw:
            if not isinstance(row, list) or len(row) < 6:
                continue
            t_val = int(row[0])
            if min_page_ts is None or t_val < min_page_ts:
                min_page_ts = t_val
            if t_val not in by_ts:
                by_ts[t_val] = row
                added += 1
        if page == 0 and len(by_ts) < min_hours:
            return []
        if min_page_ts is None or added < 50 or len(by_ts) >= target_hours:
            break
        before_ts = min_page_ts

    return [by_ts[k] for k in sorted(by_ts.keys())]


def normalize_ohlcv(raw_list: list[list[Any]]) -> np.ndarray:
    """Parse [[ts, o, h, l, c, v], ...], deduplicate & sort ascending."""
    by_ts: dict[int, tuple[float, float, float, float, float]] = {}
    for row in raw_list:
        if not isinstance(row, list) or len(row) < 6:
            continue
        ts = int(row[0])
        o = safe_float(row[1], 0.0)
        h = safe_float(row[2], 0.0)
        l = safe_float(row[3], 0.0)
        c = safe_float(row[4], 0.0)
        v = max(0.0, safe_float(row[5], 0.0))
        if c <= 0 or o <= 0 or h <= 0 or l <= 0:
            continue
        hi = max(h, o, c)
        lo = min(l, o, c)
        by_ts[ts] = (o, hi, lo, c, v)
    if not by_ts:
        return np.zeros((0, 6), dtype=np.float64)
    sorted_ts = sorted(by_ts.keys())
    arr = np.empty((len(sorted_ts), 6), dtype=np.float64)
    for i, ts in enumerate(sorted_ts):
        o, h, l, c, v = by_ts[ts]
        arr[i] = (float(ts), o, h, l, c, v)
    return arr


def compute_wilder_rsi(closes: np.ndarray, period: int) -> np.ndarray:
    n = len(closes)
    out = np.full(n, 0.5, dtype=np.float64)
    if n <= period:
        return out
    deltas = np.diff(closes)
    gains = np.maximum(deltas, 0.0)
    losses = np.maximum(-deltas, 0.0)
    avg_g = float(np.mean(gains[:period]))
    avg_l = float(np.mean(losses[:period]))

    def to_rsi(g: float, l: float) -> float:
        if l <= 1e-18:
            return 1.0 if g > 1e-18 else 0.5
        rs = g / l
        return clamp(1.0 - 1.0 / (1.0 + rs), 0.0, 1.0)

    out[period] = to_rsi(avg_g, avg_l)
    for i in range(period, len(deltas)):
        avg_g = (avg_g * (period - 1) + gains[i]) / period
        avg_l = (avg_l * (period - 1) + losses[i]) / period
        out[i + 1] = to_rsi(avg_g, avg_l)
    return out


def compute_ema(vals: np.ndarray, period: int) -> np.ndarray:
    out = np.empty_like(vals, dtype=np.float64)
    alpha = 2.0 / (period + 1.0)
    out[0] = vals[0]
    for i in range(1, len(vals)):
        out[i] = alpha * vals[i] + (1.0 - alpha) * out[i - 1]
    return out


def lookup_price_with_ffill(price_map: dict[int, float], bucket_ts: int, max_lag_hours: int = 6) -> float | None:
    for lag in range(max_lag_hours + 1):
        p = price_map.get(bucket_ts - lag * 3600)
        if p is not None and p > 0:
            return p
    return None


def build_pool_samples(
    pool: dict[str, Any],
    hourly: np.ndarray,
    daily: np.ndarray,
    sol_map: dict[int, float],
    btc_map: dict[int, float],
    rug_stats: dict[str, float],
    dex_stats: dict[str, Any] | None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray] | None:
    """Construct causal (48,6) seq, (36,) lgbm features, (6,) targets, (4,) outcomes, and timestamps."""
    n = len(hourly)
    if n < 168:
        return None

    ts = hourly[:, 0].astype(np.int64)
    opens = hourly[:, 1]
    highs = hourly[:, 2]
    lows = hourly[:, 3]
    closes = hourly[:, 4]
    vols = hourly[:, 5]

    rsi14 = compute_wilder_rsi(closes, 14)
    rsi6 = compute_wilder_rsi(closes, 6)
    ema12 = compute_ema(closes, 12)
    ema26 = compute_ema(closes, 26)
    macd_line = ema12 - ema26
    macd_sig = compute_ema(macd_line, 9)
    macd_hist = macd_line - macd_sig

    log_ret_1h = np.zeros(n, dtype=np.float64)
    tr_pct = np.zeros(n, dtype=np.float64)
    sol_ret_1h = np.zeros(n, dtype=np.float64)
    sol_prices = np.full(n, np.nan, dtype=np.float64)
    btc_prices = np.full(n, np.nan, dtype=np.float64)

    for i in range(n):
        b = (int(ts[i]) // 3600) * 3600
        sp = lookup_price_with_ffill(sol_map, b)
        bp = lookup_price_with_ffill(btc_map, b)
        if sp is not None:
            sol_prices[i] = sp
        if bp is not None:
            btc_prices[i] = bp

        if i > 0:
            log_ret_1h[i] = clamp(math.log(max(closes[i], 1e-12) / max(closes[i - 1], 1e-12)), -0.5, 0.5)
            tr = max(
                highs[i] - lows[i],
                abs(highs[i] - closes[i - 1]),
                abs(lows[i] - closes[i - 1]),
            )
            tr_pct[i] = tr / max(closes[i], 1e-12)
            b_prev = (int(ts[i - 1]) // 3600) * 3600
            sp_prev = lookup_price_with_ffill(sol_map, b_prev)
            if sp is not None and sp_prev is not None and sp_prev > 0:
                sol_ret_1h[i] = clamp(math.log(sp / sp_prev), -0.5, 0.5)

    reserve_usd = max(pool["reserve_usd"], (dex_stats or {}).get("liquidity_usd", 0.0), 20_000.0)
    slip1k = clamp(1000.0 / (2.0 * reserve_usd), 0.0005, 0.25)
    slip5k = clamp(5000.0 / (2.0 * reserve_usd), 0.0005, 0.50)
    liq_cliff = clamp(math.log(max(1.0, slip5k / max(slip1k, 0.0005))), 0.0, 3.0)
    if liq_cliff < 0.05:
        liq_cliff = math.log(2.0)

    top10_pct = rug_stats.get("top10_pct", 0.35)
    rug_norm = rug_stats.get("rug_risk_norm", 0.2)
    created_ts = pool.get("created_at_ts") or (dex_stats or {}).get("created_ts")

    d_ts = daily[:, 0].astype(np.int64) if len(daily) > 0 else np.zeros(0, dtype=np.int64)
    d_hi = daily[:, 2] if len(daily) > 0 else np.zeros(0, dtype=np.float64)
    d_lo = daily[:, 3] if len(daily) > 0 else np.zeros(0, dtype=np.float64)

    seq_list: list[np.ndarray] = []
    feat_list: list[np.ndarray] = []
    tgt_list: list[np.ndarray] = []
    out_list: list[np.ndarray] = []
    ts_list: list[int] = []

    for t in range(48, n - 24):
        c_t = closes[t]
        if c_t <= 0:
            continue
        # Skip multi-hour data gaps that would distort the 48h window or 24h forward label
        if (int(ts[t]) - int(ts[t - 47])) > 56 * 3600 or (int(ts[t + 24]) - int(ts[t])) > 28 * 3600:
            continue

        w_start = t - 47
        w_end = t + 1
        w_o = opens[w_start:w_end]
        w_h = highs[w_start:w_end]
        w_l = lows[w_start:w_end]
        w_c = closes[w_start:w_end]
        w_v = np.maximum(vols[w_start:w_end], 0.0)

        log_vols = np.log1p(w_v)
        mean_lv = float(np.mean(log_vols))
        std_lv = max(float(np.std(log_vols)), 0.1)

        seq = np.empty((48, 6), dtype=np.float32)
        ch0 = log_ret_1h[w_start:w_end]
        ch1 = np.clip((w_h - w_l) / np.maximum(w_c, 1e-12), 0.0, 1.0)
        denom = np.maximum(w_h - w_l, w_c * 1e-6)
        ch2 = np.clip((w_h - np.maximum(w_o, w_c)) / denom, 0.0, 1.0)
        ch3 = np.clip((np.minimum(w_o, w_c) - w_l) / denom, 0.0, 1.0)
        ch4 = np.clip((log_vols - mean_lv) / std_lv, -4.0, 4.0)
        ch5 = np.clip(ch0 - sol_ret_1h[w_start:w_end], -0.5, 0.5)

        seq[:, 0] = ch0
        seq[:, 1] = ch1
        seq[:, 2] = ch2
        seq[:, 3] = ch3
        seq[:, 4] = ch4
        seq[:, 5] = ch5

        hi24 = float(np.max(highs[max(0, t - 23) : t + 1]))
        lo24 = float(np.min(lows[max(0, t - 23) : t + 1]))
        rp24 = clamp((c_t - lo24) / max(hi24 - lo24, c_t * 1e-6), 0.0, 1.0) if hi24 > lo24 else 0.5

        hi7d = float(np.max(highs[max(0, t - 167) : t + 1]))
        lo7d = float(np.min(lows[max(0, t - 167) : t + 1]))
        rp7d = clamp((c_t - lo7d) / max(hi7d - lo7d, c_t * 1e-6), 0.0, 1.0) if hi7d > lo7d else 0.5

        cut_30d = int(ts[t]) - 30 * 86400
        h_mask_start = max(0, t - 719)
        hi30d = float(np.max(highs[h_mask_start : t + 1]))
        lo30d = float(np.min(lows[h_mask_start : t + 1]))
        if len(d_ts) > 0:
            d_mask = (d_ts >= cut_30d) & (d_ts + 86400 <= ts[t])
            if np.any(d_mask):
                hi30d = max(hi30d, float(np.max(d_hi[d_mask])))
                lo30d = min(lo30d, float(np.min(d_lo[d_mask])))
        rp30d = clamp((c_t - lo30d) / max(hi30d - lo30d, c_t * 1e-6), 0.0, 1.0) if hi30d > lo30d else 0.5

        f_rsi14 = float(rsi14[t])
        f_rsi6 = float(rsi6[t])
        f_macd = clamp(float(macd_hist[t]) / max(c_t, 1e-12), -0.2, 0.2)

        mom4 = clamp(c_t / max(closes[t - 4], 1e-12) - 1.0, -0.8, 2.0)
        mom12 = clamp(c_t / max(closes[t - 12], 1e-12) - 1.0, -0.8, 3.0)
        mom24 = clamp(c_t / max(closes[t - 24], 1e-12) - 1.0, -0.8, 5.0)

        atr14 = clamp(float(np.mean(tr_pct[t - 13 : t + 1])), 0.0, 0.5)
        std6 = float(np.std(log_ret_1h[t - 5 : t + 1]))
        std48 = float(np.std(log_ret_1h[t - 47 : t + 1]))
        vol_ratio = clamp(std6 / max(std48, 1e-4), 0.0, 5.0)

        v6 = float(np.mean(np.maximum(vols[t - 5 : t + 1], 0.0)))
        v72 = float(np.mean(np.maximum(vols[max(0, t - 71) : t + 1], 0.0)))
        vol_spike = math.log1p(clamp(v6 / max(v72, 1e-6), 0.0, 10.0))

        upper_wick_6h = float(np.mean(ch2[42:48]))
        dd_7d = clamp(c_t / max(hi7d, 1e-12) - 1.0, -0.95, 0.0)

        b_now = (int(ts[t]) // 3600) * 3600
        sp_now = sol_prices[t]
        sp_4 = lookup_price_with_ffill(sol_map, b_now - 4 * 3600)
        sp_24 = lookup_price_with_ffill(sol_map, b_now - 24 * 3600)
        sol_ret_4h = clamp(sp_now / sp_4 - 1.0, -0.5, 0.5) if (not math.isnan(sp_now) and sp_4 and sp_4 > 0) else 0.0
        sol_ret_24h = clamp(sp_now / sp_24 - 1.0, -0.5, 0.5) if (not math.isnan(sp_now) and sp_24 and sp_24 > 0) else 0.0

        bp_now = btc_prices[t]
        bp_24 = lookup_price_with_ffill(btc_map, b_now - 24 * 3600)
        btc_ret_24h = clamp(bp_now / bp_24 - 1.0, -0.5, 0.5) if (not math.isnan(bp_now) and bp_24 and bp_24 > 0) else 0.0

        buy_sell_1h = 0.5
        sell_accel = 0.0
        if created_ts is not None and created_ts <= ts[t]:
            age_h = max(0.0, (float(ts[t]) - created_ts) / 3600.0)
            pool_age_log = clamp(math.log1p(age_h) / 10.0, 0.0, 1.5)
        else:
            pool_age_log = 0.5

        tab24 = [
            rp24, rp7d, rp30d, f_rsi14, f_rsi6, f_macd,
            mom4, mom12, mom24, atr14, vol_ratio, vol_spike,
            upper_wick_6h, dd_7d, sol_ret_4h, sol_ret_24h, btc_ret_24h,
            buy_sell_1h, sell_accel, top10_pct, slip1k, liq_cliff,
            rug_norm, pool_age_log,
        ]

        seq_sum12 = [
            float(np.mean(ch0[42:48])),
            float(np.std(ch0[42:48])),
            float(np.mean(ch0[24:48])),
            float(np.std(ch0[24:48])),
            float(np.max(ch1[36:48])),
            float(np.mean(ch1[24:48])),
            float(np.mean(ch2[36:48])),
            float(np.mean(ch3[36:48])),
            float(np.mean(ch4[42:48])),
            float(np.max(ch4[36:48])),
            float(np.mean(ch5[42:48])),
            float(np.mean(ch5[24:48])),
        ]

        feats36 = np.array(tab24 + seq_sum12, dtype=np.float32)
        if not np.all(np.isfinite(feats36)) or not np.all(np.isfinite(seq)):
            continue

        min_low_4 = float(np.min(lows[t + 1 : t + 5]))
        min_low_12 = float(np.min(lows[t + 1 : t + 13]))
        min_low_24 = float(np.min(lows[t + 1 : t + 25]))
        max_high_24 = float(np.max(highs[t + 1 : t + 25]))

        y_drop_4h = 1.0 if (min_low_4 / c_t - 1.0) <= -0.03 else 0.0
        y_drop_12h = 1.0 if (min_low_12 / c_t - 1.0) <= -0.04 else 0.0
        y_drop_24h = 1.0 if (min_low_24 / c_t - 1.0) <= -0.05 else 0.0
        y_upside_24h = 1.0 if (max_high_24 / c_t - 1.0) >= 0.05 else 0.0

        y_opt_tp_24h = clamp(max_high_24 / c_t - 1.0, 0.02, 0.35)
        y_opt_sl_24h = clamp(1.0 - min_low_24 / c_t, 0.02, 0.35)

        r4_dec = clamp(closes[t + 4] / c_t - 1.0, -0.95, 5.0)
        r24_dec = clamp(closes[t + 24] / c_t - 1.0, -0.95, 10.0)
        mg24_dec = clamp(max_high_24 / c_t - 1.0, -0.95, 10.0)
        md24_dec = clamp(min_low_24 / c_t - 1.0, -0.95, 5.0)

        seq_list.append(seq)
        feat_list.append(feats36)
        tgt_list.append(
            np.array(
                [y_drop_4h, y_drop_12h, y_drop_24h, y_upside_24h, y_opt_tp_24h, y_opt_sl_24h],
                dtype=np.float32,
            )
        )
        out_list.append(np.array([r4_dec, r24_dec, mg24_dec, md24_dec], dtype=np.float32))
        ts_list.append(int(ts[t]))

    if not seq_list:
        return None

    return (
        np.stack(seq_list, axis=0),
        np.stack(feat_list, axis=0),
        np.stack(tgt_list, axis=0),
        np.stack(out_list, axis=0),
        np.array(ts_list, dtype=np.int64),
    )


def main() -> int:
    default_out = os.path.join(
        os.environ.get("TEMP") or os.environ.get("TMPDIR") or "/tmp",
        "hindsight-ml-data",
        "solana_dataset.npz",
    )
    parser = argparse.ArgumentParser(description="Fetch real Solana OHLCV dataset for Hindsight ML")
    parser.add_argument("--out", default=default_out, help="Output .npz path")
    parser.add_argument("--target-pools", type=int, default=150, help="Candidate pools to inspect (aiming for 100-150)")
    parser.add_argument("--max-kept-pools", type=int, default=110, help="Stop once this many valid >=min-hours pools are kept")
    parser.add_argument("--min-hours", type=int, default=1200, help="Minimum hourly candles per pool (50d+ multi-regime span)")
    parser.add_argument("--max-glitch-jumps", type=int, default=2, help="Max single-hour |log_ret| > 0.45 DEX feed glitches allowed per pool")
    parser.add_argument("--target-hours", type=int, default=2000, help="Target hourly candles per pool via pagination")
    parser.add_argument("--always-daily", action="store_true", help="Always fetch daily OHLCV even when hourly>=680h")
    parser.add_argument("--refresh", action="store_true", help="Ignore local JSON cache")
    args = parser.parse_args()

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cache_dir = out_path.parent / "cache_v2"
    cache_dir.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("COINGECKO_API_KEY", "").strip()
    gecko = GeckoClient(api_key=api_key)
    print(
        f"[init] mode={'CoinGecko Pro Onchain' if gecko.use_pro else 'Public Raydium+DexScreener+CEX+GeckoTerminal'} out={out_path} target_hours={args.target_hours}",
        flush=True,
    )

    macro_hours = max(args.target_hours + 240, 2500)
    print(f"[macro] fetching aligned SOL & BTC hourly klines (target={macro_hours}h)...", flush=True)
    sol_map, btc_map = fetch_gecko_sol_btc_klines(gecko, target_hours=macro_hours)
    print(f"[macro] sol_hours={len(sol_map)} btc_hours={len(btc_map)}", flush=True)
    if len(sol_map) < 168:
        print("ERROR: Insufficient SOL hourly klines for alignment.", file=sys.stderr)
        return 1

    disc_cache = cache_dir / "discovered_pools_v3.json"
    pools: list[dict[str, Any]] | None = None
    if disc_cache.exists() and not args.refresh:
        try:
            cached_pools = json.loads(disc_cache.read_text(encoding="utf-8"))
            if isinstance(cached_pools, list) and len(cached_pools) >= 80:
                pools = cached_pools
                print(f"[discover] loaded {len(pools)} cached pools", flush=True)
        except (OSError, json.JSONDecodeError):
            pools = None

    if pools is None:
        pools = discover_pools(gecko, target_pools=args.target_pools)
        if len(pools) >= 60:
            try:
                disc_cache.write_text(json.dumps(pools), encoding="utf-8")
            except OSError:
                pass

    if len(pools) < 60:
        print(f"ERROR: Discovered only {len(pools)} pools (<60).", file=sys.stderr)
        return 1

    unique_mints = sorted({p["base_mint"] for p in pools})
    print(f"[enrich] fetching DexScreener + RugCheck for {len(unique_mints)} mints...", flush=True)
    dex_stats_map = fetch_dexscreener_stats(unique_mints)
    rug_stats_map = fetch_rugcheck_all(unique_mints)
    print(f"[enrich] dex_hits={len(dex_stats_map)} rug_hits={len(rug_stats_map)}", flush=True)

    # Pre-fetch CEX hourly OHLCV in parallel (only when public mode & price verified against DexScreener!)
    cex_hits: dict[str, list[list[float]]] = {}
    if not gecko.use_pro:
        def try_cex(p: dict[str, Any]) -> tuple[str, list[list[float]] | None]:
            ds = dex_stats_map.get(p["base_mint"]) or {}
            sym = ds.get("symbol") or p.get("symbol") or ""
            ref_p = ds.get("price_usd") or p.get("price_usd")
            rows = fetch_cex_hourly_ohlcv(
                sym,
                ref_p,
                target_hours=args.target_hours,
                min_hours=args.min_hours,
            )
            return p["address"], rows

        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
            for addr, rows in ex.map(try_cex, pools):
                if rows is not None and len(rows) >= args.min_hours:
                    cex_hits[addr] = rows
        print(f"[ohlcv-cex] verified price-matched CEX klines for {len(cex_hits)}/{len(pools)} tokens", flush=True)

    all_seqs: list[np.ndarray] = []
    all_feats: list[np.ndarray] = []
    all_tgts: list[np.ndarray] = []
    all_outs: list[np.ndarray] = []
    all_ts: list[np.ndarray] = []
    all_pool_idx: list[np.ndarray] = []
    kept_pools: list[str] = []

    for idx, pool in enumerate(pools):
        if len(kept_pools) >= args.max_kept_pools:
            break
        addr = pool["address"]
        pool_cache = cache_dir / f"{addr}.json"
        cached: dict[str, Any] | None = None
        if pool_cache.exists() and not args.refresh:
            try:
                cand_cache = json.loads(pool_cache.read_text(encoding="utf-8"))
                if (
                    cand_cache.get("target_hours", 0) >= args.target_hours
                    or len(cand_cache.get("hourly") or []) >= int(args.target_hours * 0.9)
                ):
                    cached = cand_cache
            except (OSError, json.JSONDecodeError):
                cached = None

        if cached is None:
            if addr in cex_hits:
                cached = {"hourly": cex_hits[addr], "daily": [], "target_hours": args.target_hours}
            else:
                h_raw = fetch_gecko_hourly_ohlcv(
                    gecko,
                    addr,
                    target_hours=args.target_hours,
                    min_hours=args.min_hours,
                )
                if len(h_raw) < args.min_hours:
                    continue
                d_raw: list[Any] = []
                if gecko.use_pro or args.always_daily or len(h_raw) < 680:
                    d_resp = gecko.get(
                        f"networks/solana/pools/{addr}/ohlcv/day",
                        {"aggregate": 1, "limit": 90, "currency": "usd"},
                    )
                    d_raw = ((d_resp or {}).get("data") or {}).get("attributes", {}).get("ohlcv_list") or []
                cached = {"hourly": h_raw, "daily": d_raw, "target_hours": args.target_hours}
            try:
                pool_cache.write_text(json.dumps(cached), encoding="utf-8")
            except OSError:
                pass

        hourly = normalize_ohlcv(cached.get("hourly") or [])
        daily = normalize_ohlcv(cached.get("daily") or [])
        if len(hourly) < args.min_hours:
            continue
        raw_closes = np.array([c[4] for c in hourly], dtype=np.float64)
        if len(raw_closes) >= 2:
            lr_1h = np.abs(np.log(np.maximum(raw_closes[1:], 1e-12) / np.maximum(raw_closes[:-1], 1e-12)))
            if int(np.sum(lr_1h > 0.45)) > args.max_glitch_jumps:
                continue

        built = build_pool_samples(
            pool=pool,
            hourly=hourly,
            daily=daily,
            sol_map=sol_map,
            btc_map=btc_map,
            rug_stats=rug_stats_map.get(pool["base_mint"], {}),
            dex_stats=dex_stats_map.get(pool["base_mint"]),
        )
        if built is None:
            continue

        s_arr, f_arr, t_arr, o_arr, ts_arr = built
        p_idx = len(kept_pools)
        kept_pools.append(f"{pool['name']} ({addr[:8]})")
        all_seqs.append(s_arr)
        all_feats.append(f_arr)
        all_tgts.append(t_arr)
        all_outs.append(o_arr)
        all_ts.append(ts_arr)
        all_pool_idx.append(np.full(len(ts_arr), p_idx, dtype=np.int32))

        if (len(kept_pools) % 10 == 0) or idx == len(pools) - 1 or len(kept_pools) >= args.max_kept_pools:
            total_samples = sum(len(x) for x in all_ts)
            print(
                f"[ohlcv] kept_pools={len(kept_pools)}/{args.max_kept_pools} (inspected {idx + 1}/{len(pools)}) | samples={total_samples}",
                flush=True,
            )

    if len(kept_pools) < 60:
        print(f"ERROR: Only {len(kept_pools)} pools met >={args.min_hours}h criterion (<60).", file=sys.stderr)
        return 1

    X_seq = np.concatenate(all_seqs, axis=0)
    X_feats = np.concatenate(all_feats, axis=0)
    Y = np.concatenate(all_tgts, axis=0)
    R_outcomes = np.concatenate(all_outs, axis=0)
    timestamps = np.concatenate(all_ts, axis=0)
    pool_ids = np.concatenate(all_pool_idx, axis=0)

    order = np.argsort(timestamps, kind="mergesort")
    X_seq = X_seq[order]
    X_feats = X_feats[order]
    Y = Y[order]
    R_outcomes = R_outcomes[order]
    timestamps = timestamps[order]
    pool_ids = pool_ids[order]

    meta = {
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "poolsCount": len(kept_pools),
        "samplesCount": int(len(timestamps)),
        "minTs": int(timestamps[0]),
        "maxTs": int(timestamps[-1]),
        "featureNames": FEATURE_NAMES_36,
        "targetNames": TARGET_NAMES_6,
        "pools": kept_pools,
    }

    np.savez_compressed(
        out_path,
        X_seq=X_seq,
        X_feats=X_feats,
        Y=Y,
        R_outcomes=R_outcomes,
        timestamps=timestamps,
        pool_ids=pool_ids,
        meta_json=json.dumps(meta),
    )
    print(
        f"[done] saved {out_path} | pools={len(kept_pools)} samples={len(timestamps)} "
        f"pos_drop24h={float(np.mean(Y[:, 2])):.3f} pos_upside24h={float(np.mean(Y[:, 3])):.3f}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
