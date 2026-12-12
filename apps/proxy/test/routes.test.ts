import { generateKeyPairSync, sign as ed25519Sign } from 'node:crypto';
import { getBase58Decoder } from '@solana/kit';
import { createSignInMessage } from '@solana/wallet-standard-util';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  HealthResponseSchema,
  SAMPLE_MINTS,
  TokenAuditResponseSchema,
  TokenSearchResponseSchema,
  getDefaultEnsembleArtifacts,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { clearAlertsMemoryStore } from '../src/services/alerts';
import {
  cacheDelete,
  cacheGet,
  cacheGetStale,
  cacheSet,
  cacheSetWithStale,
  clearMemoryCache,
  clearRateLimitMemoryStore,
  enforceKvIpRateLimit,
} from '../src/services/cache';
import {
  ALLOWED_RPC_METHODS,
  DEVNET_ONLY_RPC_METHODS,
  clearRpcRateLimitStore,
} from '../src/services/rpc';
import { clearSeekerMemoryStores } from '../src/services/seeker';
import { resolveDevnetRpcUrls, type Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const WALLET_FREE = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const WALLET_PRO = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL';
const MOCK_HELIUS_DEVNET_URL = ['https:', '//devnet.helius-rpc.com/?api-key=mock-helius-key'].join('');
const MOCK_HELIUS_MAINNET_URL = ['https:', '//mainnet.helius-rpc.com/?api-key=mock-helius-key'].join('');
const MOCK_CUSTOM_MAINNET_URL = ['https:', '//custom-mainnet.example.com'].join('');
const MOCK_SECRET_DEVNET_URL = ['https:', '//devnet.helius-rpc.com/?api-key=mock-super-secret-123'].join('');
const MOCK_AUTH_DEVNET_URL = ['https:', '//devnet.helius-rpc.com/?api-key=mock-key'].join('');
const MOCK_AUTH_MAINNET_URL = ['https:', '//mainnet.helius-rpc.com/?api-key=mock-key'].join('');
const MOCK_PRIMARY_MAINNET_URL = ['https:', '//mainnet.helius-rpc.com/?api-key=mock-mainnet-secret-999'].join('');

describe('Hono API routes', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearSeekerMemoryStores();
    clearAlertsMemoryStore();
    clearRpcRateLimitStore();
  });

  it('GET /health returns valid HealthResponse without leaking secrets', async () => {
    const app = createApp();
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'dummy-secret-never-returned',
      COINGECKO_API_TIER: 'pro',
      SOLANA_CLUSTER: 'mainnet-beta',
    };

    const res = await app.request('http://localhost/health', {}, env);
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(HealthResponseSchema.safeParse(json).success).toBe(true);
    expect(json.version).toBe('5.0.0');
    expect(json.coingeckoMode).toBe('pro_analyst');
    expect(json.kvBound).toBe(true);
    expect(JSON.stringify(json)).not.toContain('dummy-secret-never-returned');

    const overrideRes = await app.request(
      'http://localhost/health',
      {},
      { ...env, PROXY_VERSION: '5.1.0-rc1' },
    );
    expect(overrideRes.status).toBe(200);
    const overrideJson = (await overrideRes.json()) as Record<string, unknown>;
    expect(overrideJson.version).toBe('5.1.0-rc1');
  });

  it('GET /api/model/metrics exposes live verified ensemble datasetStats and testMetrics', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/api/model/metrics', {}, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=300, stale-while-revalidate=600',
    );

    const json = (await res.json()) as {
      version: string;
      trainedAt: string;
      datasetStats: { poolsCount: number; samplesTotal: number };
      testMetrics: {
        auc: Record<string, Record<string, number>>;
        pnlBacktest: Record<string, unknown>;
      };
      pipeline: {
        summary: string;
        inputs: string[];
        models: Array<{ name: string; role: string }>;
        decisionRule: string;
        zeroLeakage: string;
      };
    };

    const artifacts = getDefaultEnsembleArtifacts() as unknown as {
      version: string;
      trainedAt: string;
      datasetStats: { poolsCount: number; samplesTotal: number };
      testMetrics: {
        auc: Record<string, Record<string, number>>;
        pnlBacktest: Record<string, unknown>;
      };
    };

    expect(json.version).toBe(artifacts.version);
    expect(json.trainedAt).toBe(artifacts.trainedAt);
    expect(json.datasetStats).toEqual(artifacts.datasetStats);
    expect(json.testMetrics).toEqual(artifacts.testMetrics);
    expect(json.datasetStats.poolsCount).toBeGreaterThan(0);
    expect(json.datasetStats.samplesTotal).toBeGreaterThan(0);
    expect(json.testMetrics.auc).toBeDefined();
    expect(json.testMetrics.pnlBacktest).toBeDefined();

    // Plain-language pipeline breakdown for judges & founders (Mentor Kay guidance)
    expect(json.pipeline.summary).toContain('Calibrated');
    expect(json.pipeline.summary).toContain('STRONG BUY / BUY / WAIT / SELL / AVOID');
    expect(json.pipeline.inputs).toEqual([
      '48h hourly price & wick shape',
      'Momentum & range position',
      'SOL & BTC market context',
      'Jupiter $1k/$5k/$25k slippage',
      'RugCheck & top-10 holder safety',
      '5m vs 1h DEX order flow',
    ]);
    expect(json.pipeline.models).toHaveLength(4);
    for (const member of json.pipeline.models) {
      expect(member.name.length).toBeGreaterThan(3);
      expect(member.role.length).toBeGreaterThan(15);
    }
    expect(json.pipeline.decisionRule).toContain('STRONG BUY');
    expect(json.pipeline.decisionRule).toContain('BUY');
    expect(json.pipeline.decisionRule).toContain('SELL');
    expect(json.pipeline.decisionRule).toContain('AVOID');
    expect(json.pipeline.decisionRule).toContain('WAIT');
    expect(json.pipeline.decisionRule).toContain('RugCheck');
    expect(json.pipeline.zeroLeakage).toContain('24h purge gaps');
    expect(json.pipeline.zeroLeakage).toContain('SHA-256');

    const pipelineText = JSON.stringify(json.pipeline);
    expect(pipelineText).not.toMatch(/LayerNorm|ResBlock|Conv1d|cosine similarity|Platt|LOBO/i);
    expect(pipelineText).not.toMatch(/TapCheck|Neural Ensemble|Causal Proof|1-Tap|AI-powered/i);
  });

  it('GET /api/token/:mint/audit validates mint and maps 429 cleanly', async () => {
    const app = createApp({
      coingeckoOpts: {
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('solana.com')) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
          }
          return jsonResponse({ error: 'too many requests' }, 429, { 'Retry-After': '2' });
        },
      },
    });

    const badRes = await app.request('http://localhost/api/token/not-a-mint/audit', {}, {});
    expect(badRes.status).toBe(400);

    const rateRes = await app.request(`http://localhost/api/token/${SAMPLE_MINTS.JUP}/audit`, {}, {});
    expect(rateRes.status).toBe(429);
    const rateJson = (await rateRes.json()) as Record<string, unknown>;
    expect(rateJson.error).toBe('RATE_LIMITED');
    expect(rateJson.retryAfterSeconds).toBe(2);
  });

  it('GET /api/token/:mint/audit populates exitReality via computeExitReality1k', async () => {
    const app = createApp({
      coingeckoOpts: {
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('solana.com')) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
          }
          if (url.includes('/swap/v1/quote')) {
            const parsedUrl = new URL(url);
            if (parsedUrl.searchParams.get('inputMint') === SAMPLE_MINTS.JUP) {
              return jsonResponse({
                inputMint: SAMPLE_MINTS.JUP,
                inAmount: '5000000000',
                outputMint: SAMPLE_MINTS.USDC,
                outAmount: '996000000',
                priceImpactPct: '0.004',
              });
            }
            return jsonResponse({
              inputMint: SAMPLE_MINTS.USDC,
              inAmount: '10000000',
              outputMint: SAMPLE_MINTS.JUP,
              outAmount: '50000000',
              priceImpactPct: '0.001',
            });
          }
          if (url.includes('/info')) {
            return jsonResponse({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no' } } });
          }
          if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
            return jsonResponse({
              data: { attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.20' } },
              included: [
                {
                  id: 'solana_C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg',
                  type: 'pool',
                  attributes: {
                    address: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg',
                    name: 'JUP / SOL',
                    base_token_price_usd: '0.20',
                    reserve_in_usd: '1200000',
                    transactions: { h1: { buys: 20, sells: 10 } },
                  },
                  relationships: {
                    base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                    quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                  },
                },
              ],
            });
          }
          if (url.includes('/ohlcv/hour') || url.includes('/trades')) {
            return jsonResponse({ data: [] });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const res = await app.request(`http://localhost/api/token/${SAMPLE_MINTS.JUP}/audit`, {}, {});
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = TokenAuditResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.exitReality.available).toBe(true);
      expect(parsed.data.exitReality.exit1kUsd).toBe(996);
      expect(parsed.data.exitReality.exitLossUsd).toBe(4);
      expect(parsed.data.exitReality.exitSlippagePct).toBe(0.4);
    }
  });

  it('POST /api/seeker/nonce issues pinned mainnet SIWS payload with Hindsight branding and /verify rejects malformed body', async () => {
    const app = createApp();
    const env: Env = { TAPCHECK_KV: createMockKv() };

    const nonceRes = await app.request('http://localhost/api/seeker/nonce', { method: 'POST' }, env);
    expect(nonceRes.status).toBe(200);
    const nonceJson = (await nonceRes.json()) as Record<string, unknown>;
    expect(nonceJson.chainId).toBe('solana:mainnet');
    expect(nonceJson.domain).toBe('hindsight.tapcheck-proxy.workers.dev');
    expect(nonceJson.uri).toBe('https://hindsight.tapcheck-proxy.workers.dev');
    expect(String(nonceJson.statement)).toContain('Hindsight');
    expect(String(nonceJson.statement)).not.toMatch(/TapCheck|tapcheck\.app/i);

    const badVerify = await app.request(
      'http://localhost/api/seeker/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: WALLET_FREE, nonce: nonceJson.nonce, signature: [1, 2], signedMessage: [1] }),
      },
      env,
    );
    expect(badVerify.status).toBe(400);
  });

  it('enforces 3-rule limit for FREE tier and unlimited rules for SEEKER_PRO in /api/alerts', async () => {
    const app = createApp();
    const env: Env = {
      TAPCHECK_KV: createMockKv(),
      ALLOWED_DEV_SGT_WALLETS: WALLET_PRO,
    };

    const createdIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await app.request(
        'http://localhost/api/alerts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            walletAddress: WALLET_FREE,
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            metric: 'price_usd',
            condition: 'above',
            threshold: 0.25 + i,
          }),
        },
        env,
      );
      expect(res.status).toBe(201);
      const data = (await res.json()) as { rule: { id: string } };
      createdIds.push(data.rule.id);
    }

    // 4th alert for FREE wallet MUST be rejected with 403
    const fourth = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: WALLET_FREE,
          mint: SAMPLE_MINTS.JUP,
          metric: 'risk_score',
          condition: 'below',
          threshold: 50,
        }),
      },
      env,
    );
    expect(fourth.status).toBe(403);
    expect(((await fourth.json()) as { error: string }).error).toBe('ALERT_LIMIT_REACHED');

    // Deleting 1 rule frees a slot
    const delRes = await app.request(`http://localhost/api/alerts/${createdIds[0]}`, { method: 'DELETE' }, env);
    expect(delRes.status).toBe(200);

    const listFree = await app.request(`http://localhost/api/alerts?wallet=${WALLET_FREE}`, {}, env);
    expect(listFree.status).toBe(200);
    expect(((await listFree.json()) as { rules: unknown[] }).rules).toHaveLength(2);

    // PRO wallet can create 4+ alerts
    for (let i = 0; i < 4; i += 1) {
      const proRes = await app.request(
        'http://localhost/api/alerts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            walletAddress: WALLET_PRO,
            mint: SAMPLE_MINTS.SOL,
            metric: 'liquidity_usd',
            condition: 'below',
            threshold: 50000 + i,
          }),
        },
        env,
      );
      expect(proRes.status).toBe(201);
    }
    const listPro = await app.request(`http://localhost/api/alerts?wallet=${WALLET_PRO}`, {}, env);
    const listProJson = (await listPro.json()) as {
      tier: string;
      maxRules: number | null;
      rules: unknown[];
    };
    expect(listProJson.tier).toBe('SEEKER_PRO');
    expect(listProJson.maxRules).toBeNull();
    expect(listProJson.rules).toHaveLength(4);
  });

  it('isolates watch-only random 32-byte Base58 guest alert buckets via X-Alert-Token and enforces 401/403 ownership', async () => {
    const app = createApp();
    const env: Env = { TAPCHECK_KV: createMockKv() };

    // Deterministic 32-byte Base58 guest owner ID (passes SolanaAddressSchema with zero 400s)
    const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const encodeBase58 = (bytes: Uint8Array): string => {
      const digits = [0];
      for (let i = 0; i < bytes.length; i += 1) {
        let carry = bytes[i];
        for (let j = 0; j < digits.length; j += 1) {
          carry += digits[j] << 8;
          digits[j] = carry % 58;
          carry = (carry / 58) | 0;
        }
        while (carry > 0) {
          digits.push(carry % 58);
          carry = (carry / 58) | 0;
        }
      }
      return digits.reverse().map((d) => BASE58_ALPHABET[d]).join('');
    };

    const guestOwnerA = encodeBase58(Uint8Array.from({ length: 32 }, (_, i) => (i + 17) & 0xff));
    const guestOwnerB = encodeBase58(Uint8Array.from({ length: 32 }, (_, i) => (i + 91) & 0xff));
    const tokenA = 'guest-alert-secret-token-alpha-32bytes';
    const wrongToken = 'guest-alert-secret-token-wrong-32bytes';

    // 1. Guest A creates an alert with X-Alert-Token (binds bucket auth)
    const createRes = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': tokenA,
        },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.5,
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      rule: { id: string; walletAddress: string };
      list: { rules: unknown[] };
    };
    expect(createdJson.rule.walletAddress).toBe(guestOwnerA);
    const ruleId = createdJson.rule.id;

    // 2. Owner with matching X-Alert-Token (and Authorization: Bearer fallback) reads cleanly
    const listOk = await app.request(
      `http://localhost/api/alerts?wallet=${guestOwnerA}`,
      { headers: { 'X-Alert-Token': tokenA } },
      env,
    );
    expect(listOk.status).toBe(200);
    expect(((await listOk.json()) as { rules: unknown[] }).rules).toHaveLength(1);

    const listBearerOk = await app.request(
      `http://localhost/api/alerts?wallet=${guestOwnerA}`,
      { headers: { Authorization: `Bearer ${tokenA}` } },
      env,
    );
    expect(listBearerOk.status).toBe(200);

    // 3. Missing X-Alert-Token -> 401 across GET, POST, push-token, DELETE
    const getUnauth = await app.request(`http://localhost/api/alerts?wallet=${guestOwnerA}`, {}, env);
    expect(getUnauth.status).toBe(401);
    expect(((await getUnauth.json()) as { error: string }).error).toBe('UNAUTHORIZED');

    const postUnauth = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          mint: SAMPLE_MINTS.SOL,
          metric: 'price_usd',
          condition: 'below',
          threshold: 100,
        }),
      },
      env,
    );
    expect(postUnauth.status).toBe(401);

    const pushUnauth = await app.request(
      'http://localhost/api/alerts/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          expoPushToken: 'ExponentPushToken[hijack-attempt]',
        }),
      },
      env,
    );
    expect(pushUnauth.status).toBe(401);

    const delUnauth = await app.request(
      `http://localhost/api/alerts/${ruleId}?wallet=${guestOwnerA}`,
      { method: 'DELETE' },
      env,
    );
    expect(delUnauth.status).toBe(401);

    // 4. Wrong X-Alert-Token -> 403 across GET, POST, push-token, DELETE
    const getWrong = await app.request(
      `http://localhost/api/alerts?wallet=${guestOwnerA}`,
      { headers: { 'X-Alert-Token': wrongToken } },
      env,
    );
    expect(getWrong.status).toBe(403);
    expect(((await getWrong.json()) as { error: string }).error).toBe('FORBIDDEN');

    const postWrong = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': wrongToken },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          mint: SAMPLE_MINTS.SOL,
          metric: 'price_usd',
          condition: 'below',
          threshold: 100,
        }),
      },
      env,
    );
    expect(postWrong.status).toBe(403);

    const pushWrong = await app.request(
      'http://localhost/api/alerts/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': wrongToken },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          expoPushToken: 'ExponentPushToken[hijack-attempt]',
        }),
      },
      env,
    );
    expect(pushWrong.status).toBe(403);

    const delWrong = await app.request(
      `http://localhost/api/alerts/${ruleId}?wallet=${guestOwnerA}`,
      { method: 'DELETE', headers: { 'X-Alert-Token': wrongToken } },
      env,
    );
    expect(delWrong.status).toBe(403);

    // 5. Deleting Guest A's rule with mismatched ?wallet=guestOwnerB -> 403 FORBIDDEN even with Guest B's token
    const delMismatchWallet = await app.request(
      `http://localhost/api/alerts/${ruleId}?wallet=${guestOwnerB}`,
      { method: 'DELETE', headers: { 'X-Alert-Token': tokenA } },
      env,
    );
    expect(delMismatchWallet.status).toBe(403);

    // 6. Owner with valid token can register push token and delete its own alert cleanly
    const pushOk = await app.request(
      'http://localhost/api/alerts/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': tokenA },
        body: JSON.stringify({
          walletAddress: guestOwnerA,
          expoPushToken: 'ExponentPushToken[guest-a-valid]',
        }),
      },
      env,
    );
    expect(pushOk.status).toBe(200);

    const delOk = await app.request(
      `http://localhost/api/alerts/${ruleId}?wallet=${guestOwnerA}`,
      { method: 'DELETE', headers: { 'X-Alert-Token': tokenA } },
      env,
    );
    expect(delOk.status).toBe(200);
    expect(((await delOk.json()) as { deleted: boolean }).deleted).toBe(true);
  });

  it('resolveDevnetRpcUrls orders and deduplicates configured, official, and Ankr URLs', () => {
    expect(resolveDevnetRpcUrls({})).toEqual([
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);

    expect(
      resolveDevnetRpcUrls({ SOLANA_DEVNET_RPC_URL: `  ${MOCK_HELIUS_DEVNET_URL}  ` }),
    ).toEqual([
      MOCK_HELIUS_DEVNET_URL,
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);

    expect(
      resolveDevnetRpcUrls({ SOLANA_DEVNET_RPC_URL: 'https://api.devnet.solana.com' }),
    ).toEqual([
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);

    expect(
      resolveDevnetRpcUrls({ SOLANA_MAINNET_RPC_URL: MOCK_HELIUS_MAINNET_URL }),
    ).toEqual([
      MOCK_HELIUS_DEVNET_URL,
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);

    expect(
      resolveDevnetRpcUrls({
        SOLANA_DEVNET_RPC_URL: 'https://custom-devnet.example.com',
        SOLANA_MAINNET_RPC_URL: MOCK_HELIUS_MAINNET_URL,
      }),
    ).toEqual([
      'https://custom-devnet.example.com',
      MOCK_HELIUS_DEVNET_URL,
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);

    expect(
      resolveDevnetRpcUrls({ SOLANA_MAINNET_RPC_URL: MOCK_CUSTOM_MAINNET_URL }),
    ).toEqual([
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);
  });

  it('POST /api/rpc/devnet & /mainnet allow 6 shared methods, allow requestAirdrop on devnet only, and reject disallowed methods with 403', async () => {
    const calledUrls: string[] = [];
    const app = createApp({
      rpcOpts: {
        fetchFn: async (input, init) => {
          calledUrls.push(typeof input === 'string' ? input : input.toString());
          const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string };
          return jsonResponse({
            jsonrpc: '2.0',
            id: body.id ?? 1,
            result:
              body.method === 'requestAirdrop'
                ? '5AirdropTxSig11111111111111111111111111111111'
                : { context: { slot: 123 }, method: body.method },
          });
        },
      },
    });

    const allowlisted = [
      'getLatestBlockhash',
      'sendTransaction',
      'getSignatureStatuses',
      'getBalance',
      'getAccountInfo',
      'simulateTransaction',
    ];
    expect(Array.from(ALLOWED_RPC_METHODS).sort()).toEqual([...allowlisted].sort());
    expect(Array.from(DEVNET_ONLY_RPC_METHODS)).toEqual(['requestAirdrop']);

    for (const method of allowlisted) {
      const res = await app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: [] }),
        },
        {},
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { id: number; result: { method: string } };
      expect(json.id).toBe(7);
      expect(json.result.method).toBe(method);
    }

    // requestAirdrop IS allowed on devnet with valid params
    const devnetAirdropRes = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      {},
    );
    expect(devnetAirdropRes.status).toBe(200);
    const devnetAirdropJson = (await devnetAirdropRes.json()) as { id: number; result: string };
    expect(devnetAirdropJson.id).toBe(8);
    expect(devnetAirdropJson.result).toContain('5AirdropTxSig');

    const callsBeforeForbidden = calledUrls.length;
    for (const forbidden of ['getBlockHeight', 'getProgramAccounts']) {
      const res = await app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: forbidden, params: [] }),
        },
        {},
      );
      expect(res.status).toBe(403);
      const json = (await res.json()) as { error: string; message: string };
      expect(json.error).toBe('RPC_METHOD_FORBIDDEN');
      expect(json.message).toContain(forbidden);
    }

    // requestAirdrop MUST remain FORBIDDEN on mainnet (single and batch)
    const mainnetAirdropRes = await app.request(
      'http://localhost/api/rpc/mainnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      {},
    );
    expect(mainnetAirdropRes.status).toBe(403);
    expect(((await mainnetAirdropRes.json()) as { error: string }).error).toBe('RPC_METHOD_FORBIDDEN');

    const mainnetAirdropBatch = await app.request(
      'http://localhost/api/rpc/mainnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] },
          { jsonrpc: '2.0', id: 2, method: 'requestAirdrop', params: [WALLET_FREE, 1_000_000_000] },
        ]),
      },
      {},
    );
    expect(mainnetAirdropBatch.status).toBe(403);
    expect(((await mainnetAirdropBatch.json()) as { error: string }).error).toBe('RPC_METHOD_FORBIDDEN');

    // Batch with one disallowed method must be rejected 403 without hitting upstream
    const badBatch = await app.request(
      'http://localhost/api/rpc/mainnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] },
          { jsonrpc: '2.0', id: 2, method: 'getBlockHeight', params: [] },
        ]),
      },
      {},
    );
    expect(badBatch.status).toBe(403);
    expect(((await badBatch.json()) as { error: string }).error).toBe('RPC_METHOD_FORBIDDEN');
    expect(calledUrls.length).toBe(callsBeforeForbidden);
  });

  it('POST /api/rpc/devnet validates requestAirdrop params (address & 2 SOL cap) with 400 INVALID_RPC_REQUEST', async () => {
    let upstreamCalls = 0;
    const app = createApp({
      rpcOpts: {
        fetchFn: async (_input, init) => {
          upstreamCalls += 1;
          const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number };
          return jsonResponse({ jsonrpc: '2.0', id: body.id ?? 1, result: 'AirdropOkSig' });
        },
      },
    });

    const invalidParamsCases: unknown[] = [
      undefined,
      [],
      [WALLET_FREE],
      ['not-a-valid-address', 1_000_000_000],
      [` ${WALLET_FREE} `, 1_000_000_000],
      [12345, 1_000_000_000],
      [WALLET_FREE, 0],
      [WALLET_FREE, -1_000_000],
      [WALLET_FREE, 1.5],
      [WALLET_FREE, '1000000000'],
      [WALLET_FREE, null],
      [WALLET_FREE, 2_000_000_001], // exceeds 2 SOL cap
    ];

    for (const params of invalidParamsCases) {
      const res = await app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'requestAirdrop',
            ...(params !== undefined ? { params } : {}),
          }),
        },
        {},
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe('INVALID_RPC_REQUEST');
    }
    expect(upstreamCalls).toBe(0);

    // Exact 2 SOL cap (2_000_000_000 lamports) is valid
    const maxCapRes = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 2_000_000_000],
        }),
      },
      {},
    );
    expect(maxCapRes.status).toBe(200);
    expect(upstreamCalls).toBe(1);
  });

  it('POST /api/rpc/devnet enforces dedicated airdrop:<clientIp> rate limit across single and batch requests', async () => {
    let now = 2_000_000;
    let upstreamCalls = 0;
    const app = createApp({
      rpcOpts: {
        nowFn: () => now,
        airdropRateLimitMax: 3,
        airdropRateLimitWindowMs: 10_000,
        fetchFn: async (_input, init) => {
          upstreamCalls += 1;
          const parsed = JSON.parse(String(init?.body ?? '{}')) as
            | { id?: number }
            | Array<{ id?: number }>;
          if (Array.isArray(parsed)) {
            return jsonResponse(
              parsed.map((item) => ({ jsonrpc: '2.0', id: item.id ?? 1, result: 'BatchSig' })),
            );
          }
          return jsonResponse({ jsonrpc: '2.0', id: parsed.id ?? 1, result: 'SingleSig' });
        },
      },
    });

    const postAirdrop = (ip: string, count = 1) =>
      app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': ip,
          },
          body: JSON.stringify(
            count === 1
              ? { jsonrpc: '2.0', id: 1, method: 'requestAirdrop', params: [WALLET_FREE, 1_000_000_000] }
              : Array.from({ length: count }, (_, idx) => ({
                  jsonrpc: '2.0',
                  id: idx + 1,
                  method: 'requestAirdrop',
                  params: [WALLET_FREE, 500_000_000],
                })),
          ),
        },
        {},
      );

    // Single requests: 3 succeed, 4th returns 429 without hitting upstream
    expect((await postAirdrop('10.0.0.1')).status).toBe(200);
    expect((await postAirdrop('10.0.0.1')).status).toBe(200);
    expect((await postAirdrop('10.0.0.1')).status).toBe(200);
    const callsAtLimit = upstreamCalls;

    const fourthSingle = await postAirdrop('10.0.0.1');
    expect(fourthSingle.status).toBe(429);
    expect(fourthSingle.headers.get('Retry-After')).toBe('10');
    const fourthJson = (await fourthSingle.json()) as { error: string; retryAfterSeconds: number };
    expect(fourthJson.error).toBe('RATE_LIMITED');
    expect(fourthJson.retryAfterSeconds).toBe(10);
    expect(upstreamCalls).toBe(callsAtLimit);

    // Non-airdrop RPC call from same IP uses separate bucket and still succeeds
    const balanceRes = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.1' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'getBalance', params: [WALLET_FREE] }),
      },
      {},
    );
    expect(balanceRes.status).toBe(200);

    // Batching cannot bypass airdropRateLimitMax: batch of 2 + batch of 2 -> 429 on 2nd batch
    expect((await postAirdrop('10.0.0.2', 2)).status).toBe(200);
    const callsBeforeBatchOverflow = upstreamCalls;
    const batchOverflow = await postAirdrop('10.0.0.2', 2);
    expect(batchOverflow.status).toBe(429);
    expect(((await batchOverflow.json()) as { error: string }).error).toBe('RATE_LIMITED');
    expect(upstreamCalls).toBe(callsBeforeBatchOverflow);

    // Remaining 1 unit for 10.0.0.2 still succeeds (2 + 1 = 3)
    expect((await postAirdrop('10.0.0.2', 1)).status).toBe(200);

    // Single batch exceeding max (4 > 3) on fresh IP is rejected immediately
    const callsBeforeHugeBatch = upstreamCalls;
    const hugeBatch = await postAirdrop('10.0.0.3', 4);
    expect(hugeBatch.status).toBe(429);
    expect(upstreamCalls).toBe(callsBeforeHugeBatch);

    // Window expiry resets airdrop quota
    now += 10_001;
    expect((await postAirdrop('10.0.0.1')).status).toBe(200);
  });

  it('POST /api/rpc/devnet fails over requestAirdrop on -32601/-32600/429 and returns 429 RATE_LIMITED when all upstreams rate-limit', async () => {
    const secretUrl = MOCK_SECRET_DEVNET_URL;
    const attemptedFailover: string[] = [];

    const failoverApp = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          attemptedFailover.push(url);
          if (url === secretUrl) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32601, message: 'Method not found' },
            });
          }
          if (url === 'https://api.devnet.solana.com') {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32600, message: 'Invalid Request' },
            });
          }
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            result: 'AnkrAirdropSig111',
          });
        },
      },
    });

    const failoverRes = await failoverApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(failoverRes.status).toBe(200);
    expect(attemptedFailover).toEqual([
      secretUrl,
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);
    expect(((await failoverRes.json()) as { result: string }).result).toBe('AnkrAirdropSig111');

    // Non-airdrop -32601 still passes through with HTTP 200 without failover
    const nonAirdropAttempted: string[] = [];
    const nonAirdropApp = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          nonAirdropAttempted.push(typeof input === 'string' ? input : input.toString());
          return jsonResponse({
            jsonrpc: '2.0',
            id: 2,
            error: { code: -32601, message: 'Method not found' },
          });
        },
      },
    });
    const nonAirdropRes = await nonAirdropApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'getBalance', params: [WALLET_FREE] }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(nonAirdropRes.status).toBe(200);
    expect(nonAirdropAttempted).toEqual([secretUrl]);
    expect(((await nonAirdropRes.json()) as { error: { code: number } }).error.code).toBe(-32601);

    // All upstreams fail with -32601 + HTTP 429 / JSON-RPC -32000 -> 429 RATE_LIMITED (not 503), no secret leak
    const rateLimitedApp = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url === secretUrl) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32601, message: 'Method not found' },
            });
          }
          if (url === 'https://api.devnet.solana.com') {
            return jsonResponse(
              { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } },
              429,
              { 'Retry-After': '15' },
            );
          }
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            error: { code: -32000, message: 'airdrop request limit reached' },
          });
        },
      },
    });

    const rateLimitedRes = await rateLimitedApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.9' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.headers.get('Retry-After')).toBe('15');
    const rateLimitedText = await rateLimitedRes.text();
    const rateLimitedJson = JSON.parse(rateLimitedText) as {
      error: string;
      retryAfterSeconds: number;
    };
    expect(rateLimitedJson.error).toBe('RATE_LIMITED');
    expect(rateLimitedJson.retryAfterSeconds).toBe(15);
    expect(rateLimitedText).not.toContain('mock-super-secret-123');
    expect(rateLimitedText).not.toContain('helius');

    // All upstreams fail with non-rate-limit errors -> 503 RPC_UNAVAILABLE without leaking secrets
    const deadApp = createApp({
      rpcOpts: {
        fetchFn: async () => new Response('upstream error', { status: 502 }),
      },
    });
    const deadRes = await deadApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.10' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(deadRes.status).toBe(503);
    const deadText = await deadRes.text();
    expect((JSON.parse(deadText) as { error: string }).error).toBe('RPC_UNAVAILABLE');
    expect(deadText).not.toContain('mock-super-secret-123');
    expect(deadText).not.toContain('helius');
  });

  it('POST /api/rpc/* supports valid JSON-RPC batch arrays and rejects malformed bodies with 400 INVALID_RPC_REQUEST', async () => {
    const app = createApp({
      rpcOpts: {
        fetchFn: async (_input, init) => {
          const batch = JSON.parse(String(init?.body ?? '[]')) as Array<{ id: number; method: string }>;
          return jsonResponse(
            batch.map((item) => ({
              jsonrpc: '2.0',
              id: item.id,
              result: { method: item.method },
            })),
          );
        },
      },
    });

    const invalidBodies = ['', '{bad json', 'null', '{}', '[]', JSON.stringify({ jsonrpc: '1.0', method: 'getBalance' }), JSON.stringify([{ method: '' }])];
    for (const rawBody of invalidBodies) {
      const res = await app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: rawBody,
        },
        {},
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe('INVALID_RPC_REQUEST');
    }

    const validBatch = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] },
          { jsonrpc: '2.0', id: 2, method: 'getBalance', params: [WALLET_FREE] },
        ]),
      },
      {},
    );
    expect(validBatch.status).toBe(200);
    const batchJson = (await validBatch.json()) as Array<{ id: number; result: { method: string } }>;
    expect(batchJson).toHaveLength(2);
    expect(batchJson[0].result.method).toBe('getLatestBlockhash');
    expect(batchJson[1].result.method).toBe('getBalance');
  });

  it('POST /api/rpc/devnet fails over across configured -> api.devnet -> ankr and never leaks secret URLs on 503', async () => {
    const attempted: string[] = [];
    const secretUrl = MOCK_SECRET_DEVNET_URL;

    const failoverApp = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          attempted.push(url);
          if (url === secretUrl) {
            return jsonResponse({ error: 'rate limited' }, 429);
          }
          if (url === 'https://api.devnet.solana.com') {
            throw new Error('network timeout');
          }
          if (url === 'https://rpc.ankr.com/solana_devnet') {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              result: { value: { blockhash: 'DevnetBlockhash111', lastValidBlockHeight: 999 } },
            });
          }
          return jsonResponse({}, 500);
        },
      },
    });

    const okRes = await failoverApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(okRes.status).toBe(200);
    expect(attempted).toEqual([
      secretUrl,
      'https://api.devnet.solana.com',
      'https://rpc.ankr.com/solana_devnet',
    ]);
    const okJson = (await okRes.json()) as { result: { value: { blockhash: string } } };
    expect(okJson.result.value.blockhash).toBe('DevnetBlockhash111');

    // All upstreams failing -> 503 RPC_UNAVAILABLE without leaking secret URL or API key
    const deadApp = createApp({
      rpcOpts: {
        fetchFn: async () => new Response('not-json', { status: 502 }),
      },
    });
    const failRes = await deadApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] }),
      },
      { SOLANA_DEVNET_RPC_URL: secretUrl },
    );
    expect(failRes.status).toBe(503);
    const failText = await failRes.text();
    const failJson = JSON.parse(failText) as { error: string };
    expect(failJson.error).toBe('RPC_UNAVAILABLE');
    expect(failText).not.toContain('mock-super-secret-123');
    expect(failText).not.toContain('helius');
  });

  it('POST /api/rpc/devnet retries next upstream on HTTP 200 JSON-RPC auth error (-32000) while passing through -32602', async () => {
    const attempted: string[] = [];
    const app = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          attempted.push(url);
          if (url === MOCK_AUTH_DEVNET_URL) {
            return jsonResponse({
              jsonrpc: '2.0',
              error: {
                code: -32000,
                message: 'Unauthorized: You must authenticate your request with an API key',
              },
              id: null,
            });
          }
          if (url === 'https://api.devnet.solana.com') {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              result: { value: { blockhash: 'FallbackDevnetHash', lastValidBlockHeight: 777 } },
            });
          }
          return jsonResponse({}, 500);
        },
      },
    });

    const retryRes = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] }),
      },
      { SOLANA_MAINNET_RPC_URL: MOCK_AUTH_MAINNET_URL },
    );
    expect(retryRes.status).toBe(200);
    expect(attempted).toEqual([
      MOCK_AUTH_DEVNET_URL,
      'https://api.devnet.solana.com',
    ]);
    const retryJson = (await retryRes.json()) as { result: { value: { blockhash: string } } };
    expect(retryJson.result.value.blockhash).toBe('FallbackDevnetHash');

    // Normal JSON-RPC -32602 invalid params must pass through with HTTP 200 without failover
    const invalidParamsAttempted: string[] = [];
    const invalidParamsApp = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          invalidParamsAttempted.push(typeof input === 'string' ? input : input.toString());
          return jsonResponse({
            jsonrpc: '2.0',
            id: 9,
            error: { code: -32602, message: 'Invalid params: invalid base58 pubkey' },
          });
        },
      },
    });
    const invalidParamsRes = await invalidParamsApp.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'getBalance', params: ['bad'] }),
      },
      {},
    );
    expect(invalidParamsRes.status).toBe(200);
    expect(invalidParamsAttempted).toEqual(['https://api.devnet.solana.com']);
    const invalidParamsJson = (await invalidParamsRes.json()) as { error: { code: number } };
    expect(invalidParamsJson.error.code).toBe(-32602);
  });

  it('POST /api/rpc/mainnet relays with primary -> public fallback and passes through JSON-RPC errors with 200', async () => {
    const attempted: string[] = [];
    const primaryUrl = MOCK_PRIMARY_MAINNET_URL;

    const app = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          attempted.push(url);
          if (url === primaryUrl) {
            return jsonResponse({ error: 'upstream error' }, 503);
          }
          return jsonResponse({
            jsonrpc: '2.0',
            id: 42,
            error: { code: -32002, message: 'Transaction simulation failed' },
          });
        },
      },
    });

    const res = await app.request(
      'http://localhost/api/rpc/mainnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'simulateTransaction', params: ['abc'] }),
      },
      { SOLANA_MAINNET_RPC_URL: primaryUrl },
    );

    expect(res.status).toBe(200);
    expect(attempted).toEqual([primaryUrl, 'https://api.mainnet-beta.solana.com']);
    const json = (await res.json()) as { id: number; error: { code: number } };
    expect(json.id).toBe(42);
    expect(json.error.code).toBe(-32002);
  });

  it('POST /api/rpc/* enforces per-IP rate limiting (429 + Retry-After) and resets after window expires', async () => {
    let now = 1_000_000;
    const app = createApp({
      rpcOpts: {
        nowFn: () => now,
        rateLimitMax: 2,
        rateLimitWindowMs: 10_000,
        fetchFn: async () => jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 42 } }),
      },
    });

    const makeReq = (ip: string) =>
      app.request(
        'http://localhost/api/rpc/devnet',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': ip,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [WALLET_FREE] }),
        },
        {},
      );

    expect((await makeReq('1.2.3.4')).status).toBe(200);
    expect((await makeReq('1.2.3.4')).status).toBe(200);

    const limited = await makeReq('1.2.3.4');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('10');
    const limitedJson = (await limited.json()) as { error: string; retryAfterSeconds: number };
    expect(limitedJson.error).toBe('RATE_LIMITED');
    expect(limitedJson.retryAfterSeconds).toBe(10);

    // Different IP is unaffected
    expect((await makeReq('5.6.7.8')).status).toBe(200);

    // After window expires, pruned bucket allows requests again
    now += 10_001;
    expect((await makeReq('1.2.3.4')).status).toBe(200);
  });

  it('POST /api/rpc/devnet derives Helius Devnet URL from mainnet Helius api-key and classifies -32603/429 faucet busy as RATE_LIMITED without key leaks', async () => {
    const attempted: string[] = [];
    const mainnetHelius = 'https://rpc.helius-custom.example.com/?api-key=mock-helius-key-999';
    const expectedDerivedDevnet = 'https://devnet.helius-rpc.com/?api-key=mock-helius-key-999';

    const app = createApp({
      rpcOpts: {
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          attempted.push(url);
          if (url === expectedDerivedDevnet) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32603, message: 'Internal error' },
            });
          }
          if (url === 'https://api.devnet.solana.com') {
            return jsonResponse({ error: 'faucet busy try again' }, 429, { 'Retry-After': '12' });
          }
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            error: { code: -32000, message: 'airdrop limit reached' },
          });
        },
      },
    });

    const res = await app.request(
      'http://localhost/api/rpc/devnet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.44' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'requestAirdrop',
          params: [WALLET_FREE, 1_000_000_000],
        }),
      },
      { SOLANA_MAINNET_RPC_URL: mainnetHelius },
    );

    expect(res.status).toBe(429);
    expect(attempted[0]).toBe(expectedDerivedDevnet);
    const text = await res.text();
    const json = JSON.parse(text) as { error: string; message: string; retryAfterSeconds: number };
    expect(json.error).toBe('RATE_LIMITED');
    expect(json.message).toContain('Devnet faucet is temporarily busy');
    expect(json.retryAfterSeconds).toBe(12);
    expect(text).not.toContain('mock-helius-key-999');
  });

  it('OPTIONS /api/rpc/devnet includes CORS headers', async () => {
    const app = createApp();
    const res = await app.request(
      'http://localhost/api/rpc/devnet',
      { method: 'OPTIONS', headers: { Origin: 'https://tapcheck.app' } },
      {},
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('GET /api/tokens/search validates query, returns sorted Solana tokens, and enforces rate limit', async () => {
    clearRateLimitMemoryStore();
    const app = createApp({
      hindsightOpts: {
        nowFn: () => 1_700_000_000_000,
        rateLimitMax: 2,
        rateLimitWindowSec: 60,
      },
      coingeckoOpts: {
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/search/pools')) {
            return jsonResponse({
              data: [
                {
                  id: 'solana_jup',
                  type: 'pool',
                  attributes: {
                    name: 'JUP / SOL',
                    base_token_price_usd: '0.85',
                    reserve_in_usd: '3200000',
                  },
                  relationships: {
                    base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                  },
                },
              ],
            });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const bad = await app.request('http://localhost/api/tokens/search?q=   ', {}, {});
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('INVALID_QUERY');

    const ok = await app.request(
      'http://localhost/api/tokens/search?q=jup',
      { headers: { 'CF-Connecting-IP': '203.0.113.5' } },
      {},
    );
    expect(ok.status).toBe(200);
    const parsed = TokenSearchResponseSchema.parse(await ok.json());
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].mint).toBe(SAMPLE_MINTS.JUP);

    const ok2 = await app.request(
      'http://localhost/api/tokens/search?q=jup',
      { headers: { 'CF-Connecting-IP': '203.0.113.5' } },
      {},
    );
    expect(ok2.status).toBe(200);

    const blocked = await app.request(
      'http://localhost/api/tokens/search?q=sol',
      { headers: { 'CF-Connecting-IP': '203.0.113.5' } },
      {},
    );
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: string }).error).toBe('RATE_LIMITED');
  });

  it('cacheSet, cacheSetWithStale, and enforceKvIpRateLimit perform 0 TAPCHECK_KV puts/gets (uses caches.default + isolate memory)', async () => {
    const baseKv = createMockKv();
    let kvGets = 0;
    let kvPuts = 0;
    let kvDeletes = 0;
    const countedKv: KVNamespace = {
      ...baseKv,
      async get(key: string, type?: any) {
        kvGets += 1;
        return baseKv.get(key, type);
      },
      async put(key: string, value: any, opts?: any) {
        kvPuts += 1;
        return baseKv.put(key, value, opts);
      },
      async delete(key: string) {
        kvDeletes += 1;
        return baseKv.delete(key);
      },
    } as unknown as KVNamespace;

    const edgeStore = new Map<string, Response>();
    let edgePuts = 0;
    let edgeMatches = 0;
    let edgeDeletes = 0;
    const originalCaches = (globalThis as { caches?: unknown }).caches;
    (globalThis as { caches?: unknown }).caches = {
      default: {
        async match(req: Request | string) {
          edgeMatches += 1;
          const k = typeof req === 'string' ? req : req.url;
          const hit = edgeStore.get(k);
          return hit ? hit.clone() : undefined;
        },
        async put(req: Request | string, res: Response) {
          edgePuts += 1;
          const k = typeof req === 'string' ? req : req.url;
          edgeStore.set(k, res.clone());
        },
        async delete(req: Request | string) {
          edgeDeletes += 1;
          const k = typeof req === 'string' ? req : req.url;
          return edgeStore.delete(k);
        },
      },
    };

    try {
      const nowMs = 1_700_000_000_000;
      await cacheSet('ephemeral:audit:SOL', { price: 150 }, 60, countedKv, nowMs);
      await cacheSetWithStale('ephemeral:search:jup', { items: ['JUP'] }, 60, countedKv, nowMs, 300);

      // Clear isolate memory only (keep edgeStore) to verify caches.default read path works without KV
      clearMemoryCache();
      const fromEdge = await cacheGet<{ price: number }>('ephemeral:audit:SOL', countedKv, nowMs + 1000);
      expect(fromEdge).toEqual({ price: 150 });
      const staleFromEdge = await cacheGetStale<{ items: string[] }>(
        'ephemeral:search:jup',
        countedKv,
        nowMs + 120_000,
      );
      expect(staleFromEdge).toEqual({ items: ['JUP'] });

      await cacheDelete('ephemeral:audit:SOL', countedKv);
      clearMemoryCache();
      expect(await cacheGet('ephemeral:audit:SOL', countedKv, nowMs + 1000)).toBeNull();

      for (let i = 0; i < 3; i += 1) {
        await enforceKvIpRateLimit('search', '198.51.100.7', countedKv, {
          nowMs,
          maxRequests: 5,
          windowSec: 60,
        });
      }

      const app = createApp({
        hindsightOpts: { nowFn: () => nowMs, rateLimitMax: 5, rateLimitWindowSec: 60 },
        coingeckoOpts: {
          sleepFn: async () => undefined,
          fetchFn: async () => jsonResponse({ data: [] }),
        },
      });
      const searchRes = await app.request(
        'http://localhost/api/tokens/search?q=bonk',
        { headers: { 'CF-Connecting-IP': '198.51.100.8' } },
        { TAPCHECK_KV: countedKv },
      );
      expect(searchRes.status).toBe(200);

      expect(edgePuts).toBeGreaterThanOrEqual(3);
      expect(edgeMatches).toBeGreaterThanOrEqual(2);
      expect(edgeDeletes).toBe(1);
      expect(kvGets).toBe(0);
      expect(kvPuts).toBe(0);
      expect(kvDeletes).toBe(0);
    } finally {
      if (originalCaches === undefined) {
        delete (globalThis as { caches?: unknown }).caches;
      } else {
        (globalThis as { caches?: unknown }).caches = originalCaches;
      }
    }
  });

  it('CORS preflight includes X-Alert-Token in Access-Control-Allow-Headers', async () => {
    const app = createApp();
    const res = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://hindsight.tapcheck-proxy.workers.dev',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, X-Alert-Token',
        },
      },
      {},
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const allowHeaders = res.headers.get('Access-Control-Allow-Headers') ?? '';
    expect(allowHeaders).toContain('X-Alert-Token');
    expect(allowHeaders).toContain('Authorization');
    expect(allowHeaders).toContain('Content-Type');
  });

  it('rejects anonymous X-Alert-Token TOFU hijacking on wallet buckets and requires SIWS session token after verify', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
    const verifiedWallet = getBase58Decoder().decode(rawPub);

    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      ALLOWED_DEV_SGT_WALLETS: WALLET_PRO,
    };
    const app = createApp({
      seekerOpts: {
        getSgtMintsFn: async () => [],
        getSkrBalanceFn: async () => 0,
      },
    });

    // 1. Anonymous X-Alert-Token TOFU on dev-allowlisted wallet or SAMPLE_MINTS.SOL MUST fail 403
    const hijackPro = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': 'attacker-token' },
        body: JSON.stringify({
          walletAddress: WALLET_PRO,
          mint: SAMPLE_MINTS.JUP,
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.0,
        }),
      },
      env,
    );
    expect(hijackPro.status).toBe(403);
    expect(((await hijackPro.json()) as { error: string }).error).toBe('FORBIDDEN');

    const hijackSolMint = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': 'attacker-token' },
        body: JSON.stringify({
          walletAddress: SAMPLE_MINTS.SOL,
          mint: SAMPLE_MINTS.JUP,
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.0,
        }),
      },
      env,
    );
    expect(hijackSolMint.status).toBe(403);

    // 2. Even if an attacker pre-squatted a wallet bucket via alert_auth before SIWS, SIWS verification reclaims it
    await kv.put(`alert_auth:${verifiedWallet}`, 'a'.repeat(64));

    const nonceRes = await app.request('http://localhost/api/seeker/nonce', { method: 'POST' }, env);
    expect(nonceRes.status).toBe(200);
    const issued = (await nonceRes.json()) as {
      nonce: string;
      domain: string;
      uri: string;
      statement: string;
      version: string;
      chainId: string;
      issuedAt: string;
      expirationTime: string;
    };
    const signedMessage = createSignInMessage({ ...issued, address: verifiedWallet });
    const sigBuf = ed25519Sign(null, Buffer.from(signedMessage), privateKey);

    const verifyRes = await app.request(
      'http://localhost/api/seeker/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: verifiedWallet,
          nonce: issued.nonce,
          signature: Array.from(new Uint8Array(sigBuf)),
          signedMessage: Array.from(signedMessage),
        }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as { verified: boolean; alertSessionToken?: string };
    expect(verifyJson.verified).toBe(true);
    expect(typeof verifyJson.alertSessionToken).toBe('string');
    const sessionToken = verifyJson.alertSessionToken!;

    // 3. Unauthenticated and arbitrary X-Alert-Token requests on verified wallet bucket are rejected
    const unauthList = await app.request(
      `http://localhost/api/alerts?wallet=${verifiedWallet}`,
      {},
      env,
    );
    expect(unauthList.status).toBe(401);

    const bogusCreate = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': 'bogus-guest-token' },
        body: JSON.stringify({
          walletAddress: verifiedWallet,
          mint: SAMPLE_MINTS.JUP,
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.5,
        }),
      },
      env,
    );
    expect(bogusCreate.status).toBe(403);

    // 4. SIWS-verified session token succeeds across POST, GET, push-token, DELETE
    const createOk = await app.request(
      'http://localhost/api/alerts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': sessionToken },
        body: JSON.stringify({
          walletAddress: verifiedWallet,
          mint: SAMPLE_MINTS.JUP,
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.5,
        }),
      },
      env,
    );
    expect(createOk.status).toBe(201);
    const createdRuleId = ((await createOk.json()) as { rule: { id: string } }).rule.id;

    const pushOk = await app.request(
      'http://localhost/api/alerts/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alert-Token': sessionToken },
        body: JSON.stringify({
          walletAddress: verifiedWallet,
          expoPushToken: 'ExponentPushToken[siws-verified]',
        }),
      },
      env,
    );
    expect(pushOk.status).toBe(200);

    const listOk = await app.request(
      `http://localhost/api/alerts?wallet=${verifiedWallet}`,
      { headers: { Authorization: `Bearer ${sessionToken}` } },
      env,
    );
    expect(listOk.status).toBe(200);
    expect(((await listOk.json()) as { rules: unknown[] }).rules).toHaveLength(1);

    const delOk = await app.request(
      `http://localhost/api/alerts/${createdRuleId}?wallet=${verifiedWallet}`,
      { method: 'DELETE', headers: { 'X-Alert-Token': sessionToken } },
      env,
    );
    expect(delOk.status).toBe(200);
  });

  it('GET /api/opportunities returns ranked opportunities with Cache-Control headers', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    await cacheSet(
      'opportunities:solana:v1',
      {
        updatedAt: '2026-12-12T12:00:00.000Z',
        cached: false,
        items: [
          {
            mint: SAMPLE_MINTS.SOL,
            symbol: 'SOL',
            name: 'Solana',
            imageUrl: null,
            priceUsd: 185,
            priceChange24hPct: 4.5,
            verdict: 'BUY',
            verdictLabel: 'BUY',
            confidencePct: 74,
            rewardRiskRatio: 1.5,
            estTradingCostPct: 0.12,
            thesisSentence: 'SOL holds a constructive upside edge.',
            cachedAt: '2026-12-12T12:00:00.000Z',
            stale: false,
          },
        ],
      },
      180,
      kv,
    );

    const app = createApp();
    const res = await app.request('http://localhost/api/opportunities', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=60, stale-while-revalidate=180',
    );
    const json = (await res.json()) as {
      updatedAt: string;
      cached: boolean;
      items: Array<{ symbol: string; verdict: string; verdictLabel: string }>;
    };
    expect(json.cached).toBe(true);
    expect(json.items).toHaveLength(1);
    expect(json.items[0]).toMatchObject({
      symbol: 'SOL',
      verdict: 'BUY',
      verdictLabel: 'BUY',
    });
  });
});
