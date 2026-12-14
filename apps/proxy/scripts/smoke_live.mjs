#!/usr/bin/env node
/**
 * Live end-to-end HTTP smoke check against the deployed Hindsight Cloudflare Worker API & Web URLs.
 * Usage:
 *   node apps/proxy/scripts/smoke_live.mjs [<PUBLIC_API_URL>] [--web-url <WEB_URL>] [--skip-web] [--train-only]
 *   PROXY_BASE_URL=http://127.0.0.1:8799 node apps/proxy/scripts/smoke_live.mjs --train-only
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encodeBase58(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  const digits = [0];
  for (let i = zeros; i < bytes.length; i += 1) {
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
  let out = '1'.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]];
  }
  return out;
}

const DEFAULT_API_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev';
const DEFAULT_WEB_URL = 'https://hindsight.tapcheck-proxy.workers.dev';

function parseCliArgs(argv) {
  let apiUrl = process.env.PROXY_BASE_URL || process.env.TAPCHECK_PROXY_URL || DEFAULT_API_URL;
  let webUrl = process.env.HINDSIGHT_WEB_URL || DEFAULT_WEB_URL;
  let skipWeb = false;
  let trainOnly = false;
  let sawPositionalApi = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-web' || arg === '--no-web') {
      skipWeb = true;
    } else if (arg === '--train-only') {
      trainOnly = true;
      skipWeb = true;
    } else if (arg === '--api-url' && argv[i + 1]) {
      apiUrl = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--api-url=')) {
      apiUrl = arg.slice('--api-url='.length);
    } else if (arg === '--web-url' && argv[i + 1]) {
      webUrl = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--web-url=')) {
      webUrl = arg.slice('--web-url='.length);
    } else if (!arg.startsWith('-') && !sawPositionalApi) {
      apiUrl = arg;
      sawPositionalApi = true;
    }
  }

  return {
    baseUrl: apiUrl.replace(/\/+$/, ''),
    webUrl: webUrl.replace(/\/+$/, ''),
    skipWeb,
    trainOnly,
  };
}

const { baseUrl, webUrl, skipWeb, trainOnly } = parseCliArgs(process.argv.slice(2));
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const MNGO_MINT = 'MangoCzJ36AjZyKwVj3VnYU4GTonjfVEnJmvvWaxLac';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const TEST_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const TRIAGE_WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY';

async function fetchRaw(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(25000),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

async function fetchJson(path, init = {}) {
  const url = `${baseUrl}${path}`;
  const { status, headers, text } = await fetchRaw(url, init);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response from ${url} (HTTP ${status}): ${text.slice(0, 200)}`);
  }
  return { status, headers, json };
}

async function runTrainSmokeChecks() {
  // 1. CORS preflight on /api/train/session/start
  const preflight = await fetchRaw(`${baseUrl}/api/train/session/start`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://hindsight.tapcheck-proxy.workers.dev',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type, Authorization, X-Alert-Token',
    },
  });
  assert.ok(
    preflight.status === 204 || preflight.status === 200,
    `OPTIONS /api/train/session/start must return 204 or 200, got ${preflight.status}`,
  );
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    '*',
    'Train CORS preflight must allow origin *',
  );
  const allowHeaders = (preflight.headers.get('access-control-allow-headers') || '').toLowerCase();
  for (const h of ['content-type', 'authorization', 'x-alert-token']) {
    assert.ok(
      allowHeaders.includes(h),
      `Train CORS preflight must allow header ${h}, got "${allowHeaders}"`,
    );
  }

  // 2. Start Train session
  const trainOwnerId = encodeBase58(randomBytes(32));
  const trainAuthToken = randomBytes(32).toString('hex');
  const trainStart = await fetchJson('/api/train/session/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alert-Token': trainAuthToken,
    },
    body: JSON.stringify({ ownerId: trainOwnerId, timeframe: '1h' }),
  });
  if (trainStart.status === 404) {
    throw new Error(
      `Deployed Worker at ${baseUrl} returned 404 on POST /api/train/session/start (${trainStart.json?.message || 'NOT_FOUND'}). Deploy the updated apps/proxy Worker via wrangler deploy.`,
    );
  }
  assert.equal(trainStart.status, 201, 'POST /api/train/session/start must return 201');
  assert.ok(typeof trainStart.json?.sessionId === 'string' && trainStart.json.sessionId.length > 0);
  assert.ok(typeof trainStart.json?.stepToken === 'string' && trainStart.json.stepToken.length > 0);
  assert.equal(trainStart.json?.timeframe, '1h');
  assert.ok(
    typeof trainStart.json?.remainingInSegment === 'number' && trainStart.json.remainingInSegment > 0,
    'Train start must return remainingInSegment > 0',
  );
  assert.ok(
    Array.isArray(trainStart.json?.visibleCandles) && trainStart.json.visibleCandles.length >= 20,
    'Train start must return >= 20 visibleCandles',
  );
  assert.equal('candles' in trainStart.json, false, 'Train start must never expose full candles');
  assert.equal(
    'upcomingDirections' in trainStart.json,
    false,
    'Train start must never expose upcomingDirections',
  );
  for (let i = 1; i < trainStart.json.visibleCandles.length; i += 1) {
    assert.ok(
      trainStart.json.visibleCandles[i].timestamp > trainStart.json.visibleCandles[i - 1].timestamp,
      'visibleCandles timestamps must be strictly ascending',
    );
  }

  // 3. Unauthenticated /api/train/stats for bound owner -> 401
  const unauthTrainStats = await fetchJson(`/api/train/stats?ownerId=${trainOwnerId}`);
  assert.equal(
    unauthTrainStats.status,
    401,
    'GET /api/train/stats for bound owner without X-Alert-Token must return 401',
  );

  // 4. Multi-step gameplay loop (4 consecutive predictions: UP, DOWN, UP, DOWN) + idempotency & status check
  const directions = ['UP', 'DOWN', 'UP', 'DOWN'];
  let currentStepToken = trainStart.json.stepToken;
  let prevLastVisibleTs =
    trainStart.json.visibleCandles[trainStart.json.visibleCandles.length - 1].timestamp;
  let lastPredictStats = null;
  let firstPredictionRequestId = null;
  let firstPredictionResult = null;

  for (let idx = 0; idx < directions.length; idx += 1) {
    const dir = directions[idx];
    const predictionRequestId = `smoke-${trainStart.json.sessionId}-step-${idx}`;
    if (idx === 0) {
      firstPredictionRequestId = predictionRequestId;
    }
    const pred = await fetchJson('/api/train/session/predict', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Token': trainAuthToken,
      },
      body: JSON.stringify({
        sessionId: trainStart.json.sessionId,
        stepToken: currentStepToken,
        direction: dir,
        ownerId: trainOwnerId,
        predictionRequestId,
      }),
    });
    assert.equal(pred.status, 200, `POST /api/train/session/predict step ${idx + 1} must return 200`);
    assert.equal('candles' in pred.json, false, 'Predict response must never expose full candles');
    assert.equal(
      'upcomingDirections' in pred.json,
      false,
      'Predict response must never expose upcomingDirections',
    );
    assert.ok(
      pred.json.revealedCandle?.timestamp > prevLastVisibleTs,
      `revealedCandle timestamp must follow previous visible candle on step ${idx + 1}`,
    );
    assert.ok(
      Array.isArray(pred.json.visibleCandles) &&
        pred.json.visibleCandles.some((c) => c.timestamp === pred.json.revealedCandle.timestamp),
      `visibleCandles must advance to include revealedCandle on step ${idx + 1}`,
    );
    assert.equal(pred.json.stats?.totalPredictions, idx + 1);
    for (const metric of ['score', 'combo', 'multiplier', 'accuracyPct']) {
      assert.ok(
        typeof pred.json.stats?.[metric] === 'number' && Number.isFinite(pred.json.stats[metric]),
        `stats.${metric} must be finite on step ${idx + 1}`,
      );
    }
    assert.ok(
      typeof pred.json.nextStepToken === 'string' && pred.json.nextStepToken.length > 0,
      `nextStepToken must be returned on step ${idx + 1}`,
    );
    if (idx === 0) {
      firstPredictionResult = pred.json;
      // Verify safe idempotent retry with identical predictionRequestId returns 200 without double-scoring
      const idempRetry = await fetchJson('/api/train/session/predict', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': trainAuthToken,
        },
        body: JSON.stringify({
          sessionId: trainStart.json.sessionId,
          stepToken: currentStepToken,
          direction: dir,
          ownerId: trainOwnerId,
          predictionRequestId,
        }),
      });
      assert.equal(idempRetry.status, 200, 'Idempotent retry must return 200');
      assert.equal(idempRetry.json?.idempotentReplay, true);
      assert.equal(idempRetry.json?.stats?.score, pred.json.stats.score);
      assert.equal(idempRetry.json?.nextStepToken, pred.json.nextStepToken);
    }
    prevLastVisibleTs =
      pred.json.visibleCandles[pred.json.visibleCandles.length - 1].timestamp;
    currentStepToken = pred.json.nextStepToken;
    lastPredictStats = pred.json.stats;
  }

  // 4b. Session status recovery check for completed request
  const trainStatus = await fetchJson('/api/train/session/status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alert-Token': trainAuthToken,
    },
    body: JSON.stringify({
      sessionId: trainStart.json.sessionId,
      ownerId: trainOwnerId,
      predictionRequestId: firstPredictionRequestId,
    }),
  });
  assert.equal(trainStatus.status, 200, 'POST /api/train/session/status must return 200');
  assert.equal(trainStatus.json?.requestStatus, 'completed');
  assert.equal(trainStatus.json?.stepToken, currentStepToken);
  assert.equal(trainStatus.json?.predictionResult?.stats?.score, firstPredictionResult?.stats?.score);

  // 5. Duplicate stepToken replay with a different request -> 409
  const trainReplay = await fetchJson('/api/train/session/predict', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alert-Token': trainAuthToken,
    },
    body: JSON.stringify({
      sessionId: trainStart.json.sessionId,
      stepToken: trainStart.json.stepToken,
      direction: 'UP',
      ownerId: trainOwnerId,
      predictionRequestId: `smoke-${trainStart.json.sessionId}-dup-check`,
    }),
  });
  assert.equal(trainReplay.status, 409, 'Replayed stepToken must return 409');
  assert.equal(trainReplay.json?.error, 'DUPLICATE_PREDICTION');

  // 6. Invalid timeframe -> 400 INVALID_TIMEFRAME
  const invalidTf = await fetchJson('/api/train/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeframe: '2m' }),
  });
  assert.equal(invalidTf.status, 400, 'Invalid timeframe must return 400');
  assert.equal(invalidTf.json?.error, 'INVALID_TIMEFRAME');

  // 7. Invalid/malformed asset -> 400 INVALID_ASSET
  const invalidAsset = await fetchJson('/api/train/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeframe: '1h', asset: 'SOL; DROP TABLE' }),
  });
  assert.equal(invalidAsset.status, 400, 'Malformed asset filter must return 400');
  assert.equal(invalidAsset.json?.error, 'INVALID_ASSET');

  // 8. End session -> 200
  const trainEnd = await fetchJson('/api/train/session/end', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alert-Token': trainAuthToken,
    },
    body: JSON.stringify({
      sessionId: trainStart.json.sessionId,
      ownerId: trainOwnerId,
    }),
  });
  assert.equal(trainEnd.status, 200, 'POST /api/train/session/end must return 200');
  assert.equal(trainEnd.json?.totalPredictions, directions.length);
  assert.equal(trainEnd.json?.totalScore, lastPredictStats?.score);

  // 9. Authenticated /api/train/stats -> 200
  const trainStats = await fetchJson(`/api/train/stats?ownerId=${trainOwnerId}`, {
    headers: { 'X-Alert-Token': trainAuthToken },
  });
  assert.equal(trainStats.status, 200, 'GET /api/train/stats with X-Alert-Token must return 200');
  assert.equal(trainStats.json?.sessionsCompleted, 1);
  assert.equal(trainStats.json?.lifetimePredictions, directions.length);

  // 10. Pool status -> 200, zero candle leak
  const trainPoolStatus = await fetchJson('/api/train/pool/status');
  assert.equal(trainPoolStatus.status, 200, 'GET /api/train/pool/status must return 200');
  assert.equal(trainPoolStatus.json?.ok, true);
  assert.ok(
    Array.isArray(trainPoolStatus.json?.supportedTimeframes) &&
      ['5m', '15m', '1h', '1d'].every((tf) =>
        trainPoolStatus.json.supportedTimeframes.includes(tf),
      ),
    'Pool status must list 5m, 15m, 1h, and 1d supportedTimeframes',
  );
  assert.ok(
    ['5m', '15m', '1h', '1d'].every(
      (tf) => (trainPoolStatus.json?.pools?.[tf]?.segmentCount ?? 0) > 0,
    ),
    'Pool status must show populated 5m, 15m, 1h, and 1d segments',
  );
  assert.equal('candles' in trainPoolStatus.json, false, 'Pool status must never expose candles');
  console.log(
    `  [PASS] /api/train/* lifecycle -> asset=${trainStart.json.asset.symbol}, steps=${directions.length}, score=${lastPredictStats?.score}, 5m=${trainPoolStatus.json.pools['5m'].segmentCount}, 15m=${trainPoolStatus.json.pools['15m'].segmentCount}, 1h=${trainPoolStatus.json.pools['1h'].segmentCount}, 1d=${trainPoolStatus.json.pools['1d'].segmentCount}, duplicate_409=verified`,
  );
}

async function main() {
  console.log(
    `Running Hindsight ${trainOnly ? 'Train-only' : 'live'} smoke check against API: ${baseUrl}${skipWeb ? ' (web probe skipped)' : ` | Web: ${webUrl}`}`,
  );

  // 1. Health
  const health = await fetchJson('/health');
  assert.equal(health.status, 200, 'GET /health must return 200');
  assert.equal(health.json.ok, true);
  assert.equal(health.json.service, 'tapcheck-proxy');
  assert.equal(
    health.json.trainRoutesAvailable,
    true,
    'GET /health must advertise trainRoutesAvailable: true',
  );
  assert.ok(
    Array.isArray(health.json.supportedTrainTimeframes) &&
      health.json.supportedTrainTimeframes.includes('1h') &&
      health.json.supportedTrainTimeframes.includes('1d'),
    'GET /health must list supportedTrainTimeframes ["1h", "1d"]',
  );
  if (!trainOnly) {
    assert.equal(health.json.coingeckoMode, 'pro_analyst', 'Worker must run in pro_analyst mode');
    assert.equal(health.json.mainnetRpcConfigured, true, 'SOLANA_MAINNET_RPC_URL must be configured');
    assert.equal(health.json.kvBound, true, 'TAPCHECK_KV must be bound on live Worker');
  }
  console.log(
    `  [PASS] GET /health -> version=${health.json.version}, trainRoutesAvailable=${health.json.trainRoutesAvailable}, mode=${health.json.coingeckoMode}, rpc=${health.json.mainnetRpcConfigured}, kvBound=${health.json.kvBound}`,
  );

  if (trainOnly) {
    await runTrainSmokeChecks();
    console.log('ALL TRAIN-ONLY SMOKE CHECKS PASSED.');
    return;
  }

  // 2. Token Audit (JUP) — full Analyst Pro + Mainnet RPC + Exit Reality
  const jupAudit = await fetchJson(`/api/token/${JUP_MINT}/audit`);
  assert.equal(jupAudit.status, 200, 'GET /api/token/JUP/audit must return 200');
  assert.equal(jupAudit.json.found, true);
  assert.equal(jupAudit.json.pooled, true);
  assert.ok(jupAudit.json.primaryPool?.reserveUsd > 0, 'JUP primaryPool reserveUsd should be > 0');
  assert.equal(jupAudit.json.topHolders?.available, true, 'JUP topHolders must be available in pro_analyst');
  assert.equal(jupAudit.json.holdersChart?.available, true, 'JUP holdersChart must be available in pro_analyst');
  assert.equal(jupAudit.json.ohlcvHourly?.available, true, 'JUP ohlcvHourly.available must be true');
  assert.ok(
    (jupAudit.json.ohlcvHourly?.candles?.length ?? 0) >= 6,
    `JUP should include >= 6 hourly OHLCV candles, got ${jupAudit.json.ohlcvHourly?.candles?.length ?? 0}`,
  );
  assert.ok(jupAudit.json.recentTrades?.trades?.length > 0, 'JUP should include recent trades');
  assert.equal(jupAudit.json.exitReality?.available, true, 'JUP exitReality must be available');
  assert.ok(jupAudit.json.riskScore.totalScore >= 65, `JUP score must be >= 65, got ${jupAudit.json.riskScore.totalScore}`);
  assert.ok(['SAFE', 'WARN'].includes(jupAudit.json.riskScore.overallStatus), `JUP overallStatus must be SAFE or WARN, got ${jupAudit.json.riskScore.overallStatus}`);
  console.log(
    `  [PASS] GET /api/token/JUP/audit -> score=${jupAudit.json.riskScore.totalScore} (${jupAudit.json.riskScore.overallStatus}), top10=${jupAudit.json.topHolders.top10Pct}%, ohlcv=${jupAudit.json.ohlcvHourly.candles.length}, trades=${jupAudit.json.recentTrades.trades.length}, exit1k=$${jupAudit.json.exitReality.exit1kUsd} (${jupAudit.json.exitReality.exitSlippagePct}% slip), cached=${jupAudit.json.cached}`,
  );

  // 3. Token Audit (MNGO long-tail) — verify exitReality + real riskScore
  const mngoAudit = await fetchJson(`/api/token/${MNGO_MINT}/audit`);
  assert.equal(mngoAudit.status, 200, 'GET /api/token/MNGO/audit must return 200');
  assert.equal(mngoAudit.json.found, true);
  assert.equal(mngoAudit.json.pooled, true);
  assert.ok(mngoAudit.json.exitReality && typeof mngoAudit.json.exitReality.available === 'boolean', 'MNGO must include exitReality');
  console.log(
    `  [PASS] GET /api/token/MNGO/audit -> score=${mngoAudit.json.riskScore.totalScore} (${mngoAudit.json.riskScore.overallStatus}), reserve=$${Math.round(mngoAudit.json.primaryPool?.reserveUsd ?? 0)}, exitReality=${mngoAudit.json.exitReality.available ? `$${mngoAudit.json.exitReality.exit1kUsd} (${mngoAudit.json.exitReality.exitSlippagePct}% / -$${mngoAudit.json.exitReality.exitLossUsd})` : mngoAudit.json.exitReality.unavailableReason}`,
  );

  // 4. Invalid Mint 400
  const invalidMint = await fetchJson('/api/token/not-a-valid-mint/audit');
  assert.equal(invalidMint.status, 400, 'Invalid mint must return HTTP 400');
  console.log('  [PASS] GET /api/token/invalid/audit -> 400 INVALID_MINT');

  // 5. Jupiter Trade Guard (0.1 SOL -> JUP)
  const guard = await fetchJson('/api/trade/guard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inputMint: SOL_MINT,
      outputMint: JUP_MINT,
      amountAtomic: '100000000',
      slippageBps: 50,
    }),
  });
  assert.equal(guard.status, 200, 'POST /api/trade/guard must return 200');
  assert.equal(guard.json.available, true, 'Trade guard must be available');
  assert.equal(guard.json.thresholdBps, 300);
  assert.ok(guard.json.deviationBps !== null, 'Trade guard deviationBps must be computed');
  assert.ok(['SAFE', 'WARN', 'BLOCK'].includes(guard.json.severity));
  console.log(
    `  [PASS] POST /api/trade/guard -> available=${guard.json.available}, severity=${guard.json.severity}, deviationBps=${guard.json.deviationBps}, cg=$${guard.json.coingeckoPriceUsd}, jup=$${guard.json.jupiterImpliedPriceUsd}`,
  );

  // 6. Seeker SIWS Nonce + Invalid Verify Rejection
  const nonceRes = await fetchJson('/api/seeker/nonce', { method: 'POST' });
  assert.equal(nonceRes.status, 200, 'POST /api/seeker/nonce must return 200');
  assert.equal(nonceRes.json.chainId, 'solana:mainnet');
  assert.ok(nonceRes.json.nonce.length >= 16);

  const badVerify = await fetchJson('/api/seeker/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: TEST_WALLET,
      nonce: nonceRes.json.nonce,
      signature: new Array(64).fill(0),
      signedMessage: [1, 2, 3, 4],
    }),
  });
  assert.equal(badVerify.status, 401, 'Invalid SIWS signature must return 401');
  console.log(`  [PASS] POST /api/seeker/nonce + /verify -> issued nonce, rejected invalid sig (401 ${badVerify.json.error})`);

  // 7. Wallet Shield — live Mainnet RPC + CoinGecko Analyst balances/pnl/trades
  const shield = await fetchJson(`/api/wallet/${TEST_WALLET}/shield`);
  assert.equal(shield.status, 200, 'GET /api/wallet/:addr/shield must return 200');
  assert.equal(shield.json.address, TEST_WALLET);
  assert.ok(shield.json.solBalance !== null, 'solBalance must be populated from live Mainnet RPC');
  console.log(
    `  [PASS] GET /api/wallet/:addr/shield -> solBalance=${shield.json.solBalance}, balances=${shield.json.balances.available} (${shield.json.balances.items?.length ?? 0}), pnl=${shield.json.pnl.available}, trades=${shield.json.recentTrades.available}, source=${shield.json.dataSource}`,
  );

  // 8. Alerts KV round-trip (isolated guest Base58 owner + X-Alert-Token auth: POST -> 401 -> GET -> DELETE)
  const guestAlertWallet = encodeBase58(randomBytes(32));
  const smokeAlertToken = randomBytes(32).toString('hex');
  const createAlert = await fetchJson('/api/alerts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alert-Token': smokeAlertToken,
    },
    body: JSON.stringify({
      walletAddress: guestAlertWallet,
      mint: JUP_MINT,
      symbol: 'JUP',
      metric: 'price_usd',
      condition: 'above',
      threshold: 0.99,
    }),
  });
  assert.equal(createAlert.status, 201, 'POST /api/alerts must return 201');
  const ruleId = createAlert.json.rule.id;

  const unauthAlerts = await fetchJson(`/api/alerts?wallet=${guestAlertWallet}`);
  assert.equal(unauthAlerts.status, 401, 'GET /api/alerts without X-Alert-Token must return 401');

  const listAlerts = await fetchJson(`/api/alerts?wallet=${guestAlertWallet}`, {
    headers: { 'X-Alert-Token': smokeAlertToken },
  });
  assert.equal(listAlerts.status, 200);
  assert.ok(listAlerts.json.rules.some((r) => r.id === ruleId), 'Created alert must persist in KV');

  const delAlert = await fetchJson(`/api/alerts/${ruleId}?wallet=${guestAlertWallet}`, {
    method: 'DELETE',
    headers: { 'X-Alert-Token': smokeAlertToken },
  });
  assert.equal(delAlert.status, 200);
  assert.equal(delAlert.json.deleted, true);
  console.log(`  [PASS] /api/alerts CRUD (isolated guest + X-Alert-Token) -> created & deleted rule ${ruleId} in live KV`);

  // 9. Devnet JSON-RPC Relay (getLatestBlockhash)
  const devnetBlockhash = await fetchJson('/api/rpc/devnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getLatestBlockhash',
      params: [{ commitment: 'confirmed' }],
    }),
  });
  assert.equal(devnetBlockhash.status, 200, 'POST /api/rpc/devnet getLatestBlockhash must return 200');
  assert.ok(
    typeof devnetBlockhash.json?.result?.value?.blockhash === 'string' &&
      devnetBlockhash.json.result.value.blockhash.length > 0,
    'Devnet getLatestBlockhash must return a non-empty blockhash',
  );
  assert.ok(
    Number(devnetBlockhash.json?.result?.value?.lastValidBlockHeight) > 0,
    'Devnet getLatestBlockhash must return lastValidBlockHeight > 0',
  );
  console.log(
    `  [PASS] POST /api/rpc/devnet (getLatestBlockhash) -> blockhash=${devnetBlockhash.json.result.value.blockhash.slice(0, 12)}..., lastValidBlockHeight=${devnetBlockhash.json.result.value.lastValidBlockHeight}`,
  );

  // 10. Devnet JSON-RPC Relay — Disallowed Method 403
  const forbiddenRpc = await fetchJson('/api/rpc/devnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'getBlockHeight',
      params: [],
    }),
  });
  assert.equal(forbiddenRpc.status, 403, 'Disallowed RPC method must return HTTP 403');
  assert.equal(forbiddenRpc.json?.error, 'RPC_METHOD_FORBIDDEN');
  console.log('  [PASS] POST /api/rpc/devnet (getBlockHeight) -> 403 RPC_METHOD_FORBIDDEN');

  // 11. Mainnet JSON-RPC Relay (getLatestBlockhash)
  const mainnetBlockhash = await fetchJson('/api/rpc/mainnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'getLatestBlockhash',
      params: [{ commitment: 'confirmed' }],
    }),
  });
  assert.equal(mainnetBlockhash.status, 200, 'POST /api/rpc/mainnet getLatestBlockhash must return 200');
  assert.ok(
    typeof mainnetBlockhash.json?.result?.value?.blockhash === 'string' &&
      mainnetBlockhash.json.result.value.blockhash.length > 0,
    'Mainnet getLatestBlockhash must return a non-empty blockhash',
  );
  console.log(
    `  [PASS] POST /api/rpc/mainnet (getLatestBlockhash) -> blockhash=${mainnetBlockhash.json.result.value.blockhash.slice(0, 12)}...`,
  );

  // 12. Devnet requestAirdrop non-destructive param validation (> 2 SOL cap -> 400)
  const devnetAirdropInvalid = await fetchJson('/api/rpc/devnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'requestAirdrop',
      params: [TEST_WALLET, 2_000_000_001],
    }),
  });
  assert.equal(
    devnetAirdropInvalid.status,
    400,
    'POST /api/rpc/devnet requestAirdrop > 2 SOL must return HTTP 400',
  );
  assert.equal(devnetAirdropInvalid.json?.error, 'INVALID_RPC_REQUEST');
  console.log('  [PASS] POST /api/rpc/devnet (requestAirdrop > 2 SOL) -> 400 INVALID_RPC_REQUEST');

  // 13. Mainnet requestAirdrop must remain strictly forbidden (403)
  const mainnetAirdropForbidden = await fetchJson('/api/rpc/mainnet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 5,
      method: 'requestAirdrop',
      params: [TEST_WALLET, 1_000_000_000],
    }),
  });
  assert.equal(
    mainnetAirdropForbidden.status,
    403,
    'POST /api/rpc/mainnet requestAirdrop must return HTTP 403',
  );
  assert.equal(mainnetAirdropForbidden.json?.error, 'RPC_METHOD_FORBIDDEN');
  console.log('  [PASS] POST /api/rpc/mainnet (requestAirdrop) -> 403 RPC_METHOD_FORBIDDEN');

  // 14. Solana Long-Tail Radar
  const radar = await fetchJson('/api/radar/solana');
  assert.equal(radar.status, 200, 'GET /api/radar/solana must return 200');
  assert.ok(
    ['coingecko_pro', 'geckoterminal', 'fallback'].includes(radar.json.source),
    `Unexpected radar source: ${radar.json.source}`,
  );
  assert.ok(
    Array.isArray(radar.json.items) && radar.json.items.length > 0,
    'GET /api/radar/solana must return non-empty items array',
  );
  for (const item of radar.json.items) {
    assert.ok(typeof item.mint === 'string' && item.mint.length >= 32, 'Radar item must have valid mint');
    assert.ok(typeof item.symbol === 'string' && item.symbol.length > 0, 'Radar item must have symbol');
    assert.ok(item.bucket === 'trending' || item.bucket === 'new', `Invalid radar bucket: ${item.bucket}`);
    assert.ok(
      ['SAFE', 'WARN', 'DANGER'].includes(item.quickStatus),
      `Invalid radar quickStatus: ${item.quickStatus}`,
    );
  }
  console.log(
    `  [PASS] GET /api/radar/solana -> source=${radar.json.source}, items=${radar.json.items.length}`,
  );

  // 15. HINDSIGHT Wallet Mirror (demo baseline priced against live CoinGecko)
  const mirrorDemo = await fetchJson('/api/hindsight/mirror/demo');
  assert.equal(mirrorDemo.status, 200, 'GET /api/hindsight/mirror/demo must return 200');
  const mirrorCacheControl = mirrorDemo.headers.get('cache-control') || '';
  assert.ok(
    mirrorCacheControl.includes('max-age=30') &&
      mirrorCacheControl.includes('stale-while-revalidate=120'),
    `Unexpected mirror Cache-Control header: ${mirrorCacheControl}`,
  );
  assert.equal(mirrorDemo.json.wallet, 'demo');
  assert.equal(mirrorDemo.json.displayLabel, 'Active Trader');
  assert.equal(mirrorDemo.json.isDemo, true);
  assert.ok(
    ['DIAMOND_VAULT', 'PAPER_HANDS', 'RUG_DODGER', 'LONGTAIL_HUNTER'].includes(
      mirrorDemo.json.archetype,
    ),
    `Unexpected archetype: ${mirrorDemo.json.archetype}`,
  );
  assert.ok(mirrorDemo.json.actualPortfolioUsd > 0, 'Demo mirror actualPortfolioUsd must be > 0');
  assert.ok(mirrorDemo.json.ifHeldSolUsd > 0, 'Demo mirror ifHeldSolUsd must be > 0');
  assert.ok(
    Array.isArray(mirrorDemo.json.paperHandsTop) && Array.isArray(mirrorDemo.json.bestDodges),
    'Demo mirror must include paperHandsTop and bestDodges arrays',
  );
  assert.ok(
    mirrorDemo.json.paperHandsTop.length + mirrorDemo.json.bestDodges.length >= 3,
    'Demo mirror must include at least 3 live-priced trade comparisons',
  );
  console.log(
    `  [PASS] GET /api/hindsight/mirror/demo -> archetype=${mirrorDemo.json.archetype}, missed=$${mirrorDemo.json.totalMissedUsd}, dodged=$${mirrorDemo.json.totalDodgedUsd}, ifHeldSol=$${mirrorDemo.json.ifHeldSolUsd}`,
  );

  // 16. HINDSIGHT Daily Candle Challenge (5 live Solana cards split 70/30)
  const daily = await fetchJson('/api/hindsight/daily');
  assert.equal(daily.status, 200, 'GET /api/hindsight/daily must return 200');
  assert.match(daily.json.dateKey, /^\d{4}-\d{2}-\d{2}$/, 'Daily dateKey must be YYYY-MM-DD');
  assert.ok(daily.json.challengeNumber >= 1, 'Daily challengeNumber must be >= 1');
  assert.ok(Array.isArray(daily.json.cards) && daily.json.cards.length === 5, 'Daily challenge must return 5 cards');
  const seenCardMints = new Set();
  for (const card of daily.json.cards) {
    assert.ok(typeof card.mint === 'string' && card.mint.length >= 32, 'Card must have valid mint');
    seenCardMints.add(card.mint);
    assert.ok(Array.isArray(card.visibleCandles) && card.visibleCandles.length > 0, 'Card must have visibleCandles');
    assert.ok(Array.isArray(card.revealCandles) && card.revealCandles.length > 0, 'Card must have revealCandles');
    assert.ok(card.outcome === 'PUMP' || card.outcome === 'DUMP', `Invalid card outcome: ${card.outcome}`);
    assert.ok(typeof card.movePct === 'number' && Number.isFinite(card.movePct), 'Card movePct must be finite');
    assert.ok(typeof card.liquidityUsd === 'number' && card.liquidityUsd > 0, 'Card liquidityUsd must be > 0');
    assert.ok(typeof card.quickRiskLabel === 'string' && card.quickRiskLabel.length > 0, 'Card quickRiskLabel must be non-empty');
  }
  assert.equal(seenCardMints.size, 5, 'Daily challenge cards must represent 5 distinct tokens');
  console.log(
    `  [PASS] GET /api/hindsight/daily -> #${daily.json.challengeNumber} (${daily.json.dateKey}), cards=${daily.json.cards.map((c) => `${c.symbol}:${c.outcome}`).join(', ')}`,
  );

  // 17. HINDSIGHT Endless Arena Deck (pagination + infinite wrap)
  const endless = await fetchJson('/api/hindsight/endless?cursor=0&limit=10');
  assert.equal(endless.status, 200, 'GET /api/hindsight/endless must return 200');
  assert.equal(endless.json.hasMore, true, 'Endless hasMore must always be true');
  assert.ok(
    Array.isArray(endless.json.cards) && endless.json.cards.length >= 5,
    `Endless deck must return >= 5 cards, got ${endless.json.cards?.length}`,
  );
  assert.equal(endless.json.nextCursor, endless.json.cards.length);
  const endlessWrap = await fetchJson(
    `/api/hindsight/endless?cursor=${endless.json.totalDeckSize}&limit=5`,
  );
  assert.equal(endlessWrap.status, 200, 'Wrapped Endless cursor must return 200');
  assert.equal(endlessWrap.json.hasMore, true);
  assert.equal(endlessWrap.json.cards.length, 5);
  const endlessLabels = endless.json.cards
    .map((c) => c.timeframeLabel)
    .filter((l) => typeof l === 'string' && l.length > 0);
  console.log(
    `  [PASS] GET /api/hindsight/endless -> deckId=${endless.json.deckId}, page=${endless.json.cards.length}, totalDeck=${endless.json.totalDeckSize}, hasMore=${endless.json.hasMore}, timeframes=${Array.from(new Set(endlessLabels)).join('/') || 'none'}`,
  );

  // 17b. Live Token Search (/api/tokens/search?q=jup)
  const tokenSearch = await fetchJson('/api/tokens/search?q=jup');
  assert.equal(tokenSearch.status, 200, 'GET /api/tokens/search?q=jup must return 200');
  assert.equal(tokenSearch.json.query, 'jup');
  assert.ok(Array.isArray(tokenSearch.json.items) && tokenSearch.json.items.length > 0, 'Token search for jup must return items');
  assert.ok(
    tokenSearch.json.items.some((i) => i.mint === JUP_MINT),
    'Token search for jup must include JUP mint',
  );
  let prevLiq = Infinity;
  for (const item of tokenSearch.json.items) {
    assert.ok(typeof item.mint === 'string' && item.mint.length >= 32 && item.mint.length <= 44, `Invalid search mint: ${item.mint}`);
    if (typeof item.liquidityUsd === 'number') {
      assert.ok(item.liquidityUsd <= prevLiq, 'Token search results must be sorted by liquidityUsd descending');
      prevLiq = item.liquidityUsd;
    }
  }
  console.log(
    `  [PASS] GET /api/tokens/search?q=jup -> items=${tokenSearch.json.items.length}, top=${tokenSearch.json.items[0]?.symbol} ($${Math.round(tokenSearch.json.items[0]?.liquidityUsd ?? 0)} liq)`,
  );

  // 18. HINDSIGHT Distinct Sample Wallet Presets (demo / degen / diamond) + exitOhlcvCandles
  const mirrorDegen = await fetchJson('/api/hindsight/mirror/degen');
  const mirrorDiamond = await fetchJson('/api/hindsight/mirror/diamond');
  const presetChecks = [
    { id: 'demo', expectedLabel: 'Active Trader', res: mirrorDemo },
    { id: 'degen', expectedLabel: 'Meme Trader', res: mirrorDegen },
    { id: 'diamond', expectedLabel: 'SOL Holder', res: mirrorDiamond },
  ];
  const presetLabels = new Set();
  for (const check of presetChecks) {
    assert.equal(check.res.status, 200, `GET /api/hindsight/mirror/${check.id} must return 200`);
    assert.equal(check.res.json.isDemo, true);
    assert.equal(check.res.json.wallet, check.id);
    assert.equal(
      check.res.json.displayLabel,
      check.expectedLabel,
      `${check.id} displayLabel must be ${check.expectedLabel}`,
    );
    presetLabels.add(check.res.json.displayLabel);
    const firstTrade =
      check.res.json.paperHandsTop[0] ?? check.res.json.bestDodges[0];
    assert.ok(firstTrade, `${check.id} preset must include live priced trades`);
    assert.ok(
      Array.isArray(firstTrade.exitOhlcvCandles) &&
        firstTrade.exitOhlcvCandles.length >= 2,
      `${check.id} preset trade must attach real exitOhlcvCandles`,
    );
    assert.ok(
      typeof firstTrade.exitCandleIndex === 'number' &&
        Number.isInteger(firstTrade.exitCandleIndex) &&
        firstTrade.exitCandleIndex >= 0 &&
        firstTrade.exitCandleIndex < firstTrade.exitOhlcvCandles.length,
      `${check.id} preset trade must attach valid exitCandleIndex`,
    );
  }
  assert.equal(presetLabels.size, 3, 'All 3 sample wallet presets must have distinct displayLabels');
  console.log(
    `  [PASS] HINDSIGHT presets -> ${presetChecks.map((c) => `${c.id}="${c.res.json.displayLabel}" (${c.res.json.archetype})`).join(', ')}`,
  );

  // 19. Live Model Metrics (/api/model/metrics)
  const modelMetrics = await fetchJson('/api/model/metrics');
  assert.equal(modelMetrics.status, 200, 'GET /api/model/metrics must return 200');
  assert.ok(
    typeof modelMetrics.json?.datasetStats?.purgeGapHours === 'number' &&
      modelMetrics.json.datasetStats.purgeGapHours >= 24,
    `datasetStats.purgeGapHours must be >= 24, got ${modelMetrics.json?.datasetStats?.purgeGapHours}`,
  );
  assert.ok(
    Number(modelMetrics.json?.datasetStats?.poolsCount) > 0 &&
      Number(modelMetrics.json?.datasetStats?.samplesTotal) > 0,
    'datasetStats.poolsCount and samplesTotal must be > 0',
  );
  assert.equal(
    typeof modelMetrics.json?.testMetrics?.auc?.drop24h?.ensemble,
    'number',
    'testMetrics.auc.drop24h.ensemble must be numeric',
  );
  assert.ok(
    modelMetrics.json?.testMetrics?.pnlBacktest?.ensembleExit,
    'testMetrics.pnlBacktest.ensembleExit must be present',
  );
  console.log(
    `  [PASS] GET /api/model/metrics -> pools=${modelMetrics.json.datasetStats.poolsCount}, samples=${modelMetrics.json.datasetStats.samplesTotal}, drop24h_auc=${modelMetrics.json.testMetrics.auc.drop24h.ensemble}`,
  );

  // 20. Live Track Record (/api/predictions/track-record)
  const trackRecord = await fetchJson('/api/predictions/track-record');
  assert.equal(trackRecord.status, 200, 'GET /api/predictions/track-record must return 200');
  assert.equal(
    typeof trackRecord.json?.totalLocked,
    'number',
    'track-record totalLocked must be a number',
  );
  assert.ok(
    Array.isArray(trackRecord.json?.recentEntries),
    'track-record recentEntries must be an array',
  );
  console.log(
    `  [PASS] GET /api/predictions/track-record -> totalLocked=${trackRecord.json.totalLocked}, recentEntries=${trackRecord.json.recentEntries.length}`,
  );

  // 21. SOL Token Audit (/api/token/SOL/audit)
  const solAudit = await fetchJson(`/api/token/${SOL_MINT}/audit`);
  assert.equal(solAudit.status, 200, 'GET /api/token/SOL/audit must return 200');
  assert.equal(solAudit.json.found, true, 'SOL audit found must be true');
  assert.equal(solAudit.json.pooled, true, 'SOL audit pooled must be true');
  assert.ok(solAudit.json.primaryPool?.reserveUsd > 0, 'SOL primaryPool reserveUsd must be > 0');
  assert.ok(solAudit.json.riskScore, 'SOL audit must include riskScore');
  assert.notEqual(
    solAudit.json.rugCheck?.criticalRiskFlag,
    true,
    'SOL rugCheck.criticalRiskFlag must not be true',
  );
  if (solAudit.json.rugCheck?.available === true) {
    assert.ok(
      typeof solAudit.json.rugCheck.rugScoreNormalized === 'number' &&
        solAudit.json.rugCheck.rugScoreNormalized < 0.25,
      `SOL rugScoreNormalized must be < 0.25 when available, got ${solAudit.json.rugCheck.rugScoreNormalized}`,
    );
  }
  console.log(
    `  [PASS] GET /api/token/SOL/audit -> score=${solAudit.json.riskScore.totalScore} (${solAudit.json.riskScore.overallStatus}), rugCheck=${solAudit.json.rugCheck?.available ? solAudit.json.rugCheck.rugScoreNormalized : `unavailable:${solAudit.json.rugCheck?.unavailableReason ?? 'unknown'}`}`,
  );

  // 22. Solana Actions Manifest (/actions.json on API proxy)
  const apiActionsJson = await fetchJson('/actions.json');
  assert.equal(apiActionsJson.status, 200, 'GET /actions.json must return 200');
  const apiActionsCt = (apiActionsJson.headers.get('content-type') || '').toLowerCase();
  assert.ok(
    apiActionsCt.includes('application/json'),
    `GET /actions.json content-type must include application/json, got ${apiActionsCt}`,
  );
  const apiActionVer = apiActionsJson.headers.get('x-action-version') || '';
  assert.ok(apiActionVer.trim().length > 0, 'GET /actions.json must include X-Action-Version header');
  assert.ok(
    Array.isArray(apiActionsJson.json?.rules) && apiActionsJson.json.rules.length > 0,
    'GET /actions.json must include non-empty rules array',
  );
  for (const rule of apiActionsJson.json.rules) {
    assert.ok(
      typeof rule.pathPattern === 'string' && typeof rule.apiPath === 'string',
      'Each /actions.json rule must include pathPattern and apiPath',
    );
  }
  console.log(
    `  [PASS] GET /actions.json -> X-Action-Version=${apiActionVer}, rules=${apiActionsJson.json.rules.length}`,
  );

  // 23. Solana Action Sell Blink (/api/actions/sell/SOL)
  const sellBlink = await fetchJson(`/api/actions/sell/${SOL_MINT}`);
  assert.equal(sellBlink.status, 200, 'GET /api/actions/sell/SOL must return 200');
  const blinkActionVer = sellBlink.headers.get('x-action-version') || '';
  assert.ok(blinkActionVer.trim().length > 0, 'Sell Blink must include X-Action-Version header');
  assert.equal(sellBlink.json.type, 'action', 'Sell Blink type must be "action"');
  const blinkActions = sellBlink.json?.links?.actions;
  assert.ok(Array.isArray(blinkActions) && blinkActions.length >= 3, 'Sell Blink must list >= 3 actions');
  for (const pct of ['25', '50', '100']) {
    assert.ok(
      blinkActions.some((a) => typeof a.href === 'string' && a.href.includes(`pct=${pct}`)),
      `Sell Blink actions must include pct=${pct} sell link`,
    );
  }
  console.log(
    `  [PASS] GET /api/actions/sell/SOL -> X-Action-Version=${blinkActionVer}, actions=${blinkActions.map((a) => a.label).join(' | ')}`,
  );

  // 24. Portfolio Exit Radar / Wallet Triage (zero dust leakage check)
  const triage = await fetchJson(`/api/wallet/${TRIAGE_WALLET}/triage`);
  assert.equal(triage.status, 200, 'GET /api/wallet/:addr/triage must return 200');
  assert.equal(triage.json.walletAddress, TRIAGE_WALLET, 'Triage walletAddress must match requested wallet');
  assert.ok(Array.isArray(triage.json.holdings), 'Triage holdings must be an array');
  const dustHoldings = triage.json.holdings.filter(
    (h) => h.valueUsd !== null && typeof h.valueUsd === 'number' && h.valueUsd < 5,
  );
  assert.equal(
    dustHoldings.length,
    0,
    `Triage must not leak <$5 dust holdings, found ${dustHoldings.length}: ${dustHoldings.map((h) => `${h.symbol}=$${h.valueUsd}`).join(', ')}`,
  );
  console.log(
    `  [PASS] GET /api/wallet/:addr/triage -> holdings=${triage.json.holdings.length}, dust(<$5)=0, urgent=${triage.json.urgentCount}`,
  );

  // 25. Jupiter Trigger Orders (/api/trade/trigger/orders)
  const triggerOrders = await fetchJson(`/api/trade/trigger/orders?wallet=${TRIAGE_WALLET}`);
  assert.equal(triggerOrders.status, 200, 'GET /api/trade/trigger/orders must return 200');
  assert.equal(
    typeof triggerOrders.json?.available,
    'boolean',
    'Trigger orders response must include boolean available',
  );
  assert.ok(
    Array.isArray(triggerOrders.json?.orders),
    'Trigger orders response must include orders array',
  );
  console.log(
    `  [PASS] GET /api/trade/trigger/orders -> available=${triggerOrders.json.available}, orders=${triggerOrders.json.orders.length}`,
  );

  // 25b. Train Endless Candle Prediction API lifecycle (/api/train/*)
  await runTrainSmokeChecks();

  // 26. Deployed Web Probe (/, /actions.json, /health, and /api/train/pool/status same-origin routing)
  if (!skipWeb && !trainOnly) {
    const webHome = await fetchRaw(`${webUrl}/`);
    assert.equal(webHome.status, 200, `GET ${webUrl}/ must return 200`);
    assert.ok(webHome.text.trim().length > 0, `GET ${webUrl}/ must return non-empty HTML`);
    console.log(`  [PASS] GET ${webUrl}/ -> 200 (${webHome.text.length} bytes)`);

    const webActions = await fetchRaw(`${webUrl}/actions.json`);
    assert.equal(webActions.status, 200, `GET ${webUrl}/actions.json must return 200`);
    const webActionsCt = (webActions.headers.get('content-type') || '').toLowerCase();
    assert.ok(
      webActionsCt.includes('application/json') && !webActionsCt.includes('text/html'),
      `GET ${webUrl}/actions.json must return application/json (not text/html), got "${webActionsCt}"`,
    );
    const webActionVer = webActions.headers.get('x-action-version') || '';
    assert.ok(
      webActionVer.trim().length > 0,
      `GET ${webUrl}/actions.json must include X-Action-Version header`,
    );
    let parsedWebActions = null;
    try {
      parsedWebActions = JSON.parse(webActions.text);
    } catch {
      throw new Error(`Non-JSON response from ${webUrl}/actions.json: ${webActions.text.slice(0, 120)}`);
    }
    assert.ok(
      Array.isArray(parsedWebActions?.rules) && parsedWebActions.rules.length > 0,
      `GET ${webUrl}/actions.json must include non-empty rules array`,
    );
    console.log(
      `  [PASS] GET ${webUrl}/actions.json -> application/json, X-Action-Version=${webActionVer}, rules=${parsedWebActions.rules.length}`,
    );

    const webHealth = await fetchRaw(`${webUrl}/health`);
    assert.equal(webHealth.status, 200, `GET ${webUrl}/health must return 200`);
    assert.equal(
      webHealth.headers.get('x-hindsight-proxy'),
      'same-origin',
      `GET ${webUrl}/health must include x-hindsight-proxy: same-origin`,
    );
    const parsedWebHealth = JSON.parse(webHealth.text);
    assert.equal(
      parsedWebHealth.trainRoutesAvailable,
      true,
      `GET ${webUrl}/health must advertise trainRoutesAvailable: true`,
    );

    const webTrainStatus = await fetchRaw(`${webUrl}/api/train/pool/status`);
    assert.equal(webTrainStatus.status, 200, `GET ${webUrl}/api/train/pool/status must return 200`);
    const parsedWebTrainStatus = JSON.parse(webTrainStatus.text);
    assert.equal(parsedWebTrainStatus.ok, true);
    console.log(
      `  [PASS] GET ${webUrl}/health + /api/train/pool/status -> x-hindsight-proxy=same-origin, trainRoutesAvailable=true`,
    );
  }

  console.log('ALL LIVE SMOKE CHECKS PASSED.');
}

main().catch((err) => {
  console.error('SMOKE CHECK FAILED:', err);
  process.exit(1);
});
