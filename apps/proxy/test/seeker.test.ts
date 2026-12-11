import { generateKeyPairSync, sign as ed25519Sign, type KeyObject } from 'node:crypto';
import { getBase58Decoder } from '@solana/kit';
import { createSignInMessage } from '@solana/wallet-standard-util';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearSeekerMemoryStores,
  issueSiwsNonce,
  verifySeekerWallet,
  verifyWalletSiwsSession,
} from '../src/services/seeker';
import { RpcUnavailableError, type Env } from '../src/types';
import { createMockKv } from './helpers';

async function generateEd25519Wallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  // Ed25519 SPKI DER is 44 bytes: 12-byte ASN.1 header + 32-byte raw public key
  const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
  const address = getBase58Decoder().decode(rawPub);
  return { address, privateKey };
}

async function signSiwsPayload(
  issued: Awaited<ReturnType<typeof issueSiwsNonce>>,
  address: string,
  privateKey: KeyObject,
) {
  const signedMessage = createSignInMessage({ ...issued, address });
  const sigBuf = ed25519Sign(null, Buffer.from(signedMessage), privateKey);
  return {
    address,
    nonce: issued.nonce,
    signature: Array.from(new Uint8Array(sigBuf)),
    signedMessage: Array.from(signedMessage),
  };
}

describe('seeker SIWS + SGT + anti-sybil service', () => {
  beforeEach(() => {
    clearSeekerMemoryStores();
  });

  it('verifies valid Ed25519 SIWS signature and rejects single-use nonce replay', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      SIWS_DOMAIN: 'hindsight.tapcheck-proxy.workers.dev',
      SIWS_URI: 'https://hindsight.tapcheck-proxy.workers.dev',
    };
    const wallet = await generateEd25519Wallet();
    const issued = await issueSiwsNonce(env);
    const req = await signSiwsPayload(issued, wallet.address, wallet.privateKey);

    const res = await verifySeekerWallet(req, env, {
      getSgtMintsFn: async () => ['SgtMint111111111111111111111111111111111111'],
      getSkrBalanceFn: async () => 42.5,
    });

    expect(res.verified).toBe(true);
    expect(res.hasSgt).toBe(true);
    expect(res.tier).toBe('SEEKER_PRO');
    expect(res.isFirstClaimForSgt).toBe(true);
    expect(res.skrBalance).toBe(42.5);

    // Replay with exact same nonce & signature MUST fail 401
    await expect(
      verifySeekerWallet(req, env, {
        getSgtMintsFn: async () => ['SgtMint111111111111111111111111111111111111'],
        getSkrBalanceFn: async () => 42.5,
      }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_OR_EXPIRED_NONCE' });
  });

  it('rejects signature signed by a different keypair for victim address (publicKey derived solely from address)', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      SIWS_DOMAIN: 'hindsight.tapcheck-proxy.workers.dev',
      SIWS_URI: 'https://hindsight.tapcheck-proxy.workers.dev',
    };

    const victim = await generateEd25519Wallet();
    const attacker = await generateEd25519Wallet();
    const issued = await issueSiwsNonce(env);

    // Attacker signs a SIWS message claiming victim.address using attacker's key
    const forged = await signSiwsPayload(issued, victim.address, attacker.privateKey);

    await expect(
      verifySeekerWallet(forged, env, {
        getSgtMintsFn: async () => ['SgtMint111111111111111111111111111111111111'],
        getSkrBalanceFn: async () => 0,
      }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_SIWS_SIGNATURE' });
  });

  it('maps Mainnet RPC failure during SGT check to HTTP 503 (never returns hasSgt: false)', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };
    const wallet = await generateEd25519Wallet();
    const issued = await issueSiwsNonce(env);
    const req = await signSiwsPayload(issued, wallet.address, wallet.privateKey);

    await expect(
      verifySeekerWallet(req, env, {
        fetchFn: async () => {
          throw new Error('ECONNREFUSED');
        },
      }),
    ).rejects.toBeInstanceOf(RpcUnavailableError);
  });

  it('enforces multi-SGT anti-sybil across wallets and allows re-verification by original owner', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const walletA = await generateEd25519Wallet();
    const walletB = await generateEd25519Wallet();
    const sgt1 = 'SgtMint111111111111111111111111111111111111';
    const sgt2 = 'SgtMint222222222222222222222222222222222222';

    // 1. Wallet A claims SGT1
    const n1 = await issueSiwsNonce(env);
    const res1 = await verifySeekerWallet(
      await signSiwsPayload(n1, walletA.address, walletA.privateKey),
      env,
      { getSgtMintsFn: async () => [sgt1, sgt2], getSkrBalanceFn: async () => 0 },
    );
    expect(res1.primarySgtMint).toBe(sgt1);
    expect(res1.isFirstClaimForSgt).toBe(true);
    expect(res1.tier).toBe('SEEKER_PRO');

    // 2. Wallet A re-verifies -> allowed, isFirstClaimForSgt: false
    const n2 = await issueSiwsNonce(env);
    const res2 = await verifySeekerWallet(
      await signSiwsPayload(n2, walletA.address, walletA.privateKey),
      env,
      { getSgtMintsFn: async () => [sgt1], getSkrBalanceFn: async () => 0 },
    );
    expect(res2.primarySgtMint).toBe(sgt1);
    expect(res2.isFirstClaimForSgt).toBe(false);
    expect(res2.sgtAlreadyClaimedByOtherWallet).toBe(false);
    expect(res2.tier).toBe('SEEKER_PRO');

    // 3. Wallet B holds only SGT1 (already claimed by A) -> blocked from PRO tier
    const n3 = await issueSiwsNonce(env);
    const res3 = await verifySeekerWallet(
      await signSiwsPayload(n3, walletB.address, walletB.privateKey),
      env,
      { getSgtMintsFn: async () => [sgt1], getSkrBalanceFn: async () => 0 },
    );
    expect(res3.hasSgt).toBe(true);
    expect(res3.sgtAlreadyClaimedByOtherWallet).toBe(true);
    expect(res3.tier).toBe('FREE');

    // 4. Wallet B holds [SGT1, SGT2] -> skips claimed SGT1 and claims SGT2!
    const n4 = await issueSiwsNonce(env);
    const res4 = await verifySeekerWallet(
      await signSiwsPayload(n4, walletB.address, walletB.privateKey),
      env,
      { getSgtMintsFn: async () => [sgt1, sgt2], getSkrBalanceFn: async () => 0 },
    );
    expect(res4.primarySgtMint).toBe(sgt2);
    expect(res4.isFirstClaimForSgt).toBe(true);
    expect(res4.sgtAlreadyClaimedByOtherWallet).toBe(false);
    expect(res4.tier).toBe('SEEKER_PRO');
  });

  it('grants SEEKER_PRO via ALLOWED_DEV_SGT_WALLETS allowlist when wallet has no SGT', async () => {
    const kv = createMockKv();
    const wallet = await generateEd25519Wallet();
    const env: Env = {
      TAPCHECK_KV: kv,
      ALLOWED_DEV_SGT_WALLETS: wallet.address,
    };
    const nonce = await issueSiwsNonce(env);
    const res = await verifySeekerWallet(
      await signSiwsPayload(nonce, wallet.address, wallet.privateKey),
      env,
      { getSgtMintsFn: async () => [], getSkrBalanceFn: async () => 0 },
    );

    expect(res.hasSgt).toBe(false);
    expect(res.devAllowlisted).toBe(true);
    expect(res.tier).toBe('SEEKER_PRO');
  });

  it('defaults SIWS nonce to Hindsight branding, issues verifiable alertSessionToken, and survives KV put failure', async () => {
    const baseKv = createMockKv();
    const failingPutKv: KVNamespace = {
      ...baseKv,
      put: async () => {
        throw new Error('KV put quota exceeded');
      },
    } as unknown as KVNamespace;

    const env: Env = { TAPCHECK_KV: failingPutKv };
    const wallet = await generateEd25519Wallet();
    const issued = await issueSiwsNonce(env);

    expect(issued.domain).toBe('hindsight.tapcheck-proxy.workers.dev');
    expect(issued.uri).toBe('https://hindsight.tapcheck-proxy.workers.dev');
    expect(issued.statement).toContain('Hindsight');
    expect(issued.statement).not.toMatch(/TapCheck|tapcheck\.app/i);

    // Nonce remains verifiable from isolate memory even though KV put failed
    const verified = await verifySeekerWallet(
      await signSiwsPayload(issued, wallet.address, wallet.privateKey),
      env,
      { getSgtMintsFn: async () => [], getSkrBalanceFn: async () => 0 },
    );

    expect(verified.verified).toBe(true);
    expect(typeof verified.alertSessionToken).toBe('string');
    expect(verified.alertSessionToken?.startsWith('siws_')).toBe(true);
    expect(
      await verifyWalletSiwsSession(wallet.address, verified.alertSessionToken!, env),
    ).toBe(true);
    expect(
      await verifyWalletSiwsSession(wallet.address, 'siws_wrong_token', env),
    ).toBe(false);
  });
});
