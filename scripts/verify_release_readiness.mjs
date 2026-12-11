#!/usr/bin/env node
/**
 * Hindsight v5.0.0 — Automated Judge & Release Readiness Auditor
 *
 * Zero-dependency ESM script performing a pre-lock audit across:
 *   1. Zero-secrets verification (`scripts/verify_no_leaked_keys.mjs`)
 *   2. Legacy user-facing branding scan (`TapCheck`, `Risk X-Ray`, `Wallet Shield`)
 *   3. Clickable CoinGecko attribution across mobile, widget, and web
 *   4. ML artifact size budget (< 1.5 MB) and schema integrity
 *   5. Numeric consistency between `ensembleArtifacts.json` and `eval/` docs
 *   6. Copy quality & plain-language model guide (`eval/HOW_IT_WORKS.md` + anti-slop scan)
 *   7. Optional `--live` Cloudflare Worker probes (`/health`, track-record, SOL audit, model metrics)
 *
 * Usage:
 *   node scripts/verify_release_readiness.mjs
 *   node scripts/verify_release_readiness.mjs --live
 *   node scripts/verify_release_readiness.mjs --apk path/to/app-release.apk --live
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_API_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const MAX_ARTIFACT_BYTES = 1_500_000;

function parseArgs(argv) {
  let live = false;
  let apkPath = null;
  let apiUrl = DEFAULT_API_URL;
  let repoRoot = DEFAULT_REPO_ROOT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') {
      live = true;
    } else if (arg === '--apk' && argv[i + 1]) {
      apkPath = argv[i + 1];
      i += 1;
    } else if (arg === '--api-url' && argv[i + 1]) {
      apiUrl = argv[i + 1].replace(/\/+$/, '');
      i += 1;
    } else if (arg === '--repo' && argv[i + 1]) {
      repoRoot = path.resolve(argv[i + 1]);
      i += 1;
    }
  }

  return { live, apkPath, apiUrl, repoRoot };
}

function walkSourceFiles(dir, exts) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      results.push(...walkSourceFiles(fullPath, exts));
      continue;
    }
    if (!entry.isFile()) continue;
    if (/\.(?:test|spec)\.[jt]sx?$/.test(entry.name)) continue;
    if (exts.has(path.extname(entry.name).toLowerCase())) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripAllowedTechnicalIdentifiers(line) {
  return line
    .replace(/@tapcheck\/[a-z0-9_-]+/gi, '')
    .replace(/tapcheck-proxy/gi, '')
    .replace(/['"`]tapcheck-alerts['"`]/gi, '')
    .replace(/`tapcheck-risk-[^`]+`/gi, '')
    .replace(/com\.tapcheck\.app/gi, '')
    .replace(/support@tapcheck\.app/gi, '')
    .replace(/tapcheck:\/\//gi, '')
    .replace(/tapcheck:[a-z0-9:_-]+/gi, '')
    .replace(/TAPCHECK_[A-Z0-9_]+/g, '')
    .replace(/\b(?:use|handle|register|refresh|Use)TapCheck[A-Za-z0-9_]*\b/g, '')
    .replace(/\bTapCheck[A-Z][A-Za-z0-9_]*\b/g, '')
    .replace(/(?:testID|data-testid)\s*=\s*["'][^"']*["']/g, '')
    .replace(/\/\\bTapCheck\\b\/[gimuy]*/g, '');
}

function runCheck1ZeroSecrets(repoRoot, apkPath) {
  const repoScriptPath = path.join(repoRoot, 'scripts', 'verify_no_leaked_keys.mjs');
  const scriptPath = fs.existsSync(repoScriptPath)
    ? repoScriptPath
    : path.join(__dirname, 'verify_no_leaked_keys.mjs');
  const args = [scriptPath, '--repo', repoRoot];
  if (apkPath) {
    args.push('--apk', apkPath);
  }

  const res = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
  if (res.status !== 0) {
    return {
      ok: false,
      detail: output || `verify_no_leaked_keys.mjs exited with status ${res.status}`,
    };
  }
  return {
    ok: true,
    detail: output || '0 leaked secrets found',
  };
}

function runCheck2LegacyBranding(repoRoot) {
  const scanRoots = [
    path.join(repoRoot, 'apps', 'mobile', 'src'),
    path.join(repoRoot, 'apps', 'web', 'src'),
    path.join(repoRoot, 'eval'),
    path.join(repoRoot, 'dapp-store'),
  ];
  const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.md', '.yaml', '.yml']);
  const forbiddenRe = /\bTapCheck\b|\bRisk X-Ray\b|\bWallet Shield\b/i;

  const findings = [];
  let scannedFiles = 0;

  for (const rootDir of scanRoots) {
    const files = walkSourceFiles(rootDir, exts);
    for (const filePath of files) {
      scannedFiles += 1;
      const relPath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
      const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        const cleaned = stripAllowedTechnicalIdentifiers(line);
        if (forbiddenRe.test(cleaned)) {
          findings.push(`${relPath}:${idx + 1}: ${line.trim().slice(0, 120)}`);
        }
      });
    }
  }

  // SIWS branding guard in proxy wrangler.toml & seeker.ts
  const wranglerPath = path.join(repoRoot, 'apps', 'proxy', 'wrangler.toml');
  if (fs.existsSync(wranglerPath)) {
    scannedFiles += 1;
    const wranglerSrc = fs.readFileSync(wranglerPath, 'utf8');
    if (/tapcheck\.app/i.test(wranglerSrc)) {
      findings.push('apps/proxy/wrangler.toml: contains legacy tapcheck.app SIWS domain/URI');
    }
    if (!wranglerSrc.includes('SIWS_DOMAIN = "hindsight.tapcheck-proxy.workers.dev"')) {
      findings.push('apps/proxy/wrangler.toml: SIWS_DOMAIN must be "hindsight.tapcheck-proxy.workers.dev"');
    }
    if (!wranglerSrc.includes('SIWS_URI = "https://hindsight.tapcheck-proxy.workers.dev"')) {
      findings.push('apps/proxy/wrangler.toml: SIWS_URI must be "https://hindsight.tapcheck-proxy.workers.dev"');
    }
  }

  const seekerPath = path.join(repoRoot, 'apps', 'proxy', 'src', 'services', 'seeker.ts');
  if (fs.existsSync(seekerPath)) {
    scannedFiles += 1;
    const seekerSrc = fs.readFileSync(seekerPath, 'utf8');
    if (/tapcheck\.app/i.test(seekerSrc)) {
      findings.push('apps/proxy/src/services/seeker.ts: contains legacy tapcheck.app SIWS domain/URI');
    }
    if (!seekerSrc.includes('hindsight.tapcheck-proxy.workers.dev')) {
      findings.push('apps/proxy/src/services/seeker.ts: missing hindsight.tapcheck-proxy.workers.dev SIWS default');
    }
    if (!/statement:[^\n]*Hindsight/i.test(seekerSrc) || /statement:[^\n]*TapCheck/i.test(seekerSrc)) {
      findings.push('apps/proxy/src/services/seeker.ts: SIWS statement must reference Hindsight and not TapCheck');
    }
  }

  if (findings.length > 0) {
    return {
      ok: false,
      detail: `Found ${findings.length} legacy user-facing string(s) across ${scannedFiles} files:\n    - ${findings.join('\n    - ')}`,
    };
  }
  return {
    ok: true,
    detail: `0 forbidden legacy UI/copy strings across ${scannedFiles} files`,
  };
}

function runCheck3CoinGeckoAttribution(repoRoot) {
  const errors = [];

  const sharedConstPath = path.join(repoRoot, 'packages', 'shared', 'src', 'constants.ts');
  const webTokensPath = path.join(repoRoot, 'apps', 'web', 'src', 'lib', 'tokens.ts');
  const sharedConst = fs.existsSync(sharedConstPath)
    ? fs.readFileSync(sharedConstPath, 'utf8')
    : '';
  const webTokens = fs.existsSync(webTokensPath)
    ? fs.readFileSync(webTokensPath, 'utf8')
    : '';

  const sharedHasLabel = sharedConst.includes('Data powered by CoinGecko');
  const sharedHasUrl = sharedConst.includes('coingecko.com');
  if (!sharedHasLabel || !sharedHasUrl) {
    errors.push(
      'packages/shared/src/constants.ts missing Data powered by CoinGecko or coingecko.com URL',
    );
  }

  const webTokensHasUrl =
    /COINGECKO_API_URL\s*=\s*['"][^'"]*coingecko\.com[^'"]*['"]/.test(webTokens);
  if (!webTokensHasUrl) {
    errors.push('apps/web/src/lib/tokens.ts missing COINGECKO_API_URL with coingecko.com');
  }

  const targets = [
    {
      rel: 'apps/mobile/src/components/CoinGeckoAttribution.tsx',
      hasLabel: (src) =>
        src.includes('Data powered by CoinGecko') ||
        (src.includes('COINGECKO_ATTRIBUTION.LABEL') && sharedHasLabel),
      hasUrl: (src) =>
        src.includes('coingecko.com') ||
        (src.includes('COINGECKO_ATTRIBUTION.COINGECKO_API_URL') && sharedHasUrl),
      isClickable: (src) => src.includes('Linking.openURL') || src.includes('openUrl('),
    },
    {
      rel: 'apps/mobile/src/widget/TapCheckWidget.tsx',
      hasLabel: (src) => src.includes('Data powered by CoinGecko'),
      hasUrl: (src) => src.includes('coingecko.com'),
      isClickable: (src) => src.includes('OPEN_URI'),
    },
    {
      rel: 'apps/web/src/components/LiveSellCheckHero.tsx',
      hasLabel: (src) => src.includes('Data powered by CoinGecko'),
      hasUrl: (src) =>
        src.includes('coingecko.com') || (src.includes('COINGECKO_API_URL') && webTokensHasUrl),
      isClickable: (src) => /<a\b/.test(src),
    },
    {
      rel: 'apps/web/src/components/LiveTrackRecordSection.tsx',
      hasLabel: (src) => src.includes('Data powered by CoinGecko'),
      hasUrl: (src) =>
        src.includes('coingecko.com') || (src.includes('COINGECKO_API_URL') && webTokensHasUrl),
      isClickable: (src) => /<a\b/.test(src),
    },
    {
      rel: 'apps/web/src/components/SiteFooter.tsx',
      hasLabel: (src) => src.includes('Data powered by CoinGecko'),
      hasUrl: (src) =>
        src.includes('coingecko.com') || (src.includes('COINGECKO_API_URL') && webTokensHasUrl),
      isClickable: (src) => /<a\b/.test(src),
    },
  ];

  for (const target of targets) {
    const absPath = path.join(repoRoot, target.rel);
    if (!fs.existsSync(absPath)) {
      errors.push(`${target.rel} does not exist`);
      continue;
    }
    const src = fs.readFileSync(absPath, 'utf8');
    if (!target.hasLabel(src)) {
      errors.push(`${target.rel} missing "Data powered by CoinGecko" label`);
    }
    if (!target.hasUrl(src)) {
      errors.push(`${target.rel} missing coingecko.com link URL`);
    }
    if (!target.isClickable(src)) {
      errors.push(`${target.rel} attribution link is not clickable`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, detail: errors.join('; ') };
  }
  return {
    ok: true,
    detail: 'Clickable "Data powered by CoinGecko" + coingecko.com verified across mobile, widget & web (5/5 surfaces)',
  };
}

function runCheck4ArtifactBudget(repoRoot) {
  const artifactPath = path.join(
    repoRoot,
    'packages',
    'shared',
    'src',
    'model',
    'ensembleArtifacts.json',
  );
  if (!fs.existsSync(artifactPath)) {
    return { ok: false, detail: 'Missing packages/shared/src/model/ensembleArtifacts.json' };
  }

  const raw = fs.readFileSync(artifactPath, 'utf8');
  const bytes = Buffer.byteLength(raw, 'utf8');
  let artifact;
  try {
    artifact = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      detail: `Failed to parse ensembleArtifacts.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const errors = [];
  if (bytes >= MAX_ARTIFACT_BYTES) {
    errors.push(`Uncompressed size ${bytes} bytes exceeds ${MAX_ARTIFACT_BYTES} byte budget`);
  }

  const stats = artifact?.datasetStats;
  if (!stats || typeof stats !== 'object') {
    errors.push('Missing datasetStats object');
  } else {
    if (typeof stats.purgeGapHours !== 'number' || stats.purgeGapHours < 24) {
      errors.push(`datasetStats.purgeGapHours must be >= 24 (got ${stats.purgeGapHours})`);
    }
    for (const key of ['poolsCount', 'samplesTotal', 'trainCount', 'valCount', 'testCount']) {
      if (typeof stats[key] !== 'number' || stats[key] <= 0) {
        errors.push(`datasetStats.${key} must be > 0 (got ${stats[key]})`);
      }
    }
  }

  const parity = artifact?.parityCheck;
  if (
    !parity ||
    typeof parity !== 'object' ||
    !Array.isArray(parity.sampleSeq) ||
    !Array.isArray(parity.sampleTab) ||
    !parity.expected ||
    typeof parity.expected !== 'object'
  ) {
    errors.push('Missing or incomplete parityCheck (expected sampleSeq, sampleTab, expected)');
  }

  const testMetrics = artifact?.testMetrics;
  if (
    !testMetrics ||
    typeof testMetrics !== 'object' ||
    !testMetrics.auc ||
    !testMetrics.pnlBacktest
  ) {
    errors.push('Missing or incomplete testMetrics (expected auc and pnlBacktest)');
  }

  if (errors.length > 0) {
    return { ok: false, detail: errors.join('; '), artifact: null, bytes };
  }

  return {
    ok: true,
    detail: `${bytes.toLocaleString('en-US')} bytes (< ${MAX_ARTIFACT_BYTES.toLocaleString('en-US')}), purgeGap=${stats.purgeGapHours}h, ${stats.poolsCount} pools, parityCheck & testMetrics valid`,
    artifact,
    bytes,
  };
}

function includesAny(text, candidates) {
  return candidates.some((candidate) => text.includes(candidate));
}

function runCheck5ReportConsistency(repoRoot, artifact, bytes) {
  if (!artifact) {
    return { ok: false, detail: 'Skipped because ensembleArtifacts.json failed schema check' };
  }

  const backtestPath = path.join(repoRoot, 'eval', 'BACKTEST_REPORT.md');
  const modelCardPath = path.join(repoRoot, 'eval', 'MODEL_CARD.md');
  if (!fs.existsSync(backtestPath) || !fs.existsSync(modelCardPath)) {
    return { ok: false, detail: 'Missing eval/BACKTEST_REPORT.md or eval/MODEL_CARD.md' };
  }

  const backtest = fs.readFileSync(backtestPath, 'utf8');
  const modelCard = fs.readFileSync(modelCardPath, 'utf8');
  const mismatches = [];

  const { datasetStats, testMetrics } = artifact;
  const assertIn = (docName, docText, label, candidates) => {
    if (!includesAny(docText, candidates)) {
      mismatches.push(`${docName} missing ${label} (expected one of: ${candidates.join(' | ')})`);
    }
  };

  // Dataset stats
  assertIn('eval/BACKTEST_REPORT.md', backtest, 'poolsCount', [String(datasetStats.poolsCount)]);
  assertIn('eval/MODEL_CARD.md', modelCard, 'poolsCount', [String(datasetStats.poolsCount)]);

  for (const key of ['samplesTotal', 'trainCount', 'valCount', 'testCount']) {
    const val = datasetStats[key];
    assertIn('eval/BACKTEST_REPORT.md', backtest, `datasetStats.${key}`, [
      val.toLocaleString('en-US'),
      String(val),
    ]);
  }

  assertIn('eval/BACKTEST_REPORT.md', backtest, 'purgeGapHours', [
    `${datasetStats.purgeGapHours}h`,
  ]);
  assertIn('eval/MODEL_CARD.md', modelCard, 'purgeGapHours', [
    `${datasetStats.purgeGapHours}-hour`,
    `${datasetStats.purgeGapHours}h`,
  ]);

  // AUC values
  for (const head of ['drop4h', 'drop12h', 'drop24h', 'upside24h']) {
    const ensVal = testMetrics.auc?.[head]?.ensemble;
    if (typeof ensVal === 'number') {
      const formatted = ensVal.toFixed(4);
      assertIn('eval/BACKTEST_REPORT.md', backtest, `auc.${head}.ensemble`, [formatted]);
      assertIn('eval/MODEL_CARD.md', modelCard, `auc.${head}.ensemble`, [formatted]);
    }
  }
  for (const modelKey of ['cnn', 'lgbm', 'analog']) {
    const val = testMetrics.auc?.drop24h?.[modelKey];
    if (typeof val === 'number') {
      const formatted = val.toFixed(4);
      assertIn('eval/BACKTEST_REPORT.md', backtest, `auc.drop24h.${modelKey}`, [formatted]);
      assertIn('eval/MODEL_CARD.md', modelCard, `auc.drop24h.${modelKey}`, [formatted]);
    }
  }

  // Calibration & 3/3 conviction precision
  for (const calKey of ['brierCalibrated', 'eceCalibrated']) {
    if (typeof testMetrics[calKey] === 'number' && Number.isFinite(testMetrics[calKey])) {
      const formatted = testMetrics[calKey].toFixed(4);
      assertIn('eval/BACKTEST_REPORT.md', backtest, calKey, [formatted]);
      assertIn('eval/MODEL_CARD.md', modelCard, calKey, [formatted]);
    }
  }

  if (typeof testMetrics.baseDrop24hPct === 'number') {
    const formatted = testMetrics.baseDrop24hPct.toFixed(2);
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'baseDrop24hPct', [formatted]);
    assertIn('eval/MODEL_CARD.md', modelCard, 'baseDrop24hPct', [formatted]);
  }
  if (typeof testMetrics.highConviction3of3PrecisionPct === 'number') {
    const formatted = testMetrics.highConviction3of3PrecisionPct.toFixed(2);
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'highConviction3of3PrecisionPct', [formatted]);
    assertIn('eval/MODEL_CARD.md', modelCard, 'highConviction3of3PrecisionPct', [formatted]);
  }
  if (typeof testMetrics.highConviction3of3Count === 'number') {
    const rawCount = String(testMetrics.highConviction3of3Count);
    const fmtCount = testMetrics.highConviction3of3Count.toLocaleString('en-US');
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'highConviction3of3Count', [fmtCount, rawCount]);
    assertIn('eval/MODEL_CARD.md', modelCard, 'highConviction3of3Count', [fmtCount, rawCount]);
  }

  // PnL backtest
  const pnl = testMetrics.pnlBacktest;
  if (pnl?.buyAndHold && typeof pnl.buyAndHold.meanReturn24hPct === 'number') {
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'pnl.buyAndHold.meanReturn24hPct', [
      pnl.buyAndHold.meanReturn24hPct.toFixed(4),
    ]);
  }
  if (pnl?.ensembleExit && typeof pnl.ensembleExit.meanReturn24hPct === 'number') {
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'pnl.ensembleExit.meanReturn24hPct', [
      pnl.ensembleExit.meanReturn24hPct.toFixed(4),
    ]);
  }
  if (pnl?.ensembleExit && typeof pnl.ensembleExit.riskAdjRatio === 'number') {
    assertIn('eval/BACKTEST_REPORT.md', backtest, 'pnl.ensembleExit.riskAdjRatio', [
      pnl.ensembleExit.riskAdjRatio.toFixed(4),
    ]);
  }

  // Artifact byte count check if MODEL_CARD.md cites bytes
  if (/\bbytes\b/i.test(modelCard)) {
    assertIn('eval/MODEL_CARD.md', modelCard, 'artifact byte count', [
      bytes.toLocaleString('en-US'),
      String(bytes),
    ]);
  }

  if (mismatches.length > 0) {
    return {
      ok: false,
      detail: `${mismatches.length} mismatch(es):\n    - ${mismatches.join('\n    - ')}`,
    };
  }
  return {
    ok: true,
    detail: 'eval/BACKTEST_REPORT.md and eval/MODEL_CARD.md match ensembleArtifacts.json',
  };
}

const BANNED_SLOP_RE =
  /\b(?:1-tap\s+(?:position|exit)\s+plan|neural\s+(?:ensemble|exit|tp\/sl|forecast)|causal\s+proof|(?:4\s+live\s+)?proof\s+tiles|quant\s+ensemble)\b/i;

function stripCommentsAndTechnicalForCopyCheck(source, ext) {
  let cleaned = source;
  if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
    cleaned = cleaned
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, (m) => m.replace(/[^\n]/g, ''))
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''));
  }

  return cleaned.split(/\r?\n/).map((line) => {
    if (ext === '.yaml' || ext === '.yml') {
      return line.replace(/^\s*#.*$/, '');
    }
    if (ext === '.md') {
      return line;
    }
    if (/^\s*import\b/.test(line)) {
      return '';
    }
    return line
      .replace(/^\s*\/\/.*$/, '')
      .replace(/\s+\/\/.*$/, '')
      .replace(/(?:testID|data-testid)\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/g, '')
      .replace(/\.replace\(\s*\/(?:\\.|[^/\\\n])+\/[dgimsuvy]*\s*,/g, '.replace(,')
      .replace(/\/\\b(?:\\.|[^/\\\n])+\\b\/[dgimsuvy]*/g, '');
  });
}

function runCheck6CopyQuality(repoRoot) {
  const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx']);
  const candidateFiles = [
    ...walkSourceFiles(path.join(repoRoot, 'apps', 'mobile', 'src'), codeExts),
    ...walkSourceFiles(path.join(repoRoot, 'apps', 'web', 'src'), codeExts),
  ];

  for (const relDoc of ['dapp-store/config.yaml', 'JUDGES.md']) {
    const absDoc = path.join(repoRoot, relDoc);
    if (fs.existsSync(absDoc)) {
      candidateFiles.push(absDoc);
    }
  }

  const findings = [];
  let scannedFiles = 0;

  for (const filePath of candidateFiles) {
    scannedFiles += 1;
    const relPath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
    const ext = path.extname(filePath).toLowerCase();
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = stripCommentsAndTechnicalForCopyCheck(raw, ext);
    lines.forEach((line, idx) => {
      const match = BANNED_SLOP_RE.exec(line);
      if (match) {
        findings.push(`${relPath}:${idx + 1}: matched "${match[0]}" in ${line.trim().slice(0, 120)}`);
      }
    });
  }

  const howItWorksRel = 'eval/HOW_IT_WORKS.md';
  const howItWorksPath = path.join(repoRoot, howItWorksRel);
  if (!fs.existsSync(howItWorksPath)) {
    findings.push(`${howItWorksRel}: missing plain-language model guide`);
  } else {
    const guideText = fs.readFileSync(howItWorksPath, 'utf8');
    if (guideText.trim().length === 0) {
      findings.push(`${howItWorksRel}: file is empty`);
    } else {
      const legacyRe = /\bTapCheck\b|\bRisk X-Ray\b|\bWallet Shield\b/i;
      const guideLines = guideText.split(/\r?\n/);
      guideLines.forEach((line, idx) => {
        if (legacyRe.test(stripAllowedTechnicalIdentifiers(line))) {
          findings.push(`${howItWorksRel}:${idx + 1}: legacy branding in ${line.trim().slice(0, 120)}`);
        }
      });
    }
  }

  if (findings.length > 0) {
    return {
      ok: false,
      detail: `Found ${findings.length} copy/guide issue(s) across ${scannedFiles} file(s):\n    - ${findings.join('\n    - ')}`,
    };
  }
  return {
    ok: true,
    detail: `0 banned AI-slop phrases across ${scannedFiles} files; ${howItWorksRel} present and brand-clean`,
  };
}

async function fetchJsonWithTimeout(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status} non-JSON response from ${url}`);
  }
  return { status: res.status, json };
}

async function runCheck7LiveProbes(apiUrl) {
  const failures = [];
  const notes = [];

  try {
    const health = await fetchJsonWithTimeout(`${apiUrl}/health`);
    if (health.status !== 200 || health.json?.ok !== true) {
      failures.push(`/health returned HTTP ${health.status}`);
    } else {
      if (health.json.coingeckoMode !== 'pro_analyst') {
        failures.push(`/health coingeckoMode=${health.json.coingeckoMode} (expected pro_analyst)`);
      }
      if (health.json.kvBound !== true) {
        failures.push(`/health kvBound=${health.json.kvBound} (expected true)`);
      }
      notes.push(`health=${health.json.coingeckoMode}`);
    }
  } catch (err) {
    failures.push(`/health probe failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const tr = await fetchJsonWithTimeout(`${apiUrl}/api/predictions/track-record`);
    if (
      tr.status !== 200 ||
      typeof tr.json?.totalLocked !== 'number' ||
      !Array.isArray(tr.json?.recentEntries)
    ) {
      failures.push(`/api/predictions/track-record returned invalid payload (HTTP ${tr.status})`);
    } else {
      notes.push(`trackRecord=${tr.json.totalLocked} locked`);
    }
  } catch (err) {
    failures.push(
      `/api/predictions/track-record probe failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const sol = await fetchJsonWithTimeout(`${apiUrl}/api/token/${SOL_MINT}/audit`);
    if (sol.status !== 200 || sol.json?.found !== true) {
      failures.push(`/api/token/SOL/audit returned HTTP ${sol.status} found=${sol.json?.found}`);
    } else {
      const rc = sol.json.rugCheck;
      if (!rc || rc.criticalRiskFlag !== false) {
        failures.push(
          `SOL rugCheck.criticalRiskFlag=${String(rc?.criticalRiskFlag)} (expected false)`,
        );
      }
      if (typeof rc?.rugScoreNormalized !== 'number' || rc.rugScoreNormalized >= 0.25) {
        failures.push(
          `SOL rugCheck.rugScoreNormalized=${String(rc?.rugScoreNormalized)} (expected numeric < 0.25; available=${String(rc?.available)}, reason=${String(rc?.unavailableReason ?? 'none')})`,
        );
      } else {
        notes.push(`SOL rugScoreNormalized=${rc.rugScoreNormalized}`);
      }
    }
  } catch (err) {
    failures.push(
      `/api/token/SOL/audit probe failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const metrics = await fetchJsonWithTimeout(`${apiUrl}/api/model/metrics`);
    if (
      metrics.status !== 200 ||
      typeof metrics.json?.datasetStats?.purgeGapHours !== 'number' ||
      metrics.json.datasetStats.purgeGapHours < 24 ||
      !metrics.json?.testMetrics
    ) {
      failures.push(`/api/model/metrics returned HTTP ${metrics.status} or invalid metrics`);
    } else {
      notes.push(`modelMetrics=v${metrics.json.version ?? '?'}`);
    }
  } catch (err) {
    failures.push(
      `/api/model/metrics probe failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const nonce = await fetchJsonWithTimeout(`${apiUrl}/api/seeker/nonce`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ walletAddress: SOL_MINT }),
    });
    if (nonce.status !== 200) {
      failures.push(`POST /api/seeker/nonce returned HTTP ${nonce.status} (expected 200)`);
    } else {
      if (nonce.json?.domain !== 'hindsight.tapcheck-proxy.workers.dev') {
        failures.push(`POST /api/seeker/nonce domain=${String(nonce.json?.domain)} (expected hindsight.tapcheck-proxy.workers.dev)`);
      }
      if (nonce.json?.uri !== 'https://hindsight.tapcheck-proxy.workers.dev') {
        failures.push(`POST /api/seeker/nonce uri=${String(nonce.json?.uri)} (expected https://hindsight.tapcheck-proxy.workers.dev)`);
      }
      const stmt = String(nonce.json?.statement ?? '');
      if (!stmt.includes('Hindsight') || /tapcheck\.app|\bTapCheck\b/i.test(stmt)) {
        failures.push(`POST /api/seeker/nonce statement has invalid branding: "${stmt}"`);
      }
      if (
        nonce.json?.domain === 'hindsight.tapcheck-proxy.workers.dev' &&
        nonce.json?.uri === 'https://hindsight.tapcheck-proxy.workers.dev' &&
        stmt.includes('Hindsight') &&
        !/tapcheck\.app|\bTapCheck\b/i.test(stmt)
      ) {
        notes.push('siwsNonce=200');
      }
    }
  } catch (err) {
    failures.push(
      `POST /api/seeker/nonce probe failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (failures.length > 0) {
    return {
      ok: false,
      detail: `${failures.length} live probe failure(s):\n    - ${failures.join('\n    - ')}`,
    };
  }
  return {
    ok: true,
    detail: `Live Cloudflare Worker probes passed (${notes.join(', ')})`,
  };
}

async function main() {
  const { live, apkPath, apiUrl, repoRoot } = parseArgs(process.argv.slice(2));
  console.log(`Hindsight Release-Readiness Audit (${repoRoot})`);

  const results = [];

  const c1 = runCheck1ZeroSecrets(repoRoot, apkPath);
  results.push({ name: '1. Zero-Secrets Audit', ...c1 });

  const c2 = runCheck2LegacyBranding(repoRoot);
  results.push({ name: '2. Legacy Branding Scan', ...c2 });

  const c3 = runCheck3CoinGeckoAttribution(repoRoot);
  results.push({ name: '3. CoinGecko Attribution', ...c3 });

  const c4 = runCheck4ArtifactBudget(repoRoot);
  results.push({ name: '4. ML Artifact Budget & Schema', ok: c4.ok, detail: c4.detail });

  const c5 = runCheck5ReportConsistency(repoRoot, c4.artifact, c4.bytes);
  results.push({ name: '5. Artifact-to-Report Consistency', ...c5 });

  const c6 = runCheck6CopyQuality(repoRoot);
  results.push({ name: '6. Copy Quality & Plain-Language Model Guide', ...c6 });

  if (live) {
    const c7 = await runCheck7LiveProbes(apiUrl);
    results.push({ name: `7. Live API Probes (${apiUrl})`, ...c7 });
  } else {
    console.log(
      '[SKIP] 7. Live API Probes (pass --live to verify live Cloudflare Worker endpoints)',
    );
  }

  let failedCount = 0;
  for (const r of results) {
    const tag = r.ok ? '[PASS]' : '[FAIL]';
    console.log(`${tag} ${r.name}: ${r.detail}`);
    if (!r.ok) failedCount += 1;
  }

  if (failedCount > 0) {
    console.error(`\nFAILED: ${failedCount} release-readiness check(s) failed.`);
    process.exit(1);
  }

  console.log('\nOK: All release-readiness checks passed.');
  process.exit(0);
}

main().catch((err) => {
  console.error(`FATAL: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
