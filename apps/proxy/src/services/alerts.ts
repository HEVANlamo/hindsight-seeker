import {
  RISK_THRESHOLDS,
  SAMPLE_MINTS,
  isValidSolanaAddress,
  sha256Hex,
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
import { computeExitReality1k, computeTokenSpreadVsCoingecko } from './jupiter';
import {
  getWalletEntitlementTier,
  hasKnownWalletProfile,
  readWalletSiwsSession,
  verifyWalletSiwsSession,
} from './seeker';

export type ProxyAlertMetric =
  | 'price_usd'
  | 'liquidity_usd'
  | 'risk_score'
  | 'drop_prob_24h'
  | 'drop_prob_4h';

export type ProxyAlertCondition = 'above' | 'below';

export interface ProxyAlertRule {
  id: string;
  walletAddress: string;
  mint: string;
  symbol?: string;
  metric: ProxyAlertMetric;
  condition: ProxyAlertCondition;
  threshold: number;
  active: boolean;
  createdAt: string;
  lastTriggeredAt?: string | null;
}

export interface ProxyCreateAlertRequest {
  walletAddress: string;
  mint: string;
  symbol?: string;
  metric: ProxyAlertMetric;
  condition: ProxyAlertCondition;
  threshold: number;
  expoPushToken?: string;
}

export interface ProxyAlertsListResponse {
  walletAddress: string;
  tier: 'SEEKER_PRO' | 'FREE';
  maxRules: number | null;
  rules: ProxyAlertRule[];
}

export const EXPO_PUSH_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const ACTIVE_WALLETS_KV_KEY = 'alerts:active_wallets';

const memAlertsByWallet = new Map<string, ProxyAlertRule[]>();
const memAlertIndex = new Map<string, string>();
const memPushTokensByWallet = new Map<string, string>();
const memActiveWallets = new Set<string>();
const memAlertAuthHashes = new Map<string, string>();

export interface AlertEvaluationOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  expoPushUrl?: string;
  getTokenAuditFn?: typeof getTokenAudit;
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
  memAlertAuthHashes.clear();
}

function pushTokenKey(walletAddress: string): string {
  return `push_token:${walletAddress}`;
}

function alertAuthKey(walletAddress: string): string {
  return `alert_auth:${walletAddress}`;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function readAlertAuthHash(walletAddress: string, kv?: KVNamespace): Promise<string | null> {
  if (kv) {
    const val = await kv.get(alertAuthKey(walletAddress)).catch(() => null);
    if (typeof val === 'string' && /^[0-9a-f]{64}$/i.test(val.trim())) {
      const normalized = val.trim().toLowerCase();
      memAlertAuthHashes.set(walletAddress, normalized);
      return normalized;
    }
    return null;
  }
  const mem = memAlertAuthHashes.get(walletAddress);
  return mem && /^[0-9a-f]{64}$/i.test(mem) ? mem : null;
}

async function writeAlertAuthHash(
  walletAddress: string,
  authHash: string,
  kv?: KVNamespace,
): Promise<void> {
  const normalized = authHash.trim().toLowerCase();
  memAlertAuthHashes.set(walletAddress, normalized);
  if (!kv) return;
  await kv.put(alertAuthKey(walletAddress), normalized);
}

const KNOWN_SAMPLE_MINTS = new Set<string>(Object.values(SAMPLE_MINTS));

async function isKnownConnectedWalletBucket(walletAddress: string, env: Env): Promise<boolean> {
  if (KNOWN_SAMPLE_MINTS.has(walletAddress)) {
    return true;
  }
  if (await hasKnownWalletProfile(walletAddress, env)) {
    return true;
  }
  const [existingRules, existingPushToken] = await Promise.all([
    readWalletAlerts(walletAddress, env.TAPCHECK_KV),
    readPushToken(walletAddress, env.TAPCHECK_KV),
  ]);
  return existingRules.length > 0 || existingPushToken !== null;
}

export async function verifyOrBindAlertBucketAuth(
  walletAddress: string,
  authToken: string | undefined,
  env: Env,
  mode: 'read_or_delete' | 'write',
  opts: { invalidTokenStatus?: 401 | 403 } = {},
): Promise<void> {
  const trimmedToken = typeof authToken === 'string' ? authToken.trim() : '';
  const invalidStatus = opts.invalidTokenStatus ?? 403;
  const invalidCode = invalidStatus === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN';

  // 1. SIWS-verified wallet buckets require a valid SIWS session token (never anonymous X-Alert-Token TOFU)
  const siwsSession = await readWalletSiwsSession(walletAddress, env.TAPCHECK_KV);
  if (siwsSession) {
    if (!trimmedToken) {
      throw new AppError(
        401,
        'UNAUTHORIZED',
        'SIWS-verified session token required for wallet alert bucket',
      );
    }
    const validSession = await verifyWalletSiwsSession(walletAddress, trimmedToken, env);
    if (!validSession) {
      throw new AppError(
        invalidStatus,
        invalidCode,
        'Invalid or expired SIWS session token for wallet alert bucket',
      );
    }
    return;
  }

  // 2. Existing guest alert buckets validate their bound X-Alert-Token hash
  const storedHash = await readAlertAuthHash(walletAddress, env.TAPCHECK_KV);
  if (storedHash) {
    if (!trimmedToken) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing X-Alert-Token for protected alert bucket');
    }
    const providedHash = sha256Hex(trimmedToken);
    if (!constantTimeEqualHex(providedHash, storedHash)) {
      throw new AppError(invalidStatus, invalidCode, 'Invalid X-Alert-Token for alert bucket');
    }
    return;
  }

  // 3. First-writer-wins TOFU binding is strictly scoped to guest buckets
  if (mode === 'write' && trimmedToken.length > 0) {
    if (await isKnownConnectedWalletBucket(walletAddress, env)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Anonymous X-Alert-Token binding is restricted to guest buckets; verify wallet via SIWS for wallet alert auth',
      );
    }
    await writeAlertAuthHash(walletAddress, sha256Hex(trimmedToken), env.TAPCHECK_KV);
  }
}

export const VALID_ALERT_METRICS = new Set<ProxyAlertMetric>([
  'price_usd',
  'liquidity_usd',
  'risk_score',
  'drop_prob_24h',
  'drop_prob_4h',
]);

function isValidAlertRule(value: unknown): value is ProxyAlertRule {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<ProxyAlertRule>;
  return (
    typeof r.id === 'string' &&
    r.id.trim().length > 0 &&
    typeof r.walletAddress === 'string' &&
    isValidSolanaAddress(r.walletAddress) &&
    typeof r.mint === 'string' &&
    isValidSolanaAddress(r.mint) &&
    typeof r.metric === 'string' &&
    VALID_ALERT_METRICS.has(r.metric as ProxyAlertMetric) &&
    (r.condition === 'above' || r.condition === 'below') &&
    typeof r.threshold === 'number' &&
    Number.isFinite(r.threshold) &&
    typeof r.active === 'boolean'
  );
}

async function readWalletAlerts(walletAddress: string, kv?: KVNamespace): Promise<ProxyAlertRule[]> {
  const key = `alerts:${walletAddress}`;
  if (kv) {
    const kvVal = await kv.get<unknown[]>(key, 'json').catch(() => null);
    if (Array.isArray(kvVal)) {
      const valid = kvVal.filter(isValidAlertRule);
      memAlertsByWallet.set(key, valid);
      for (const rule of valid) {
        memAlertIndex.set(rule.id, walletAddress);
      }
      return valid;
    }
    return [];
  }

  const mem = memAlertsByWallet.get(key);
  return mem ? mem.filter(isValidAlertRule) : [];
}

async function writeWalletAlerts(
  walletAddress: string,
  rules: ProxyAlertRule[],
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
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed.length <= 200) {
        memPushTokensByWallet.set(walletAddress, trimmed);
        return trimmed;
      }
    }
    return null;
  }
  const mem = memPushTokensByWallet.get(walletAddress);
  if (typeof mem === 'string') {
    const trimmed = mem.trim();
    if (trimmed.length > 0 && trimmed.length <= 200) {
      return trimmed;
    }
  }
  return null;
}

export async function registerPushToken(
  walletAddress: string,
  expoPushToken: string,
  env: Env,
  authToken?: string,
): Promise<{ ok: true; walletAddress: string; expoPushToken: string; updatedAt: string }> {
  const trimmedWallet = walletAddress.trim();
  if (!isValidSolanaAddress(trimmedWallet)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  const trimmedToken = typeof expoPushToken === 'string' ? expoPushToken.trim() : '';
  if (!trimmedToken || trimmedToken.length > 200) {
    throw new AppError(400, 'INVALID_PUSH_TOKEN', 'Expo push token must be between 1 and 200 characters');
  }

  await verifyOrBindAlertBucketAuth(trimmedWallet, authToken, env, 'write');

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
  authToken?: string,
): Promise<ProxyAlertsListResponse> {
  if (!isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  await verifyOrBindAlertBucketAuth(walletAddress, authToken, env, 'read_or_delete');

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
  req: ProxyCreateAlertRequest,
  env: Env,
  authToken?: string,
): Promise<{ rule: ProxyAlertRule; list: ProxyAlertsListResponse }> {
  if (!isValidSolanaAddress(req.walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  await verifyOrBindAlertBucketAuth(req.walletAddress, authToken, env, 'write');

  const [tier, existing] = await Promise.all([
    getWalletEntitlementTier(req.walletAddress, env),
    readWalletAlerts(req.walletAddress, env.TAPCHECK_KV),
  ]);

  if (tier === 'FREE' && existing.length >= RISK_THRESHOLDS.FREE_ALERT_LIMIT) {
    throw new AppError(
      403,
      'ALERT_LIMIT_REACHED',
      `Free tier supports up to ${RISK_THRESHOLDS.FREE_ALERT_LIMIT} alerts. Verify Seeker Genesis Token for unlimited alerts.`,
      {
        tier,
        maxRules: RISK_THRESHOLDS.FREE_ALERT_LIMIT,
      },
    );
  }

  const rule: ProxyAlertRule = {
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
    await registerPushToken(req.walletAddress, req.expoPushToken, env, authToken);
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
  authToken?: string,
): Promise<{ deleted: true; id: string; walletAddress: string }> {
  const requestedWallet = walletParam?.trim();

  if (requestedWallet && !isValidSolanaAddress(requestedWallet)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  let ownerWallet = env.TAPCHECK_KV
    ? await env.TAPCHECK_KV.get(`alert_index:${alertId}`).catch(() => null)
    : memAlertIndex.get(alertId) ?? null;

  if (!ownerWallet && !env.TAPCHECK_KV) {
    ownerWallet = memAlertIndex.get(alertId) ?? null;
  }

  if (ownerWallet && requestedWallet && ownerWallet !== requestedWallet) {
    throw new AppError(403, 'FORBIDDEN', 'Alert rule does not belong to this wallet');
  }

  const walletAddress = ownerWallet ?? requestedWallet;
  if (!walletAddress) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert rule not found');
  }

  await verifyOrBindAlertBucketAuth(walletAddress, authToken, env, 'read_or_delete');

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

function formatPriceUsd(value: number): string {
  if (value >= 1) {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (value >= 0.01) {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  }
  return `$${value.toPrecision(4)}`;
}

function formatMetricValue(metric: ProxyAlertMetric, value: number): string {
  if (metric === 'price_usd') {
    return formatPriceUsd(value);
  }
  if (metric === 'liquidity_usd') {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }
  if (metric === 'drop_prob_24h' || metric === 'drop_prob_4h') {
    return `${Math.round(value)}%`;
  }
  return `${Math.round(value)}/100`;
}

export function formatAlertNotification(
  rule: Pick<ProxyAlertRule, 'mint' | 'symbol' | 'metric' | 'condition' | 'threshold'>,
  currentVal: number,
): { title: string; body: string } {
  const label = rule.symbol?.trim() || rule.mint.slice(0, 6);
  const currentStr = formatMetricValue(rule.metric, currentVal);
  const thresholdStr = formatMetricValue(rule.metric, rule.threshold);

  if (rule.metric === 'price_usd') {
    const pctDelta =
      rule.threshold > 0 ? ((currentVal - rule.threshold) / rule.threshold) * 100 : null;
    const deltaTag =
      pctDelta !== null && Number.isFinite(pctDelta) && Math.abs(pctDelta) >= 0.1
        ? ` (${pctDelta >= 0 ? '+' : ''}${pctDelta.toFixed(1)}%)`
        : '';
    if (rule.condition === 'above') {
      return {
        title: `${label} hit target ${currentStr}${deltaTag}`,
        body: `Spot ${currentStr} is above your ${thresholdStr} target. Check exit quote.`,
      };
    }
    return {
      title: `${label} crossed stop ${currentStr}${deltaTag}`,
      body: `Spot ${currentStr} is below your ${thresholdStr} stop. Check exit quote.`,
    };
  }

  if (rule.metric === 'liquidity_usd') {
    return {
      title: `${label} liquidity ${rule.condition} ${thresholdStr}`,
      body: `Pool depth is ${currentStr} (${rule.condition} ${thresholdStr}). Check exit slippage.`,
    };
  }

  if (rule.metric === 'drop_prob_24h' || rule.metric === 'drop_prob_4h') {
    const horizon = rule.metric === 'drop_prob_4h' ? '4h' : '24h';
    if (rule.condition === 'above') {
      return {
        title: `${label} ${horizon} drop risk hit ${currentStr}`,
        body: `${label} ${horizon} drop risk hit ${currentStr} — open Hindsight to trim`,
      };
    }
    return {
      title: `${label} ${horizon} drop risk cooled to ${currentStr}`,
      body: `${label} ${horizon} drop risk fell to ${currentStr} (below ${thresholdStr}) — open Hindsight to review`,
    };
  }

  return {
    title: `${label} Safety Score ${currentStr}`,
    body: `Safety Score moved ${rule.condition} ${thresholdStr} (now ${currentStr}). Review token risk.`,
  };
}

export async function fetchBatchSpotPrices(
  mints: readonly string[],
  env: Env,
  opts: AlertEvaluationOptions = {},
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const seen = new Set<string>();
  const missing: string[] = [];

  for (const mint of mints) {
    if (typeof mint !== 'string' || !isValidSolanaAddress(mint) || seen.has(mint)) {
      continue;
    }
    seen.add(mint);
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
        { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs },
      );
      if (res.ok && res.data && typeof res.data === 'object') {
        for (const mint of chunk) {
          const val = toFiniteNumber(res.data[mint]?.usd ?? res.data[mint.toLowerCase()]?.usd);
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

  const auditFn = opts.getTokenAuditFn ?? getTokenAudit;
  const walletRulesMap = new Map<string, ProxyAlertRule[]>();
  const priceMints = new Set<string>();
  const auditMints = new Set<string>();
  let evaluatedRules = 0;

  for (const wallet of activeWallets) {
    const rules = await readWalletAlerts(wallet, env.TAPCHECK_KV);
    let walletHasActive = false;
    for (const rule of rules) {
      if (!rule.active) continue;
      walletHasActive = true;
      evaluatedRules += 1;
      if (rule.metric === 'price_usd') {
        priceMints.add(rule.mint);
      } else {
        auditMints.add(rule.mint);
      }
    }
    if (walletHasActive) {
      walletRulesMap.set(wallet, rules);
    } else {
      await removeActiveWallet(wallet, env.TAPCHECK_KV);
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

  const errors: string[] = [];

  const priceByMint =
    priceMints.size > 0 ? await fetchBatchSpotPrices(Array.from(priceMints), env, opts) : new Map<string, number>();

  const auditByMint = new Map<string, TokenAuditResponse>();
  if (auditMints.size > 0) {
    const auditMintList = Array.from(auditMints);
    const auditOpts: AlertEvaluationOptions = {
      spreadLookupFn: computeTokenSpreadVsCoingecko,
      exitRealityLookupFn: computeExitReality1k,
      ...opts,
    };
    const settledAudits = await Promise.allSettled(
      auditMintList.map(async (mint) => ({
        mint,
        audit: await auditFn(mint, env, auditOpts),
      })),
    );
    for (let i = 0; i < auditMintList.length; i += 1) {
      const mint = auditMintList[i];
      const res = settledAudits[i];
      if (res.status === 'fulfilled') {
        auditByMint.set(res.value.mint, res.value.audit);
      } else {
        const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
        errors.push(`Audit failed for mint ${mint}: ${msg}`);
      }
    }
  }

  let triggeredCount = 0;
  let sentPushCount = 0;
  let skippedCooldownCount = 0;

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
      } else if (rule.metric === 'drop_prob_24h') {
        const forecast = auditByMint.get(rule.mint)?.ensembleForecast;
        currentVal = forecast?.available ? (forecast.dropProb24hPct ?? null) : null;
      } else if (rule.metric === 'drop_prob_4h') {
        const forecast = auditByMint.get(rule.mint)?.ensembleForecast;
        currentVal = forecast?.available ? (forecast.dropProb4hPct ?? null) : null;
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

      const { title, body } = formatAlertNotification(rule, currentVal);

      const payload = {
        to: pushTokenCache,
        title,
        body,
        data: {
          type:
            rule.metric === 'drop_prob_24h' || rule.metric === 'drop_prob_4h'
              ? 'MODEL_RISK_ALERT'
              : 'PRICE_ALERT',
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
            const expoBody = (await pushRes.json().catch(() => null)) as {
              data?: { status?: string; message?: string; details?: { error?: string } };
            } | null;
            if (expoBody?.data?.status === 'error') {
              const expoError = expoBody.data.details?.error ?? expoBody.data.message ?? 'unknown';
              errors.push(`Expo push rejected rule ${rule.id}: ${expoError}`);
              if (expoBody.data.details?.error === 'DeviceNotRegistered') {
                memPushTokensByWallet.delete(wallet);
                if (env.TAPCHECK_KV) {
                  await env.TAPCHECK_KV.delete(pushTokenKey(wallet)).catch(() => undefined);
                }
                pushTokenCache = null;
              }
            } else {
              sentPushCount += 1;
            }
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
      try {
        await writeWalletAlerts(wallet, rules, env.TAPCHECK_KV);
      } catch (err) {
        errors.push(
          `Failed to persist alert cooldown for ${wallet}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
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
