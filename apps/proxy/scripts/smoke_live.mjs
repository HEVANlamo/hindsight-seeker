#!/usr/bin/env node
/**
 * Live end-to-end HTTP smoke check against the deployed TapCheck Cloudflare Worker URL.
 * Usage: node apps/proxy/scripts/smoke_live.mjs <PUBLIC_HTTPS_URL>
 */

import assert from 'node:assert/strict';

const baseUrlArg =
  process.argv[2] ||
  process.env.TAPCHECK_PROXY_URL ||
  'https://tapcheck-proxy.tapcheck-proxy.workers.dev';

const baseUrl = baseUrlArg.replace(/\/+$/, '');
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const MNGO_MINT = 'MangoCzJ36AjZyKwVj3VnYU4GTonjfVEnJmvvWaxLac';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const TEST_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';

async function fetchJson(path, init = {}) {
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response from ${url} (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  return { status: res.status, headers: res.headers, json };
}

async function main() {
  console.log(`Running TapCheck live smoke check against: ${baseUrl}`);

  // 1. Health
  const health = await fetchJson('/health');
  assert.equal(health.status, 200, 'GET /health must return 200');
  assert.equal(health.json.ok, true);
  assert.equal(health.json.service, 'tapcheck-proxy');
  assert.equal(health.json.coingeckoMode, 'pro_analyst', 'Worker must run in pro_analyst mode');
  assert.equal(health.json.mainnetRpcConfigured, true, 'SOLANA_MAINNET_RPC_URL must be configured');
  assert.equal(health.json.kvBound, true, 'TAPCHECK_KV must be bound on live Worker');
  console.log(
    `  [PASS] GET /health -> mode=${health.json.coingeckoMode}, rpc=${health.json.mainnetRpcConfigured}, kvBound=${health.json.kvBound}`,
  );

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

  // 8. Alerts KV round-trip (POST -> GET -> DELETE)
  const createAlert = await fetchJson('/api/alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      walletAddress: TEST_WALLET,
      mint: JUP_MINT,
      symbol: 'JUP',
      metric: 'price_usd',
      condition: 'above',
      threshold: 0.99,
    }),
  });
  assert.equal(createAlert.status, 201, 'POST /api/alerts must return 201');
  const ruleId = createAlert.json.rule.id;

  const listAlerts = await fetchJson(`/api/alerts?wallet=${TEST_WALLET}`);
  assert.equal(listAlerts.status, 200);
  assert.ok(listAlerts.json.rules.some((r) => r.id === ruleId), 'Created alert must persist in KV');

  const delAlert = await fetchJson(`/api/alerts/${ruleId}?wallet=${TEST_WALLET}`, {
    method: 'DELETE',
  });
  assert.equal(delAlert.status, 200);
  assert.equal(delAlert.json.deleted, true);
  console.log(`  [PASS] /api/alerts CRUD -> created & deleted rule ${ruleId} in live KV`);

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

  console.log('ALL LIVE SMOKE CHECKS PASSED.');
}

main().catch((err) => {
  console.error('SMOKE CHECK FAILED:', err);
  process.exit(1);
});
