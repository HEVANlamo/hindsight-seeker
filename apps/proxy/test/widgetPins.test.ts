import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CreateWidgetPinResponseSchema,
  DeleteWidgetPinResponseSchema,
  SAMPLE_MINTS,
  WidgetPinsResponseSchema,
  sha256Hex,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { clearAlertsMemoryStore } from '../src/services/alerts';
import { clearMemoryCache } from '../src/services/cache';
import { clearSeekerMemoryStores } from '../src/services/seeker';
import { clearWidgetPinsMemoryStore } from '../src/services/widgetPins';
import { createMockKv } from './helpers';

// Valid 32-byte Base58 Solana addresses (distinct from SAMPLE_MINTS)
const GUEST_WALLET_A = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const SIWS_WALLET_B = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

describe('Widget Coin-Pinning Persistence API (/api/widget/pins)', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
    clearWidgetPinsMemoryStore();
  });

  afterEach(() => {
    clearMemoryCache();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
    clearWidgetPinsMemoryStore();
  });

  it('pins first coin, pins second coin without deleting first, deduplicates repeat pin, persists across reload, and unpins safely', async () => {
    const kv = createMockKv();
    const app = createApp();
    const tokenA = 'guest-secret-token-alpha-123456';

    // 1. Pin JUP for the first time
    const pin1Res = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': tokenA,
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          snapshot: { priceUsd: 1.12, riskScore: 18 },
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(pin1Res.status).toBe(201);
    const pin1Json = CreateWidgetPinResponseSchema.parse(await pin1Res.json());
    expect(pin1Json.alreadyPinned).toBe(false);
    expect(pin1Json.activeMint).toBe(SAMPLE_MINTS.JUP);
    expect(pin1Json.pins).toHaveLength(1);
    expect(pin1Json.pins[0].mint).toBe(SAMPLE_MINTS.JUP);

    // 2. Pin BONK -> first pin (JUP) MUST NOT be deleted
    const pin2Res = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': tokenA,
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: SAMPLE_MINTS.BONK,
          symbol: 'BONK',
          name: 'Bonk',
          snapshot: { priceUsd: 0.000024, riskScore: 22 },
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(pin2Res.status).toBe(201);
    const pin2Json = CreateWidgetPinResponseSchema.parse(await pin2Res.json());
    expect(pin2Json.alreadyPinned).toBe(false);
    expect(pin2Json.activeMint).toBe(SAMPLE_MINTS.BONK);
    expect(pin2Json.pins.map((p) => p.mint)).toEqual([SAMPLE_MINTS.BONK, SAMPLE_MINTS.JUP]);

    // 3. Pin JUP a second time -> idempotent (200, alreadyPinned: true, still 2 pins, activeMint switched to JUP)
    const dupPinRes = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': tokenA,
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter Exchange',
          snapshot: { priceUsd: 1.25, riskScore: 15 },
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(dupPinRes.status).toBe(200);
    const dupPinJson = CreateWidgetPinResponseSchema.parse(await dupPinRes.json());
    expect(dupPinJson.alreadyPinned).toBe(true);
    expect(dupPinJson.activeMint).toBe(SAMPLE_MINTS.JUP);
    expect(dupPinJson.pins).toHaveLength(2);
    expect(dupPinJson.pins.find((p) => p.mint === SAMPLE_MINTS.JUP)?.name).toBe(
      'Jupiter Exchange',
    );

    // 4. Reject bare display symbol as mint
    const bareSymbolRes = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': tokenA,
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: 'SOL',
          symbol: 'SOL',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(bareSymbolRes.status).toBe(400);

    // 5. Simulate reload / isolate restart and verify KV persistence via GET (with Authorization: Bearer too)
    clearWidgetPinsMemoryStore();
    clearAlertsMemoryStore();

    const getRes = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins?wallet=${encodeURIComponent(GUEST_WALLET_A)}`,
        {
          headers: { Authorization: `Bearer ${tokenA}` },
        },
      ),
      { TAPCHECK_KV: kv },
    );
    expect(getRes.status).toBe(200);
    const getJson = WidgetPinsResponseSchema.parse(await getRes.json());
    expect(getJson.activeMint).toBe(SAMPLE_MINTS.JUP);
    expect(getJson.pins).toHaveLength(2);

    // 6. Unpin JUP -> BONK remains intact and becomes activeMint
    const delRes = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins/${encodeURIComponent(SAMPLE_MINTS.JUP)}?wallet=${encodeURIComponent(GUEST_WALLET_A)}`,
        {
          method: 'DELETE',
          headers: { 'X-Alert-Token': tokenA },
        },
      ),
      { TAPCHECK_KV: kv },
    );
    expect(delRes.status).toBe(200);
    const delJson = DeleteWidgetPinResponseSchema.parse(await delRes.json());
    expect(delJson.deleted).toBe(true);
    expect(delJson.activeMint).toBe(SAMPLE_MINTS.BONK);
    expect(delJson.pins.map((p) => p.mint)).toEqual([SAMPLE_MINTS.BONK]);
  });

  it('enforces 401 unauthorized for missing/wrong auth tokens and enforces SIWS session on verified wallets', async () => {
    const kv = createMockKv();
    const app = createApp();
    const ownerToken = 'owner-secret-token-xyz-9999';

    // Bind guest bucket
    const bindRes = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': ownerToken,
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          name: 'Solana',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(bindRes.status).toBe(201);

    // Missing token -> 401
    const unauthGet = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins?wallet=${encodeURIComponent(GUEST_WALLET_A)}`,
      ),
      { TAPCHECK_KV: kv },
    );
    expect(unauthGet.status).toBe(401);

    // Wrong token -> 401
    const wrongPost = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': 'wrong-token-000',
        },
        body: JSON.stringify({
          walletAddress: GUEST_WALLET_A,
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(wrongPost.status).toBe(401);

    const wrongDel = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins/${encodeURIComponent(SAMPLE_MINTS.SOL)}?wallet=${encodeURIComponent(GUEST_WALLET_A)}`,
        {
          method: 'DELETE',
          headers: { 'X-Alert-Token': 'wrong-token-000' },
        },
      ),
      { TAPCHECK_KV: kv },
    );
    expect(wrongDel.status).toBe(401);

    // SIWS-verified wallet bucket requires a valid SIWS session token
    const validSiwsToken = 'valid-siws-session-secret-token-123';
    await kv.put(
      `siws_session:${SIWS_WALLET_B}`,
      JSON.stringify({
        walletAddress: SIWS_WALLET_B,
        tokenHash: sha256Hex(validSiwsToken),
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
    );

    const siwsMissing = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins?wallet=${encodeURIComponent(SIWS_WALLET_B)}`,
      ),
      { TAPCHECK_KV: kv },
    );
    expect(siwsMissing.status).toBe(401);

    const siwsWrong = await app.fetch(
      new Request(
        `https://proxy.test/api/widget/pins?wallet=${encodeURIComponent(SIWS_WALLET_B)}`,
        {
          headers: { 'X-Alert-Token': 'bogus-session-token' },
        },
      ),
      { TAPCHECK_KV: kv },
    );
    expect(siwsWrong.status).toBe(401);

    const siwsValidPost = await app.fetch(
      new Request('https://proxy.test/api/widget/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validSiwsToken}`,
        },
        body: JSON.stringify({
          walletAddress: SIWS_WALLET_B,
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          name: 'Solana',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(siwsValidPost.status).toBe(201);
  });
});
