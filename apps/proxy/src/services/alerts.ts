import {
  RISK_THRESHOLDS,
  isValidSolanaAddress,
  type AlertRule,
  type AlertsListResponse,
  type CreateAlertRequest,
} from '@tapcheck/shared';
import { AppError, type Env } from '../types';
import { getWalletEntitlementTier } from './seeker';

const memAlertsByWallet = new Map<string, AlertRule[]>();
const memAlertIndex = new Map<string, string>();

export function clearAlertsMemoryStore(): void {
  memAlertsByWallet.clear();
  memAlertIndex.clear();
}

async function readWalletAlerts(walletAddress: string, kv?: KVNamespace): Promise<AlertRule[]> {
  const key = `alerts:${walletAddress}`;
  const mem = memAlertsByWallet.get(key);
  if (mem) return mem;

  if (!kv) return [];
  const kvVal = await kv.get<AlertRule[]>(key, 'json').catch(() => null);
  const list = Array.isArray(kvVal) ? kvVal : [];
  memAlertsByWallet.set(key, list);
  for (const rule of list) {
    memAlertIndex.set(rule.id, walletAddress);
  }
  return list;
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

  return {
    deleted: true,
    id: alertId,
    walletAddress,
  };
}
