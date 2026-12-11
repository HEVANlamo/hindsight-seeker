#!/usr/bin/env node
/**
 * Hindsight Key-Leak Scanner
 *
 * Scans the repository source/config files AND (when --apk <path> is provided)
 * parses the Android APK ZIP Central Directory in memory (avoiding Windows
 * case-insensitive filename collisions on AAPT2 entries like res/2F.xml vs res/2f.xml)
 * to scan Hermes bytecode (assets/index.android.bundle), DEX pools (classes*.dex),
 * res/**, assets/**, and AndroidManifest.xml for leaked keys or private RPC URLs.
 *
 * Usage:
 *   node scripts/verify_no_leaked_keys.mjs
 *   node scripts/verify_no_leaked_keys.mjs --apk path/to/app.apk
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

const REPO_EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.wrangler',
  '.expo',
  'coverage',
  'android',
  'ios',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
]);

const GITIGNORED_LOCAL_SECRET_FILES = new Set([
  'apps/proxy/.dev.vars',
  '.dev.vars',
  '.env',
  '.env.local',
]);

const REPO_EXCLUDED_RELATIVE_PATHS = new Set([
  'scripts/verify_no_leaked_keys.mjs',
  'package-lock.json',
]);

const BINARY_IMAGE_OR_ASSET_EXTS = new Set([
  '.apk',
  '.aab',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.keystore',
  '.jks',
  '.so',
  '.jar',
  '.pyc',
  '.pyo',
  '.npz',
  '.npy',
  '.parquet',
  '.pt',
  '.pth',
  '.onnx',
  '.pkl',
  '.bin',
  '.sqlite',
  '.db',
  '.gz',
  '.zip',
]);

// Constructed dynamically so this scanner file never triggers naive self-matches.
const CG_KEY_PREFIX = 'CG' + '-';
const HEADER_PRO = ['x', 'cg', 'pro', 'api', 'key'].join('-');
const HEADER_DEMO = ['x', 'cg', 'demo', 'api', 'key'].join('-');
const HEADER_X_API_KEY = ['x', 'api', 'key'].join('-');
const ENV_CG_KEY = ['COINGECKO', 'API', 'KEY'].join('_');
const ENV_CG_PRO_KEY = ['COINGECKO', 'PRO', 'API', 'KEY'].join('_');
const ENV_CG_DEMO_KEY = ['COINGECKO', 'DEMO', 'API', 'KEY'].join('_');
const ENV_RPC_URL = ['SOLANA', 'MAINNET', 'RPC', 'URL'].join('_');
const ENV_HELIUS_RPC_URL = ['HELIUS', 'RPC', 'URL'].join('_');
const ENV_JUPITER_KEY = ['JUPITER', 'API', 'KEY'].join('_');
const ENV_JUP_KEY = ['JUP', 'API', 'KEY'].join('_');
const ENV_BIRDEYE_KEY = ['BIRDEYE', 'API', 'KEY'].join('_');
const ENV_HELIUS_KEY = ['HELIUS', 'API', 'KEY'].join('_');
const ENV_SOLSCAN_KEY = ['SOLSCAN', 'API', 'KEY'].join('_');
const ENV_CRYPTOPANIC_KEY = ['CRYPTOPANIC', 'API', 'KEY'].join('_');
const ENV_CF_TOKEN = ['CLOUDFLARE', 'API', 'TOKEN'].join('_');
const ENV_CF_SHORT_TOKEN = ['CF', 'API', 'TOKEN'].join('_');
const ENV_CF_KEY = ['CLOUDFLARE', 'API', 'KEY'].join('_');
const ENV_CF_GLOBAL_KEY = ['CLOUDFLARE', 'GLOBAL', 'API', 'KEY'].join('_');
const ENV_CF_SHORT_KEY = ['CF', 'API', 'KEY'].join('_');
const ENV_DEVNET_RPC_URL = ['SOLANA', 'DEVNET', 'RPC', 'URL'].join('_');
const ENV_EXPO_TOKEN = ['EXPO', 'TOKEN'].join('_');
const ENV_EXPO_ACCESS_TOKEN = ['EXPO', 'ACCESS', 'TOKEN'].join('_');
const ENV_EAS_TOKEN = ['EAS', 'TOKEN'].join('_');
const GH_PAT_PREFIX = 'ghp' + '_';
const GH_FINE_PAT_PREFIX = 'github_pat' + '_';

const PLACEHOLDER_VALUE_RE =
  /^(?:your[_-]|example|placeholder|dummy|mock|fake|test[_-]|changeme|xxx|<[^>]+>|\$\{|ExponentPushToken)/i;

const PRIVATE_RPC_RULES = [
  {
    name: 'Helius private RPC URL',
    regex: /helius-rpc\.com[^\s"'`]*\?api[-_]?key=([A-Za-z0-9_-]{8,})/gi,
  },
  {
    name: 'Helius XYZ private RPC URL',
    regex: /rpc\.helius\.xyz[^\s"'`]*(?:api[-_]?key=([A-Za-z0-9_-]{8,})|\/([A-Za-z0-9_-]{12,}))/gi,
  },
  {
    name: 'Helius API URL with embedded key',
    regex: /api(?:-[a-z]+)?\.helius\.xyz[^\s"'`]*[?&]api[-_]?key=([A-Za-z0-9_-]{8,})/gi,
  },
  {
    name: 'Jupiter API URL with embedded key',
    regex: /api\.jup\.ag[^\s"'`]*[?&]api[-_]?key=([A-Za-z0-9_-]{8,})/gi,
  },
  {
    name: 'CoinGecko query param API key',
    regex: /coingecko\.com[^\s"'`]*[?&]x_cg_(?:pro|demo)_api_key=([A-Za-z0-9_-]{12,})/gi,
  },
  {
    name: 'Birdeye query param API key',
    regex: /birdeye\.so[^\s"'`]*[?&]api[-_]?key=([A-Za-z0-9_-]{12,})/gi,
  },
  {
    name: 'Alchemy private RPC URL',
    regex: /alchemy\.com\/v2\/([A-Za-z0-9_-]{10,})/gi,
  },
  {
    name: 'QuickNode private RPC URL',
    regex: /quic?knode\.pro\/([A-Za-z0-9_-]{10,})/gi,
  },
  {
    name: 'Syndica private RPC URL',
    regex: /syndica\.io\/api-key\/([A-Za-z0-9_-]{12,})/gi,
  },
  {
    name: 'Chainstack / GetBlock / Ankr private RPC URL',
    regex: /(?:core\.chainstack\.com|go\.getblock\.io|rpc\.ankr\.com\/solana)\/([A-Za-z0-9_-]{16,})/gi,
  },
  {
    name: 'Generic private RPC query param key',
    regex: /https?:\/\/[^\s"'`]*(?:rpc|solana|mainnet|devnet|syndica|drpc|chainstack|ankr|getblock)[^\s"'`]*[?&](?:api[-_]?key|apikey|auth[-_]?token|access[-_]?token)=([A-Za-z0-9._-]{10,})/gi,
  },
  {
    name: 'Shyft private RPC URL',
    regex: /shyft\.to[^\s"'`]*api_key=([A-Za-z0-9_-]{8,})/gi,
  },
  {
    name: 'Triton private RPC URL',
    regex: /triton\.one\/([A-Za-z0-9_-]{8,})/gi,
  },
];

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;

const CG_LITERAL_RE = new RegExp(`${CG_KEY_PREFIX}[A-Za-z0-9_-]{16,}`, 'g');

const HARDCODED_HEADER_LITERAL_RE = new RegExp(
  `(?:${HEADER_PRO}|${HEADER_DEMO})['"\`]?[ \\t]*\\]?[ \\t]*[:=][ \\t]*['"\`]([A-Za-z0-9_-]{12,})['"\`]`,
  'gi',
);

const HARDCODED_HEADER_SET_RE = new RegExp(
  `headers\\.set\\(\\s*['"\`](?:${HEADER_PRO}|${HEADER_DEMO})['"\`]\\s*,\\s*['"\`]([A-Za-z0-9_-]{12,})['"\`]`,
  'gi',
);

const CURL_CG_HEADER_RE = new RegExp(
  `['"\`](?:${HEADER_PRO}|${HEADER_DEMO}):[ \\t]*([A-Za-z0-9_-]{12,})['"\`]`,
  'gi',
);

const HARDCODED_ENV_ASSIGN_RE = new RegExp(
  `${ENV_CG_KEY}[ \\t]*[:=][ \\t]*['"\`]?([A-Za-z0-9_-]{12,})['"\`]?`,
  'gi',
);

const HARDCODED_RPC_ASSIGN_RE = new RegExp(
  `${ENV_RPC_URL}[ \\t]*[:=][ \\t]*['"\`]?(https?:\\/\\/[^\\s'"\`]+)['"\`]?`,
  'gi',
);

const HARDCODED_DEVNET_RPC_ASSIGN_RE = new RegExp(
  `${ENV_DEVNET_RPC_URL}[ \\t]*[:=][ \\t]*['"\`]?(https?:\\/\\/[^\\s'"\`]+)['"\`]?`,
  'gi',
);

const HARDCODED_HELIUS_RPC_ASSIGN_RE = new RegExp(
  `${ENV_HELIUS_RPC_URL}[ \\t]*[:=][ \\t]*['"\`]?(https?:\\/\\/[^\\s'"\`]+)['"\`]?`,
  'gi',
);

const THIRD_PARTY_ENV_RULES = [
  ENV_CG_PRO_KEY,
  ENV_CG_DEMO_KEY,
  ENV_JUPITER_KEY,
  ENV_JUP_KEY,
  ENV_BIRDEYE_KEY,
  ENV_HELIUS_KEY,
  ENV_SOLSCAN_KEY,
  ENV_CRYPTOPANIC_KEY,
  ENV_CF_TOKEN,
  ENV_CF_SHORT_TOKEN,
  ENV_CF_KEY,
  ENV_CF_GLOBAL_KEY,
  ENV_CF_SHORT_KEY,
  ENV_EXPO_TOKEN,
  ENV_EXPO_ACCESS_TOKEN,
  ENV_EAS_TOKEN,
].map((envName) => ({
  envName,
  regex: new RegExp(
    `${envName}[ \\t]*[:=][ \\t]*['"\`]?([A-Za-z0-9._-]{16,})['"\`]?`,
    'gi',
  ),
}));

const X_API_KEY_HEX32_RE = new RegExp(
  `['"\`]?${HEADER_X_API_KEY}['"\`]?[ \\t]*[:=][ \\t]*['"\`]([0-9a-f]{32})['"\`]`,
  'gi',
);

const BIRDEYE_X_API_KEY_RE = new RegExp(
  `birdeye[^\\n]{0,80}${HEADER_X_API_KEY}['"\`]?[ \\t]*[:=][ \\t]*['"\`]([A-Za-z0-9._-]{16,})['"\`]`,
  'gi',
);

const JUPITER_X_API_KEY_RE = new RegExp(
  `(?:jup\\.ag|jupiter)[^\\n]{0,80}${HEADER_X_API_KEY}['"\`]?[ \\t]*[:=][ \\t]*['"\`]([A-Za-z0-9._-]{16,})['"\`]`,
  'gi',
);

const EXPO_BEARER_TOKEN_RE =
  /expo\.dev[^\n]{0,80}Authorization['"`]?[ \t]*[:=][ \t]*['"`]Bearer[ \t]+([A-Za-z0-9._-]{20,})['"`]/gi;

const CLOUDFLARE_BEARER_TOKEN_RE =
  /api\.cloudflare\.com[^\n]{0,120}Authorization['"`]?[ \t]*[:=][ \t]*['"`]?Bearer[ \t]+([A-Za-z0-9._-]{24,})(?:['"`\s]|$)/gi;

const CLOUDFLARE_X_AUTH_KEY_RE =
  /['"`]?X-Auth-Key['"`]?[ \t]*[:=][ \t]*['"`]([0-9a-f]{32,40})['"`]/gi;

const GITHUB_PAT_RE = new RegExp(
  `(?:${GH_PAT_PREFIX}[A-Za-z0-9]{36}|${GH_FINE_PAT_PREFIX}[A-Za-z0-9_]{22,})`,
  'g',
);

const SOLANA_JSON_KEYPAIR_RE =
  /(?:^|[\s:=])\[\s*(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*){63}(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*\]/g;

const SOLANA_B58_PRIVATE_KEY_RE =
  /(?:SOLANA_PRIVATE_KEY|WALLET_PRIVATE_KEY|SIGNER_PRIVATE_KEY|KEYPAIR_SECRET|PRIVATE_KEY)[ \t]*[:=][ \t]*['"`]?([1-9A-HJ-NP-Za-km-z]{80,96})['"`]?/gi;

const WALLET_MNEMONIC_RE =
  /(?:SEED_PHRASE|WALLET_MNEMONIC|SOLANA_MNEMONIC)[ \t]*[:=][ \t]*['"`]([a-z]+(?:\s+[a-z]+){11,23})['"`]/gi;

function isPlaceholder(val) {
  return !val || PLACEHOLDER_VALUE_RE.test(val.trim());
}

function isPublicSolanaRpc(url) {
  return /^https:\/\/api\.(?:mainnet-beta|devnet|testnet)\.solana\.com\/?$/i.test(
    url.trim(),
  );
}

function isExampleOrLocalRpcUrl(url) {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|(?:[a-z0-9-]+\.)*example\.(?:com|org|net))(?:[:/?#]|$)/i.test(
    url.trim(),
  );
}

function scanRawContent(content, location, { isApk = false, isMobilePath = false } = {}) {
  const findings = [];

  // 1. CoinGecko CG-... literal keys
  for (const match of content.matchAll(CG_LITERAL_RE)) {
    const suffix = match[0].slice(CG_KEY_PREFIX.length);
    if (!isApk && isPlaceholder(suffix)) continue;
    findings.push({
      location,
      rule: 'CoinGecko API key literal (CG-...)',
      sample: `${match[0].slice(0, 8)}...`,
    });
  }

  // 2. PEM private keys
  if (PEM_PRIVATE_KEY_RE.test(content)) {
    findings.push({
      location,
      rule: 'PEM Private Key block',
      sample: '-----BEGIN ... PRIVATE KEY-----',
    });
  }

  // 3. Private RPC URLs with embedded keys/tokens
  for (const rpcRule of PRIVATE_RPC_RULES) {
    for (const match of content.matchAll(rpcRule.regex)) {
      const token = match[1] ?? match[2] ?? '';
      if (!isPlaceholder(token)) {
        findings.push({
          location,
          rule: rpcRule.name,
          sample: match[0].slice(0, 48),
        });
      }
    }
  }

  // 4. Hardcoded CoinGecko header values (dot, object literal, bracket, headers.set, and curl/HTTP string)
  for (const match of content.matchAll(HARDCODED_HEADER_LITERAL_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded CoinGecko API key header value',
        sample: `${match[0].slice(0, 32)}...`,
      });
    }
  }
  for (const match of content.matchAll(HARDCODED_HEADER_SET_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded CoinGecko API key headers.set value',
        sample: `${match[0].slice(0, 32)}...`,
      });
    }
  }
  for (const match of content.matchAll(CURL_CG_HEADER_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded CoinGecko HTTP header string',
        sample: `${match[0].slice(0, 32)}...`,
      });
    }
  }

  // 5. Hardcoded COINGECKO_API_KEY value assignments
  for (const match of content.matchAll(HARDCODED_ENV_ASSIGN_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: `Hardcoded ${ENV_CG_KEY} value`,
        sample: `${ENV_CG_KEY}=...`,
      });
    }
  }

  // 6. Hardcoded non-public SOLANA_MAINNET_RPC_URL / SOLANA_DEVNET_RPC_URL / HELIUS_RPC_URL assignments
  for (const match of content.matchAll(HARDCODED_RPC_ASSIGN_RE)) {
    const url = match[1] ?? '';
    if (!isPlaceholder(url) && !isPublicSolanaRpc(url)) {
      findings.push({
        location,
        rule: `Non-public ${ENV_RPC_URL} assignment`,
        sample: url.slice(0, 48),
      });
    }
  }
  for (const match of content.matchAll(HARDCODED_DEVNET_RPC_ASSIGN_RE)) {
    const url = match[1] ?? '';
    if (!isPlaceholder(url) && !isPublicSolanaRpc(url) && !isExampleOrLocalRpcUrl(url)) {
      findings.push({
        location,
        rule: `Non-public ${ENV_DEVNET_RPC_URL} assignment`,
        sample: url.slice(0, 48),
      });
    }
  }
  for (const match of content.matchAll(HARDCODED_HELIUS_RPC_ASSIGN_RE)) {
    const url = match[1] ?? '';
    if (!isPlaceholder(url) && !isPublicSolanaRpc(url)) {
      findings.push({
        location,
        rule: `Non-public ${ENV_HELIUS_RPC_URL} assignment`,
        sample: url.slice(0, 48),
      });
    }
  }

  // 7. Hardcoded third-party & infra API keys/tokens (CoinGecko, Jupiter, Birdeye, Helius, Solscan, CryptoPanic, Cloudflare, Expo/EAS)
  for (const rule of THIRD_PARTY_ENV_RULES) {
    for (const match of content.matchAll(rule.regex)) {
      const val = match[1] ?? '';
      if (!isPlaceholder(val)) {
        findings.push({
          location,
          rule: `Hardcoded ${rule.envName} value`,
          sample: `${rule.envName}=...`,
        });
      }
    }
  }

  // 8. Birdeye / Jupiter x-api-key header literals & Expo Bearer tokens
  for (const match of content.matchAll(X_API_KEY_HEX32_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: `Hardcoded ${HEADER_X_API_KEY} 32-hex literal`,
        sample: `${HEADER_X_API_KEY}: ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(BIRDEYE_X_API_KEY_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: `Hardcoded Birdeye ${HEADER_X_API_KEY} header value`,
        sample: `${HEADER_X_API_KEY}: ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(JUPITER_X_API_KEY_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: `Hardcoded Jupiter ${HEADER_X_API_KEY} header value`,
        sample: `${HEADER_X_API_KEY}: ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(EXPO_BEARER_TOKEN_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded Expo Bearer token',
        sample: `Bearer ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(CLOUDFLARE_BEARER_TOKEN_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded Cloudflare Bearer token',
        sample: `Bearer ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(CLOUDFLARE_X_AUTH_KEY_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded Cloudflare X-Auth-Key',
        sample: `X-Auth-Key: ${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(GITHUB_PAT_RE)) {
    if (!isPlaceholder(match[0])) {
      findings.push({
        location,
        rule: 'Hardcoded GitHub Personal Access Token',
        sample: `${match[0].slice(0, 10)}...`,
      });
    }
  }

  // 9. Solana private key & mnemonic patterns (64-byte JSON keypair array, base58 secret key, seed phrase)
  for (const match of content.matchAll(SOLANA_JSON_KEYPAIR_RE)) {
    findings.push({
      location,
      rule: 'Solana 64-byte JSON keypair array',
      sample: `${match[0].trim().slice(0, 28)}...`,
    });
  }
  for (const match of content.matchAll(SOLANA_B58_PRIVATE_KEY_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded Solana base58 private key',
        sample: `${val.slice(0, 8)}...`,
      });
    }
  }
  for (const match of content.matchAll(WALLET_MNEMONIC_RE)) {
    const val = match[1] ?? '';
    if (!isPlaceholder(val)) {
      findings.push({
        location,
        rule: 'Hardcoded wallet mnemonic / seed phrase',
        sample: `${val.split(/\s+/).slice(0, 2).join(' ')} ...`,
      });
    }
  }

  // 10. Strict APK & apps/mobile rules: mobile bundle must NEVER reference secret headers or secret env var names
  if (isApk || isMobilePath) {
    const forbiddenMobileRefs = [
      { re: new RegExp(HEADER_PRO, 'i'), label: `Forbidden mobile reference to ${HEADER_PRO}` },
      { re: new RegExp(HEADER_DEMO, 'i'), label: `Forbidden mobile reference to ${HEADER_DEMO}` },
      { re: new RegExp(ENV_CG_KEY), label: `Forbidden mobile reference to ${ENV_CG_KEY}` },
      { re: new RegExp(ENV_CG_PRO_KEY), label: `Forbidden mobile reference to ${ENV_CG_PRO_KEY}` },
      { re: new RegExp(ENV_CG_DEMO_KEY), label: `Forbidden mobile reference to ${ENV_CG_DEMO_KEY}` },
      { re: new RegExp(ENV_RPC_URL), label: `Forbidden mobile reference to ${ENV_RPC_URL}` },
      { re: new RegExp(ENV_HELIUS_RPC_URL), label: `Forbidden mobile reference to ${ENV_HELIUS_RPC_URL}` },
      { re: new RegExp(ENV_JUPITER_KEY), label: `Forbidden mobile reference to ${ENV_JUPITER_KEY}` },
      { re: new RegExp(ENV_JUP_KEY), label: `Forbidden mobile reference to ${ENV_JUP_KEY}` },
      { re: new RegExp(ENV_BIRDEYE_KEY), label: `Forbidden mobile reference to ${ENV_BIRDEYE_KEY}` },
      { re: new RegExp(ENV_HELIUS_KEY), label: `Forbidden mobile reference to ${ENV_HELIUS_KEY}` },
      { re: new RegExp(ENV_SOLSCAN_KEY), label: `Forbidden mobile reference to ${ENV_SOLSCAN_KEY}` },
      { re: new RegExp(ENV_CRYPTOPANIC_KEY), label: `Forbidden mobile reference to ${ENV_CRYPTOPANIC_KEY}` },
      { re: new RegExp(ENV_CF_TOKEN), label: `Forbidden mobile reference to ${ENV_CF_TOKEN}` },
      { re: new RegExp(ENV_CF_SHORT_TOKEN), label: `Forbidden mobile reference to ${ENV_CF_SHORT_TOKEN}` },
      { re: new RegExp(ENV_CF_KEY), label: `Forbidden mobile reference to ${ENV_CF_KEY}` },
      { re: new RegExp(ENV_CF_GLOBAL_KEY), label: `Forbidden mobile reference to ${ENV_CF_GLOBAL_KEY}` },
      { re: new RegExp(ENV_CF_SHORT_KEY), label: `Forbidden mobile reference to ${ENV_CF_SHORT_KEY}` },
      { re: new RegExp(ENV_DEVNET_RPC_URL), label: `Forbidden mobile reference to ${ENV_DEVNET_RPC_URL}` },
      { re: new RegExp(ENV_EXPO_TOKEN), label: `Forbidden mobile reference to ${ENV_EXPO_TOKEN}` },
      { re: new RegExp(ENV_EXPO_ACCESS_TOKEN), label: `Forbidden mobile reference to ${ENV_EXPO_ACCESS_TOKEN}` },
      { re: new RegExp(ENV_EAS_TOKEN), label: `Forbidden mobile reference to ${ENV_EAS_TOKEN}` },
    ];
    for (const check of forbiddenMobileRefs) {
      if (check.re.test(content)) {
        findings.push({
          location,
          rule: check.label,
          sample: check.re.source,
        });
      }
    }
  }

  return findings;
}

function mergeUniqueFindings(target, incoming) {
  for (const f of incoming) {
    if (!target.some((existing) => existing.rule === f.rule && existing.sample === f.sample)) {
      target.push(f);
    }
  }
}

/**
 * Scan text content (either UTF-8 source or decoded latin1/utf16le/ASCII from APK binary),
 * including percent-decoded forms (e.g. CG%2D...).
 */
export function scanContentForSecrets(content, location, opts = {}) {
  const findings = scanRawContent(content, location, opts);

  if (/%[0-9A-Fa-f]{2}/.test(content)) {
    const urlDecoded = content.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    if (urlDecoded !== content) {
      mergeUniqueFindings(findings, scanRawContent(urlDecoded, `${location}#urldecoded`, opts));
    }
  }

  return findings;
}

function getGitTrackedFiles(repoRoot) {
  try {
    const stdout = execFileSync('git', ['ls-files'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return new Set(
      stdout
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/\\/g, '/'))
        .filter(Boolean),
    );
  } catch {
    return null;
  }
}

export function scanRepository(repoRoot) {
  const findings = [];
  const trackedFiles = getGitTrackedFiles(repoRoot);

  function walkRepo(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(repoRoot, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (REPO_EXCLUDED_DIRS.has(entry.name)) continue;
        walkRepo(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (REPO_EXCLUDED_RELATIVE_PATHS.has(relPath)) continue;

      const isLocalSecretFile =
        /(?:^|\/)\.env(?:\.(?!example$)[^/]+)?$/i.test(relPath) ||
        /(?:^|\/)\.dev\.vars$/i.test(relPath);
      if (isLocalSecretFile) {
        if (trackedFiles && trackedFiles.has(relPath)) {
          findings.push({
            location: relPath,
            rule: 'Tracked local secret/env file in git',
            sample: relPath,
          });
        } else if (GITIGNORED_LOCAL_SECRET_FILES.has(relPath)) {
          continue;
        }
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_IMAGE_OR_ASSET_EXTS.has(ext)) continue;

      const content = fs.readFileSync(fullPath, 'utf8');
      const isMobilePath = relPath.startsWith('apps/mobile/');
      findings.push(...scanContentForSecrets(content, relPath, { isApk: false, isMobilePath }));
    }
  }

  walkRepo(repoRoot);
  return findings;
}

const APK_SKIP_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.so',
  '.jar',
]);

function isTargetApkEntry(entryName) {
  if (!entryName || entryName.endsWith('/')) return false;
  const normalized = entryName.replace(/\\/g, '/');
  const isTargetPath =
    /^AndroidManifest\.xml$/i.test(normalized) ||
    /^resources\.arsc$/i.test(normalized) ||
    /^classes\d*\.dex$/i.test(normalized) ||
    /^assets\//i.test(normalized) ||
    /^res\//i.test(normalized);
  if (!isTargetPath) return false;
  const ext = path.posix.extname(normalized).toLowerCase();
  return !APK_SKIP_EXTS.has(ext);
}

/**
 * Pure-Node ZIP Central Directory parser.
 * Reads case-sensitive APK entries (e.g. res/2F.xml + res/2f.xml) directly in memory
 * without touching Windows' case-insensitive filesystem.
 */
function readZipCentralDirectory(zipBuf) {
  const minEocdOffset = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minEocdOffset; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid APK/ZIP archive: End of Central Directory record not found.');
  }

  let totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  // ZIP64 fallback if counts/offsets overflow 32-bit fields
  if (
    (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) &&
    eocdOffset >= 20 &&
    zipBuf.readUInt32LE(eocdOffset - 20) === 0x07064b50
  ) {
    const zip64EocdOffset = Number(zipBuf.readBigUInt64LE(eocdOffset - 12));
    if (zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= zipBuf.length) {
      totalEntries = Number(zipBuf.readBigUInt64LE(zip64EocdOffset + 32));
      cdSize = Number(zipBuf.readBigUInt64LE(zip64EocdOffset + 40));
      cdOffset = Number(zipBuf.readBigUInt64LE(zip64EocdOffset + 48));
    }
  }

  const entries = [];
  let offset = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let idx = 0; idx < totalEntries && offset + 46 <= cdEnd; idx += 1) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x02014b50) {
      throw new Error(`Invalid ZIP Central Directory signature at offset ${offset}`);
    }

    const flags = zipBuf.readUInt16LE(offset + 8);
    const compressionMethod = zipBuf.readUInt16LE(offset + 10);
    let compressedSize = zipBuf.readUInt32LE(offset + 20);
    let uncompressedSize = zipBuf.readUInt32LE(offset + 24);
    const fileNameLen = zipBuf.readUInt16LE(offset + 28);
    const extraFieldLen = zipBuf.readUInt16LE(offset + 30);
    const commentLen = zipBuf.readUInt16LE(offset + 32);
    let localHeaderOffset = zipBuf.readUInt32LE(offset + 42);

    const nameStart = offset + 46;
    const nameEnd = nameStart + fileNameLen;
    const entryName = zipBuf.toString((flags & 0x0800) !== 0 ? 'utf8' : 'utf8', nameStart, nameEnd);

    // Parse ZIP64 extra field if needed
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      let exPos = nameEnd;
      const exEnd = nameEnd + extraFieldLen;
      while (exPos + 4 <= exEnd) {
        const headerId = zipBuf.readUInt16LE(exPos);
        const dataSize = zipBuf.readUInt16LE(exPos + 2);
        if (headerId === 0x0001) {
          let fieldPos = exPos + 4;
          if (uncompressedSize === 0xffffffff && fieldPos + 8 <= exPos + 4 + dataSize) {
            uncompressedSize = Number(zipBuf.readBigUInt64LE(fieldPos));
            fieldPos += 8;
          }
          if (compressedSize === 0xffffffff && fieldPos + 8 <= exPos + 4 + dataSize) {
            compressedSize = Number(zipBuf.readBigUInt64LE(fieldPos));
            fieldPos += 8;
          }
          if (localHeaderOffset === 0xffffffff && fieldPos + 8 <= exPos + 4 + dataSize) {
            localHeaderOffset = Number(zipBuf.readBigUInt64LE(fieldPos));
          }
          break;
        }
        exPos += 4 + dataSize;
      }
    }

    entries.push({
      entryName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    offset = nameEnd + extraFieldLen + commentLen;
  }

  return entries;
}

function readZipEntryBuffer(zipBuf, entry) {
  const { localHeaderOffset, compressionMethod, compressedSize } = entry;
  if (zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error(`Invalid ZIP Local File Header for ${entry.entryName}`);
  }
  const lfNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
  const lfExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
  const compressedSlice = zipBuf.subarray(dataStart, dataStart + compressedSize);

  if (compressionMethod === 0) {
    return compressedSlice;
  }
  if (compressionMethod === 8) {
    return zlib.inflateRawSync(compressedSlice);
  }
  throw new Error(`Unsupported ZIP compression method ${compressionMethod} for ${entry.entryName}`);
}

function scanBinaryBuffer(buf, relPath) {
  const latin1 = buf.toString('latin1');
  const findings = scanContentForSecrets(latin1, relPath, { isApk: true });

  // Also scan extracted printable ASCII runs (helps catch split/adjacent Hermes/DEX pool entries)
  const asciiRuns = latin1.match(/[\x20-\x7E]{6,}/g);
  if (asciiRuns && asciiRuns.length > 0) {
    mergeUniqueFindings(
      findings,
      scanContentForSecrets(asciiRuns.join('\n'), `${relPath}#ascii`, { isApk: true }),
    );
  }

  // Decode UTF-16LE (both even and 1-byte-shifted offsets) for compiled Android AXML & resources.arsc string pools
  const utf16Even = buf.toString('utf16le');
  mergeUniqueFindings(
    findings,
    scanContentForSecrets(utf16Even, `${relPath}#utf16le`, { isApk: true }),
  );
  if (buf.length > 1) {
    const utf16Odd = buf.subarray(1).toString('utf16le');
    mergeUniqueFindings(
      findings,
      scanContentForSecrets(utf16Odd, `${relPath}#utf16le-odd`, { isApk: true }),
    );
  }

  return findings;
}

export function scanApk(apkPath) {
  if (!fs.existsSync(apkPath)) {
    throw new Error(`APK file not found: ${apkPath}`);
  }

  const zipBuf = fs.readFileSync(path.resolve(apkPath));
  const entries = readZipCentralDirectory(zipBuf);
  const findings = [];
  let scannedFiles = 0;

  for (const entry of entries) {
    if (!isTargetApkEntry(entry.entryName)) {
      continue;
    }
    const normalizedName = entry.entryName.replace(/\\/g, '/');
    const entryBuf = readZipEntryBuffer(zipBuf, entry);
    scannedFiles += 1;
    findings.push(...scanBinaryBuffer(entryBuf, `apk:${normalizedName}`));
  }

  if (scannedFiles === 0) {
    throw new Error(`No scannable Android APK entries found in ${apkPath}`);
  }

  return { findings, scannedFiles };
}

function parseArgs(argv) {
  let apkPath = null;
  let repoRoot = DEFAULT_REPO_ROOT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apk' && argv[i + 1]) {
      apkPath = argv[i + 1];
      i += 1;
    } else if (arg === '--repo' && argv[i + 1]) {
      repoRoot = path.resolve(argv[i + 1]);
      i += 1;
    }
  }

  return { apkPath, repoRoot };
}

function main() {
  const { apkPath, repoRoot } = parseArgs(process.argv.slice(2));
  const repoFindings = scanRepository(repoRoot);
  let apkFindings = [];
  let apkScannedCount = 0;

  if (apkPath) {
    const apkResult = scanApk(apkPath);
    apkFindings = apkResult.findings;
    apkScannedCount = apkResult.scannedFiles;
  }

  const allFindings = [...repoFindings, ...apkFindings];
  if (allFindings.length > 0) {
    console.error(`FAILED: Found ${allFindings.length} leaked secret(s):`);
    for (const finding of allFindings) {
      console.error(` - [${finding.location}] ${finding.rule} (${finding.sample})`);
    }
    process.exit(1);
  }

  const apkMsg = apkPath ? ` and ${apkScannedCount} APK entries (${apkPath})` : '';
  console.log(`OK: 0 leaked secrets found across repository${apkMsg}.`);
  process.exit(0);
}

const isDirectCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectCli) {
  main();
}
