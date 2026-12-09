import {
  RISK_THRESHOLDS,
  SAMPLE_MINTS,
  isValidSolanaAddress,
  type AlertMetric,
  type AlertRule,
  type AlertsListResponse,
  type CreateAlertRequest,
  type TokenAuditResponse,
} from '@tapcheck/shared';
import { AppError, resolveCoingeckoMode, type Env } from '../types';
import {
  fetchJsonWithBackoff,
  getCoinGeckoTokenMarketSnapshot,
  getRequestConfig,
  getTokenAudit,
  toFiniteNumber,
  type CoingeckoServiceOptions,
} from './coingecko';
import { getWalletEntitlementTier } from './seeker';

export const EXPO_PUSH_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const ACTIVE_WALLETS_KV_KEY = 'alerts:active_wallets';

const memAlertsByWallet = new Map<string, AlertRule[]>();
const memAlertIndex = new Map<string, string>();
const memPushTokensByWallet = new Map<string, string>();
const memActiveWallets = new Set<string>();

export interface AlertEvaluationOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  expoPushUrl?: string;
}

export interface AlertEvaluationSummary {
  evaluatedRules: number;
  triggeredCount: number;
  sentPushCount: number;
  skippedCooldownCount: number;
  errors: string[];
}

export function clearAlertsMemoryStore(): void {
  memAlertsByWallet.clear();
  memAlertIndex.clear();
  memPushTokensByWallet.clear();
  memActiveWallets.clear();
}

function pushTokenKey(walletAddress: string): string {
  return `push_token:${walletAddress}`;
}

async function readWalletAlerts(walletAddress: string, kv?: KVNamespace): Promise<AlertRule[]> {
  const key = `alerts:${walletAddress}`;
  if (kv) {
    const kvVal = await kv.get<AlertRule[]>(key, 'json').catch(() => null);
    if (Array.isArray(kvVal)) {
      memAlertsByWallet.set(key, kvVal);
      for (const rule of kvVal) {
        memAlertIndex.set(rule.id, walletAddress);
      }
      return kvVal;
    }
    return [];
  }

  const mem = memAlertsByWallet.get(key);
  return mem ? [...mem] : [];
}

async function writeWalletAlerts(
  walletAddress: string,
  rules: AlertRule[],
  kv?: KVNamespace,
): Promise<void> {
  const key = `alerts:${walletAddress}`;
  memAlertsByWallet.set(key, rules);
  if (!kv) return;
  await kv.put(key, JSON.stringify(rules));
}

async function readActiveWallets(kv?: KVNamespace): Promise<string[]> {
  if (kv) {
    const kvVal = await kv.get<string[]>(ACTIVE_WALLETS_KV_KEY, 'json').catch(() => null);
    if (Array.isArray(kvVal)) {
      const valid = kvVal.filter((w): w is string => typeof w === 'string' && isValidSolanaAddress(w));
      return Array.from(new Set(valid));
    }
    return [];
  }
  return Array.from(memActiveWallets);
}

async function addActiveWallet(walletAddress: string, kv?: KVNamespace): Promise<void> {
  memActiveWallets.add(walletAddress);
  if (!kv) return;
  const current = await readActiveWallets(kv);
  if (!current.includes(walletAddress)) {
    const next = [...current, walletAddress];
    await kv.put(ACTIVE_WALLETS_KV_KEY, JSON.stringify(next)).catch(() => undefined);
  }
}

async function removeActiveWallet(walletAddress: string, kv?: KVNamespace): Promise<void> {
  memActiveWallets.delete(walletAddress);
  if (!kv) return;
  const current = await readActiveWallets(kv);
  if (current.includes(walletAddress)) {
    const next = current.filter((w) => w !== walletAddress);
    await kv.put(ACTIVE_WALLETS_KV_KEY, JSON.stringify(next)).catch(() => undefined);
  }
}

async function readPushToken(walletAddress: string, kv?: KVNamespace): Promise<string | null> {
  const key = pushTokenKey(walletAddress);
  if (kv) {
    const val = await kv.get(key).catch(() => null);
    if (typeof val === 'string' && val.trim().length > 0) {
      memPushTokensByWallet.set(walletAddress, val.trim());
      return val.trim();
    }
    return null;
  }
  return memPushTokensByWallet.get(walletAddress) ?? null;
}

export async function registerPushToken(
  walletAddress: string,
  expoPushToken: string,
  env: Env,
): Promise<{ ok: true; walletAddress: string; expoPushToken: string; updatedAt: string }> {
  const trimmedWallet = walletAddress.trim();
  if (!isValidSolanaAddress(trimmedWallet)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  const trimmedToken = typeof expoPushToken === 'string' ? expoPushToken.trim() : '';
  if (!trimmedToken || trimmedToken.length > 200) {
    throw new AppError(400, 'INVALID_PUSH_TOKEN', 'Expo push token must be between 1 and 200 characters');
  }

  memPushTokensByWallet.set(trimmedWallet, trimmedToken);
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.put(pushTokenKey(trimmedWallet), trimmedToken);
  }

  const existingAlerts = await readWalletAlerts(trimmedWallet, env.TAPCHECK_KV);
  if (existingAlerts.some((rule) => rule.active)) {
    await addActiveWallet(trimmedWallet, env.TAPCHECK_KV);
  }

  return {
    ok: true,
    walletAddress: trimmedWallet,
    expoPushToken: trimmedToken,
    updatedAt: new Date().toISOString(),
  };
}

export async function listWalletAlerts(
  walletAddress: string,
  env: Env,
): Promise<AlertsListResponse> {
  if (!isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  const [tier, rules] = await Promise.all([
    getWalletEntitlementTier(walletAddress, env),
    readWalletAlerts(walletAddress, env.TAPCHECK_KV),
  ]);

  return {
    walletAddress,
    tier,
    maxRules: tier === 'SEEKER_PRO' ? null : RISK_THRESHOLDS.FREE_ALERT_LIMIT,
    rules,
  };
}

export async function createWalletAlert(
  req: CreateAlertRequest,
  env: Env,
): Promise<{ rule: AlertRule; list: AlertsListResponse }> {
  const [tier, existing] = await Promise.all([
    getWalletEntitlementTier(req.walletAddress, env),
    readWalletAlerts(req.walletAddress, env.TAPCHECK_KV),
  ]);

  if (tier === 'FREE' && existing.length >= RISK_THRESHOLDS.FREE_ALERT_LIMIT) {
    throw new AppError(
      403,
      'ALERT_LIMIT_REACHED',
      `Free tier allows up to ${RISK_THRESHOLDS.FREE_ALERT_LIMIT} alert rules. Verify Seeker Genesis Token for unlimited alerts.`,
      {
        tier,
        maxRules: RISK_THRESHOLDS.FREE_ALERT_LIMIT,
      },
    );
  }

  const rule: AlertRule = {
    id: crypto.randomUUID(),
    walletAddress: req.walletAddress,
    mint: req.mint,
    symbol: req.symbol,
    metric: req.metric,
    condition: req.condition,
    threshold: req.threshold,
    active: true,
    createdAt: new Date().toISOString(),
    lastTriggeredAt: null,
  };

  const updated = [rule, ...existing];
  await writeWalletAlerts(req.walletAddress, updated, env.TAPCHECK_KV);
  memAlertIndex.set(rule.id, req.walletAddress);
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.put(`alert_index:${rule.id}`, req.walletAddress).catch(() => undefined);
  }

  await addActiveWallet(req.walletAddress, env.TAPCHECK_KV);

  if (typeof req.expoPushToken === 'string' && req.expoPushToken.trim().length > 0) {
    await registerPushToken(req.walletAddress, req.expoPushToken, env);
  }

  return {
    rule,
    list: {
      walletAddress: req.walletAddress,
      tier,
      maxRules: tier === 'SEEKER_PRO' ? null : RISK_THRESHOLDS.FREE_ALERT_LIMIT,
      rules: updated,
    },
  };
}

export async function deleteWalletAlert(
  alertId: string,
  walletParam: string | undefined,
  env: Env,
): Promise<{ deleted: true; id: string; walletAddress: string }> {
  let walletAddress = walletParam?.trim();

  if (walletAddress && !isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  if (!walletAddress) {
    walletAddress = memAlertIndex.get(alertId);
    if (!walletAddress && env.TAPCHECK_KV) {
      const idxWallet = await env.TAPCHECK_KV.get(`alert_index:${alertId}`).catch(() => null);
      if (idxWallet) walletAddress = idxWallet;
    }
  }

  if (!walletAddress) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert rule not found');
  }

  const existing = await readWalletAlerts(walletAddress, env.TAPCHECK_KV);
  const filtered = existing.filter((r) => r.id !== alertId);
  if (filtered.length === existing.length) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert rule not found');
  }

  await writeWalletAlerts(walletAddress, filtered, env.TAPCHECK_KV);
  memAlertIndex.delete(alertId);
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.delete(`alert_index:${alertId}`).catch(() => undefined);
  }

  if (!filtered.some((r) => r.active)) {
    await removeActiveWallet(walletAddress, env.TAPCHECK_KV);
  }

  return {
    deleted: true,
    id: alertId,
    walletAddress,
  };
}

function formatMetricValue(metric: AlertMetric, value: number): string {
  if (metric === 'price_usd') {
    if (value >= 1) return `$${value.toFixed(4)}`;
    return `$${value.toPrecision(4)}`;
  }
  if (metric === 'liquidity_usd') {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }
  return `${Math.round(value)}/100`;
}

async function fetchBatchSpotPrices(
  mints: readonly string[],
  env: Env,
  opts: AlertEvaluationOptions,
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const missing: string[] = [];

  for (const mint of mints) {
    if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) {
      prices.set(mint, 1.0);
    } else {
      missing.push(mint);
    }
  }

  if (missing.length === 0) {
    return prices;
  }

  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const sleepFn =
    opts.sleepFn ?? ((ms: number) => new Promise((resolve) => globalThis.setTimeout(resolve, ms)));
  const randomFn = opts.randomFn ?? (() => Math.random());

  // Batch up to 30 mints per CoinGecko simple/token_price call
  for (let i = 0; i < missing.length; i += 30) {
    const chunk = missing.slice(i, i + 30);
    try {
      const res = await fetchJsonWithBackoff<Record<string, { usd?: number }>>(
        `${cfg.standardBase}/simple/token_price/solana?contract_addresses=${chunk.join(',')}&vs_currencies=usd`,
        cfg.standardHeaders,
        { fetchFn, sleepFn, randomFn },
      );
      if (res.ok && res.data && typeof res.data === 'object') {
        for (const mint of chunk) {
          const val = toFiniteNumber(res.data[mint]?.usd);
          if (val !== null && val > 0) {
            prices.set(mint, val);
          }
        }
      }
    } catch {
      // Fallback to single-mint snapshot lookups below
    }
  }

  const stillMissing = missing.filter((m) => !prices.has(m));
  if (stillMissing.length > 0) {
    const results = await Promise.allSettled(
      stillMissing.map(async (mint) => {
        const snap = await getCoinGeckoTokenMarketSnapshot(mint, env, opts);
        return { mint, priceUsd: snap.priceUsd };
      }),
    );
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.priceUsd !== null && r.value.priceUsd > 0) {
        prices.set(r.value.mint, r.value.priceUsd);
      }
    }
  }

  return prices;
}

export async function evaluateActiveAlertsAndPush(
  env: Env,
  opts: AlertEvaluationOptions = {},
): Promise<AlertEvaluationSummary> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const expoPushUrl = opts.expoPushUrl ?? EXPO_PUSH_SEND_URL;

  const activeWallets = await readActiveWallets(env.TAPCHECK_KV);
  if (activeWallets.length === 0) {
    return {
      evaluatedRules: 0,
      triggeredCount: 0,
      sentPushCount: 0,
      skippedCooldownCount: 0,
      errors: [],
    };
  }

  const walletRulesMap = new Map<string, AlertRule[]>();
  const priceMints = new Set<string>();
  const auditMints = new Set<string>();
  let evaluatedRules = 0;

  for (const wallet of activeWallets) {
    const rules = await readWalletAlerts(wallet, env.TAPCHECK_KV);
    walletRulesMap.set(wallet, rules);
    for (const rule of rules) {
      if (!rule.active) continue;
      evaluatedRules += 1;
      if (rule.metric === 'price_usd') {
        priceMints.add(rule.mint);
      } else {
        auditMints.add(rule.mint);
      }
    }
  }

  if (evaluatedRules === 0) {
    return {
      evaluatedRules: 0,
      triggeredCount: 0,
      sentPushCount: 0,
      skippedCooldownCount: 0,
      errors: [],
    };
  }

  const priceByMint =
    priceMints.size > 0 ? await fetchBatchSpotPrices(Array.from(priceMints), env, opts) : new Map<string, number>();

  const auditByMint = new Map<string, TokenAuditResponse>();
  if (auditMints.size > 0) {
    const settledAudits = await Promise.allSettled(
      Array.from(auditMints).map(async (mint) => ({
        mint,
        audit: await getTokenAudit(mint, env, opts),
      })),
    );
    for (const res of settledAudits) {
      if (res.status === 'fulfilled') {
        auditByMint.set(res.value.mint, res.value.audit);
      }
    }
  }

  let triggeredCount = 0;
  let sentPushCount = 0;
  let skippedCooldownCount = 0;
  const errors: string[] = [];

  for (const [wallet, rules] of walletRulesMap.entries()) {
    let walletModified = false;
    let pushTokenCache: string | null | undefined = undefined;

    for (const rule of rules) {
      if (!rule.active) continue;

      let currentVal: number | null = null;
      if (rule.metric === 'price_usd') {
        currentVal = priceByMint.get(rule.mint) ?? null;
      } else if (rule.metric === 'liquidity_usd') {
        currentVal = auditByMint.get(rule.mint)?.primaryPool?.reserveUsd ?? null;
      } else if (rule.metric === 'risk_score') {
        currentVal = auditByMint.get(rule.mint)?.riskScore?.totalScore ?? null;
      }

      if (currentVal === null || !Number.isFinite(currentVal)) {
        continue;
      }

      const conditionMet =
        rule.condition === 'above' ? currentVal >= rule.threshold : currentVal <= rule.threshold;
      if (!conditionMet) {
        continue;
      }

      if (rule.lastTriggeredAt) {
        const lastMs = Date.parse(rule.lastTriggeredAt);
        if (Number.isFinite(lastMs) && nowMs - lastMs < ALERT_COOLDOWN_MS) {
          skippedCooldownCount += 1;
          continue;
        }
      }

      triggeredCount += 1;
      rule.lastTriggeredAt = new Date(nowMs).toISOString();
      walletModified = true;

      if (pushTokenCache === undefined) {
        pushTokenCache = await readPushToken(wallet, env.TAPCHECK_KV);
      }

      if (!pushTokenCache) {
        continue;
      }

      const label = rule.symbol?.trim() || rule.mint.slice(0, 6);
      const metricLabel =
        rule.metric === 'price_usd'
          ? 'Price'
          : rule.metric === 'liquidity_usd'
            ? 'Liquidity'
            : 'Pocket Risk Score';

      const payload = {
        to: pushTokenCache,
        title: `${label} Alert Triggered`,
        body: `${label} ${metricLabel} is ${rule.condition} ${formatMetricValue(rule.metric, rule.threshold)} (now ${formatMetricValue(rule.metric, currentVal)})`,
        data: {
          type: 'PRICE_ALERT',
          ruleId: rule.id,
          mint: rule.mint,
          symbol: rule.symbol ?? null,
          metric: rule.metric,
          condition: rule.condition,
          threshold: rule.threshold,
          currentValue: currentVal,
        },
      };

      try {
        const controller = new AbortController();
        const timer = globalThis.setTimeout(() => controller.abort(), 4000);
        try {
          const pushRes = await fetchFn(expoPushUrl, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          if (pushRes.ok) {
            sentPushCount += 1;
          } else {
            errors.push(`Expo push returned HTTP ${pushRes.status} for rule ${rule.id}`);
          }
        } finally {
          globalThis.clearTimeout(timer);
        }
      } catch (err) {
        errors.push(
          `Expo push failed for rule ${rule.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (walletModified) {
      await writeWalletAlerts(wallet, rules, env.TAPCHECK_KV);
    }
  }

  return {
    evaluatedRules,
    triggeredCount,
    sentPushCount,
    skippedCooldownCount,
    errors,
  };
}
