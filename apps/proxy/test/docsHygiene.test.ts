import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

const DOCS = [
  'README.md',
  'JUDGES.md',
  'SUBMISSION_GUIDE.md',
  'eval/BACKTEST_REPORT.md',
  'eval/HOW_IT_WORKS.md',
  'eval/MODEL_CARD.md',
];

describe('docs: evaluation-claim hygiene', () => {
  it('never calls the Nov 27 – Dec 9 window untouched', () => {
    for (const rel of DOCS) expect(read(rel), rel).not.toMatch(/untouched/i);
  });

  it('never claims to beat a prior round on every Test metric', () => {
    for (const rel of DOCS) {
      expect(read(rel), rel).not.toMatch(/beat(?:s|ing)?\s+Round\s+\d+\s+on\s+every/i);
    }
  });

  it('labels the Nov 27 – Dec 9 window as used for model selection', () => {
    for (const rel of ['README.md', 'JUDGES.md', 'eval/HOW_IT_WORKS.md', 'SUBMISSION_GUIDE.md', 'eval/MODEL_CARD.md']) {
      expect(read(rel), rel).toMatch(/Nov 27 – Dec 9, 2026[^\n]{0,40}used for model selection/);
    }
    expect(read('eval/BACKTEST_REPORT.md')).toContain('used for model selection');
  });

  it('every headline metric in README.md and JUDGES.md traces to eval/BACKTEST_REPORT.md and ensembleArtifacts.json', () => {
    const artifacts = JSON.parse(read('packages/shared/src/model/ensembleArtifacts.json')) as {
      datasetStats: {
        poolsCount: number;
        samplesTotal: number;
        trainCount: number;
        valCount: number;
        testCount: number;
        purgeGapHours: number;
      };
      testMetrics: {
        auc: Record<'drop4h' | 'drop12h' | 'drop24h' | 'upside24h', { ensemble: number }>;
        eceCalibrated: number;
        brierCalibrated: number;
        highConviction3of3PrecisionPct: number;
        highConviction3of3Count: number;
        baseDrop24hPct: number;
      };
    };

    const { datasetStats: ds, testMetrics: tm } = artifacts;
    const expectedValues = [
      String(ds.poolsCount),
      ds.samplesTotal.toLocaleString('en-US'),
      ds.trainCount.toLocaleString('en-US'),
      ds.valCount.toLocaleString('en-US'),
      ds.testCount.toLocaleString('en-US'),
      `${ds.purgeGapHours}h`,
      tm.auc.drop4h.ensemble.toFixed(4),
      tm.auc.drop12h.ensemble.toFixed(4),
      tm.auc.drop24h.ensemble.toFixed(4),
      tm.auc.upside24h.ensemble.toFixed(4),
      tm.eceCalibrated.toFixed(4),
      tm.brierCalibrated.toFixed(4),
      `${tm.highConviction3of3PrecisionPct.toFixed(2)}%`,
      tm.highConviction3of3Count.toLocaleString('en-US'),
      `${tm.baseDrop24hPct.toFixed(2)}%`,
    ];

    for (const rel of ['eval/BACKTEST_REPORT.md', 'README.md', 'JUDGES.md']) {
      const text = read(rel);
      for (const val of expectedValues) {
        expect(text, `${rel} missing ${val}`).toContain(val);
      }
    }
  });

  it('drops the headline +0.2056% vs +0.1361% edge claim (no committed bootstrap CIs)', () => {
    const bootstrapCommitted = ['eval', 'ml'].some((dir) =>
      /bootstrap/i.test(
        ['BACKTEST_REPORT.md', 'MODEL_CARD.md', 'HOW_IT_WORKS.md', 'benchmark_models.py']
          .map((f) => path.join(ROOT, dir, f))
          .filter(existsSync)
          .map((f) => readFileSync(f, 'utf8'))
          .join('\n'),
      ),
    );
    if (!bootstrapCommitted) {
      for (const rel of ['README.md', 'JUDGES.md']) {
        const text = read(rel);
        expect(text, rel).not.toMatch(/0\.2056%[^\n]*0\.1361%/);
        expect(text, rel).not.toMatch(/0\.1361%/);
      }
    }
  });

  it('states receipts and memo counts for track-record rows', () => {
    for (const rel of ['README.md', 'JUDGES.md']) {
      const text = read(rel);
      expect(text, rel).toMatch(/SHA-256 receipt/);
      expect(text, rel).toMatch(/0 of 50 carry an on-chain memo \(regenerated \d{4}-\d{2}-\d{2}/);
    }
  });
});

describe('docs: every link resolves', () => {
  it('relative markdown links in README/JUDGES/eval point at committed files', () => {
    const broken: string[] = [];
    for (const rel of DOCS) {
      const dir = path.dirname(path.join(ROOT, rel));
      for (const m of read(rel).matchAll(/\]\((\.{1,2}\/[^)#\s]+)(?:#[^)]*)?\)/g)) {
        if (!existsSync(path.resolve(dir, m[1]))) broken.push(`${rel} -> ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('judge-drawer endpoint inspector paths all map to a proxy route', () => {
    const drawer = read('apps/web/src/components/ArchitectureProofStrip.tsx');
    const paths = [...drawer.matchAll(/\bpath:\s*'(\/[^']*)'/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    const routes = [...read('apps/proxy/src/routes/api.ts').matchAll(/api\.get\('([^']+)'/g)].map(
      (m) => new RegExp(`^${m[1].replace(/:[A-Za-z]+/g, '[^/]+')}$`),
    );
    const unresolved = paths.filter((p) => !routes.some((re) => re.test(p)));
    expect(unresolved).toEqual([]);
  });

  it('relative asset and policy paths in dapp-store/config.yaml exist on disk', () => {
    const cfg = read('dapp-store/config.yaml');
    const cfgDir = path.join(ROOT, 'dapp-store');
    const relPaths = [...cfg.matchAll(/(?:privacy_policy_url|file|uri):\s*(\.{1,2}\/[^\s#]+)/g)]
      .map((m) => m[1])
      .filter((p) => !p.endsWith('app-release.apk'));
    expect(relPaths.length).toBeGreaterThan(0);
    const missing = relPaths.filter((p) => !existsSync(path.resolve(cfgDir, p)));
    expect(missing).toEqual([]);
  });
});
