import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { issueSiwsNonce } from '../src/services/seeker';
import type { Env } from '../src/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

/** The one production SIWS domain. Every surface below must agree with it. */
const PROD_DOMAIN = 'hindsight.tapcheck-proxy.workers.dev';
const PROD_URI = `https://${PROD_DOMAIN}`;
/** Same-origin API upstream; never a SIWS domain, allowed to appear as a URL host. */
const PROXY_API_HOST = 'tapcheck-proxy.tapcheck-proxy.workers.dev';

const IGNORED_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2)(:\d+)?$|preview|\.pages\.dev$|\.vercel\.app$/i;

function urlHosts(text: string): string[] {
  const hosts = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+(?::\d+)?)/gi)) {
    hosts.add(m[1].toLowerCase());
  }
  return [...hosts];
}

/** Hosts that look like one of our own origins but are not the production domain or API host. */
function divergentHosts(text: string): string[] {
  return urlHosts(text).filter((host) => {
    if (IGNORED_HOST_RE.test(host)) return false;
    if (host === PROD_DOMAIN || host === PROXY_API_HOST) return false;
    return /tapcheck|hindsight/.test(host) || host.endsWith('.workers.dev');
  });
}

describe('SIWS domain divergence: one production constant across every surface', () => {
  it('wrangler.toml (proxy) pins SIWS_DOMAIN and SIWS_URI to production', () => {
    const toml = read('apps/proxy/wrangler.toml');
    expect(toml).toContain(`SIWS_DOMAIN = "${PROD_DOMAIN}"`);
    expect(toml).toContain(`SIWS_URI = "${PROD_URI}"`);
  });

  it('proxy default (no env vars) issues the production domain and uri', async () => {
    const issued = await issueSiwsNonce({} as Env);
    expect(issued.domain).toBe(PROD_DOMAIN);
    expect(issued.uri).toBe(PROD_URI);
  });

  it('proxy issues exactly the wrangler.toml values when the vars are bound', async () => {
    const toml = read('apps/proxy/wrangler.toml');
    const domain = /SIWS_DOMAIN\s*=\s*"([^"]+)"/.exec(toml)?.[1];
    const uri = /SIWS_URI\s*=\s*"([^"]+)"/.exec(toml)?.[1];
    const issued = await issueSiwsNonce({ SIWS_DOMAIN: domain, SIWS_URI: uri } as Env);
    expect(issued.domain).toBe(PROD_DOMAIN);
    expect(issued.uri).toBe(PROD_URI);
  });

  it('mobile dapp identity uri is the production origin', () => {
    const src = read('apps/mobile/constants/app-config.ts');
    expect(/identity:\s*DappIdentity\s*=\s*\{[^}]*uri:\s*'([^']+)'/.exec(src)?.[1]).toBe(PROD_URI);
  });

  it('mobile signIn uses the server-issued domain (no hard-coded domain)', () => {
    for (const rel of [
      'apps/mobile/src/components/WalletSeekerSheet.tsx',
      'apps/mobile/src/screens/WalletShieldScreen.tsx',
    ]) {
      expect(read(rel)).toMatch(/domain:\s*noncePayload\.domain/);
    }
  });

  it('web default origin is the production origin', () => {
    const src = read('apps/web/src/lib/exitSignal.ts');
    expect(/DEFAULT_HINDSIGHT_ORIGIN\s*=\s*'([^']+)'/.exec(src)?.[1]).toBe(PROD_URI);
  });

  it('mobile web-origin default and CI web-origin env match production', () => {
    expect(read('apps/mobile/src/screens/ForecastScreen.tsx')).toContain(
      `EXPO_PUBLIC_WEB_ORIGIN?.trim() || '${PROD_URI}'`,
    );
    const ci = read('.github/workflows/build-android-apk.yml');
    const origins = [...ci.matchAll(/EXPO_PUBLIC_WEB_ORIGIN:\s*(\S+)/g)].map((m) => m[1]);
    expect(origins.length).toBeGreaterThan(0);
    for (const origin of origins) expect(origin).toBe(PROD_URI);
  });

  it('no surface references a divergent legacy host (localhost/preview ignored)', () => {
    const surfaces = [
      'apps/proxy/wrangler.toml',
      'apps/proxy/src/services/seeker.ts',
      'apps/proxy/src/types.ts',
      'apps/web/wrangler.toml',
      'apps/web/index.html',
      'apps/web/src/lib/exitSignal.ts',
      'apps/web/src/components/LegalPages.tsx',
      'apps/mobile/constants/app-config.ts',
      'apps/mobile/app.config.ts',
      'apps/mobile/src/screens/ForecastScreen.tsx',
      'apps/mobile/src/components/WalletSeekerSheet.tsx',
      'apps/mobile/src/screens/WalletShieldScreen.tsx',
      'dapp-store/PRIVACY.md',
      'dapp-store/config.yaml',
    ];
    const offenders = surfaces.flatMap((rel) => divergentHosts(read(rel)).map((h) => `${rel}: ${h}`));
    expect(offenders).toEqual([]);
  });

  it('ignores localhost and preview hosts but flags the legacy tapcheck.app host', () => {
    expect(divergentHosts('http://localhost:8787 https://pr-12-preview.example.dev')).toEqual([]);
    expect(divergentHosts('https://tapcheck.app')).toEqual(['tapcheck.app']);
    expect(divergentHosts(`${PROD_URI} https://${PROXY_API_HOST}`)).toEqual([]);
  });
});

describe('dapp-store/config.yaml legacy contact and private-repo links', () => {
  const cfg = read('dapp-store/config.yaml');
  const privacy = read('dapp-store/PRIVACY.md');

  it('has no private-repo (HEVANlamo) links, which 404 publicly', () => {
    expect(cfg).not.toMatch(/HEVANlamo/i);
    expect(privacy).not.toMatch(/HEVANlamo/i);
  });

  it('has no legacy support@tapcheck.app address', () => {
    expect(cfg).not.toMatch(/support@tapcheck\.app/i);
    expect(privacy).not.toMatch(/support@tapcheck\.app/i);
  });
});
