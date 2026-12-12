import AsyncStorage from '@react-native-async-storage/async-storage'
import { type AlertRule, computePocketRiskScore, SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { requestWidgetUpdate } from 'react-native-android-widget'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSparklineSvg, TapCheckWidget } from './TapCheckWidget'
import {
  getPinnedWidgetSnapshot,
  savePinnedWidgetSnapshot,
  snapshotFromTokenAudit,
  syncAlarmsToWidget,
  WIDGET_SNAPSHOT_STORAGE_KEY,
} from './widgetStorage'
import { handleTapCheckWidgetTask } from './widgetTaskHandler'

vi.mock('react-native-android-widget', () => ({
  FlexWidget: ({ children, ...props }: Record<string, unknown>) =>
    React.createElement('FlexWidget', props, children as React.ReactNode),
  TextWidget: (props: Record<string, unknown>) => React.createElement('TextWidget', props),
  SvgWidget: (props: Record<string, unknown>) => React.createElement('SvgWidget', props),
  registerWidgetTaskHandler: vi.fn(),
  requestWidgetUpdate: vi.fn(async () => undefined),
}))

interface WidgetNode {
  type: unknown
  props: Record<string, unknown>
}

function collectNodes(node: unknown, out: WidgetNode[] = []): WidgetNode[] {
  if (!node || typeof node !== 'object') {
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectNodes(item, out)
    }
    return out
  }
  const el = node as { type?: unknown; props?: Record<string, unknown> }
  if (el.type !== undefined && el.props) {
    out.push({ type: el.type, props: el.props })
    if (el.props.children) {
      collectNodes(el.props.children, out)
    }
  }
  return out
}

function expandElementTree(element: React.ReactElement): WidgetNode[] {
  const rendered =
    typeof element.type === 'function'
      ? (element.type as (p: Record<string, unknown>) => React.ReactElement)(
          element.props as Record<string, unknown>,
        )
      : element
  return collectNodes(rendered)
}

describe('TapCheckWidget', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await AsyncStorage.clear()
  })

  it('starts on line 1 with the React Compiler opt-out directive', () => {
    const fileContent = fs.readFileSync(path.resolve(__dirname, 'TapCheckWidget.tsx'), 'utf8')
    const firstLine = fileContent.split(/\r?\n/)[0]?.trim()
    expect(firstLine).toBe("'use no memo';")
  })

  it('builds valid sparkline SVG, returns null for <2 valid points, and draws flat line without NaN when max === min', () => {
    expect(buildSparklineSvg([], '#30D158')).toBeNull()
    expect(buildSparklineSvg([1.25], '#30D158')).toBeNull()
    expect(buildSparklineSvg([Number.NaN, -1, 0, 1.5], '#30D158')).toBeNull()

    const flatSvg = buildSparklineSvg([2.5, 2.5, 2.5], '#30D158')
    expect(flatSvg).toBeTruthy()
    expect(flatSvg).not.toContain('NaN')
    expect(flatSvg).toContain('<polyline')
    expect(flatSvg).toContain('points="4,28 110,28 216,28"')

    const trendSvg = buildSparklineSvg([1.1, 1.3, 1.2, 1.5], '#30D158')
    expect(trendSvg).toBeTruthy()
    expect(trendSvg).not.toContain('NaN')
    expect(trendSvg).toContain('<svg width="220" height="56"')
    expect(trendSvg).toContain('<linearGradient')
    expect(trendSvg).toContain('<path')
    expect(trendSvg).toContain('<polyline')

    const aboveTargetSvg = buildSparklineSvg([1.1, 1.3, 1.2, 1.5], '#16A34A', 1.65, 'above')
    expect(aboveTargetSvg).toContain('stroke="#16A34A"')
    expect(aboveTargetSvg).toContain('stroke-dasharray="4,3"')

    const belowTargetSvg = buildSparklineSvg([1.1, 1.3, 1.2, 1.5], '#0EA5E9', 1.0, 'below')
    expect(belowTargetSvg).toContain('stroke="#0EA5E9"')
    expect(belowTargetSvg).toContain('stroke-dasharray="4,3"')
  })

  it('renders Sunlit Frosted Porcelain (#FAFBFD / #DCE5F2) widget with TextWidget fontSize >= 10, SvgWidget sparkline, and clickable CoinGecko/GeckoTerminal OPEN_URI links', () => {
    const tree = expandElementTree(
      React.createElement(TapCheckWidget, {
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          priceUsd: 1.23,
          priceChange24hPct: 4.5,
          riskScore: 88,
          overallStatus: 'SAFE',
          exitSlippagePct: -1.4,
          exit1kUsd: 986,
          sparklinePrices: [1.1, 1.15, 1.2, 1.23],
          updatedAt: '2026-12-06T09:00:00.000Z',
        },
      }),
    )

    const rootNode = tree[0]
    const rootStyle = rootNode?.props.style as { backgroundColor?: string; borderColor?: string }
    expect(rootStyle?.backgroundColor).toBe('#FAFBFD')
    expect(rootStyle?.borderColor).toBe('#DCE5F2')

    const svgNodes = tree.filter((n) => typeof n.props.svg === 'string')
    expect(svgNodes).toHaveLength(1)
    expect(String(svgNodes[0]?.props.svg)).toContain('<polyline')

    const textNodes = tree.filter((n) => typeof n.props.text === 'string')
    expect(textNodes.length).toBeGreaterThan(0)
    // Negative slippage (price improvement) clamps to 0.0% rather than showing Math.abs(-1.4) as a loss
    expect(textNodes.some((n) => n.props.text === '$1k sell 0.0%')).toBe(true)
    expect(textNodes.some((n) => String(n.props.text).includes('-1.4%'))).toBe(false)

    const positiveSlipTree = expandElementTree(
      React.createElement(TapCheckWidget, {
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          priceUsd: 1.23,
          priceChange24hPct: 4.5,
          riskScore: 88,
          overallStatus: 'SAFE',
          exitSlippagePct: 1.4,
          exit1kUsd: 986,
          sparklinePrices: [1.1, 1.15, 1.2, 1.23],
          updatedAt: '2026-12-06T09:00:00.000Z',
        },
      }),
    )
    expect(
      positiveSlipTree
        .filter((n) => typeof n.props.text === 'string')
        .some((n) => n.props.text === '$1k sell -1.4%'),
    ).toBe(true)
    const symbolNode = textNodes.find((n) => n.props.text === '$JUP')
    expect(symbolNode).toBeTruthy()
    expect((symbolNode?.props.style as { color?: string })?.color).toBe('#0B1220')

    for (const textNode of textNodes) {
      const style = textNode.props.style as { fontSize?: number } | undefined
      expect(style?.fontSize).toBeGreaterThanOrEqual(10)
    }

    const cgLink = textNodes.find((n) => n.props.text === 'Data powered by CoinGecko')
    expect(cgLink?.props.clickAction).toBe('OPEN_URI')
    expect(cgLink?.props.clickActionData).toEqual({ uri: 'https://www.coingecko.com/en/api' })

    const gtLink = textNodes.find((n) => n.props.text === 'GeckoTerminal')
    expect(gtLink?.props.clickAction).toBe('OPEN_URI')
    expect(gtLink?.props.clickActionData).toEqual({ uri: 'https://www.geckoterminal.com' })
  })

  it('omits gamification streak/rank/missed-delta clutter and prevents double $$ tickers ($WIF)', () => {
    const tree = expandElementTree(
      React.createElement(TapCheckWidget, {
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          priceUsd: 1.45,
          priceChange24hPct: 178.85,
          riskScore: null,
          overallStatus: 'WARN',
          missedDeltaUsd: 930,
          dailyStreakDays: 6,
          endlessBestStreak: 9,
          rankTier: 'ORACLE',
          tagline: 'The One That Got Away',
          sparklinePrices: [0.52, 0.9, 1.2, 1.45],
          updatedAt: '2026-12-07T00:00:00.000Z',
        },
      }),
    )

    const textNodes = tree.filter((n) => typeof n.props.text === 'string')
    const texts = textNodes.map((n) => String(n.props.text))
    expect(texts).toContain('$JUP')
    expect(texts).toContain('$1.45')
    expect(texts).toContain('24h +178.85%')
    expect(texts).toContain('+ Set Target')
    expect(texts).toContain('Hindsight')
    expect(texts).not.toContain('The One That Got Away')
    expect(texts).not.toContain('+$930 Missed')
    expect(texts.some((t) => t.includes('🔥') || t.includes('ORACLE') || t.includes('Best 9'))).toBe(
      false,
    )
    for (const node of textNodes) {
      expect((node.props.style as { fontSize?: number })?.fontSize).toBeGreaterThanOrEqual(10)
    }

    const wifTree = expandElementTree(
      React.createElement(TapCheckWidget, {
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: '$WIF',
          name: 'dogwifhat',
          priceUsd: 2.1,
          priceChange24hPct: 5,
          riskScore: 80,
          overallStatus: 'SAFE',
          updatedAt: '2026-12-07T00:00:00.000Z',
        },
      }),
    )
    const wifTexts = wifTree.filter((n) => typeof n.props.text === 'string').map((n) => n.props.text)
    expect(wifTexts).toContain('$WIF')
    expect(wifTexts).not.toContain('$$WIF')
  })

  it('persists pinned token snapshot with sparklinePrices in AsyncStorage and refreshes widget via requestWidgetUpdate', async () => {
    const riskScore = computePocketRiskScore({
      liquidityUsd: 800_000,
      top10HolderPct: 20,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 85,
      poolAgeHours: 720,
      h1Buys: 100,
      h1Sells: 60,
      priceDeviationBps: 10,
      priceChange24hPct: 2.5,
    })

    const mockAudit: TokenAuditResponse = {
      mint: SAMPLE_MINTS.SOL,
      found: true,
      pooled: true,
      token: {
        name: 'Wrapped SOL',
        symbol: 'SOL',
        decimals: 9,
        imageUrl: null,
        priceUsd: 195.42,
        fdvUsd: 100_000_000,
        marketCapUsd: 90_000_000,
        volume24hUsd: 20_000_000,
        priceChange24hPct: -1.25,
        coingeckoCoinId: 'solana',
      },
      primaryPool: null,
      pools: [],
      ohlcvHourly: {
        available: true,
        candles: [
          { timestamp: 1700000000, open: 190, high: 192, low: 189, close: 191.5, volume: 100 },
          { timestamp: 1700003600, open: 191.5, high: 196, low: 191, close: 195.42, volume: 200 },
        ],
      },
      recentTrades: { available: false, trades: [] },
      topHolders: { available: false, top10Pct: null, holders: null },
      holdersChart: { available: false, points: null },
      security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 85 },
      jupiterSpread: { available: true, deviationBps: 10, jupiterImpliedPriceUsd: 195.45 },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 998,
        exitSlippagePct: -0.2,
        exitLossUsd: 2,
        priceImpactPct: 0.2,
      },
      riskScore,
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-06T09:00:00.000Z',
      warnings: [],
    }

    const snap = snapshotFromTokenAudit(mockAudit)
    expect(snap.sparklinePrices).toEqual([191.5, 195.42])
    expect(snap.exitBadge).toBe('SELL ZONE')

    const widgetWithBadge = expandElementTree(
      React.createElement(TapCheckWidget, { snapshot: snap }),
    )
    const badgeTexts = widgetWithBadge
      .filter((n) => typeof n.props.text === 'string')
      .map((n) => n.props.text)
    expect(badgeTexts).toContain('SELL ZONE')

    const saved = await savePinnedWidgetSnapshot(snap)
    const raw = await AsyncStorage.getItem(WIDGET_SNAPSHOT_STORAGE_KEY)
    expect(raw).toBeTruthy()
    expect(await getPinnedWidgetSnapshot()).toEqual(saved)
    expect(requestWidgetUpdate).toHaveBeenCalledOnce()

    const renderWidget = vi.fn()
    await handleTapCheckWidgetTask({
      widgetAction: 'WIDGET_UPDATE',
      widgetInfo: {
        widgetName: 'TapCheckWidget',
        widgetId: 1,
        height: 120,
        width: 260,
        screenInfo: {
          screenHeightDp: 800,
          screenWidthDp: 400,
          density: 2,
          densityDpi: 320,
          fontScale: 1,
        },
      },
      renderWidget,
    })

    expect(renderWidget).toHaveBeenCalledOnce()
  })

  it('syncAlarmsToWidget auto-creates, updates, and clears active target and emits tapcheck://xray & tapcheck://alerts URIs', async () => {
    const jupRule: AlertRule = {
      id: 'rule-jup-1',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'price_usd',
      condition: 'above',
      threshold: 1.5,
      active: true,
      createdAt: '2026-12-08T10:00:00.000Z',
    }

    // 1. Auto-create snapshot when none is pinned yet
    await syncAlarmsToWidget([jupRule], { [SAMPLE_MINTS.JUP]: 1.25 })
    const createdSnap = await getPinnedWidgetSnapshot()
    expect(createdSnap).toMatchObject({
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      priceUsd: 1.25,
      activeTargetPriceUsd: 1.5,
      activeTargetCondition: 'above',
      activeAlertsCount: 1,
      exitBadge: 'SET TARGET',
    })
    expect(requestWidgetUpdate).toHaveBeenCalledTimes(1)

    // Render widget and verify TP badge + tapcheck://xray and tapcheck://alerts URIs
    const tree = expandElementTree(React.createElement(TapCheckWidget, { snapshot: createdSnap }))
    const openUriActions = tree
      .filter((n) => n.props.clickAction === 'OPEN_URI')
      .map((n) => (n.props.clickActionData as { uri?: string })?.uri)
    expect(openUriActions).toContain(`tapcheck://xray?mint=${encodeURIComponent(SAMPLE_MINTS.JUP)}`)
    expect(openUriActions).toContain(
      `tapcheck://alerts?mint=${encodeURIComponent(SAMPLE_MINTS.JUP)}&symbol=JUP`,
    )
    const textNodes = tree.filter((n) => typeof n.props.text === 'string').map((n) => n.props.text)
    expect(textNodes).toContain('Target $1.50 (+20%)')

    // 2. Update existing snapshot when target / price changes
    const dipRule: AlertRule = {
      ...jupRule,
      condition: 'below',
      threshold: 1.0,
    }
    await syncAlarmsToWidget([dipRule], { [SAMPLE_MINTS.JUP]: 1.3 })
    const updatedSnap = await getPinnedWidgetSnapshot()
    expect(updatedSnap).toMatchObject({
      priceUsd: 1.3,
      activeTargetPriceUsd: 1.0,
      activeTargetCondition: 'below',
      activeAlertsCount: 1,
    })

    // 3. Clear active target when matching rule is deleted
    await syncAlarmsToWidget([], { [SAMPLE_MINTS.JUP]: 1.3 })
    const clearedSnap = await getPinnedWidgetSnapshot()
    expect(clearedSnap?.activeTargetPriceUsd).toBeNull()
    expect(clearedSnap?.activeTargetCondition).toBeNull()
    expect(clearedSnap?.activeAlertsCount).toBe(0)

    // 4. Risk-only rule auto-creation leaves activeTargetCondition null
    await AsyncStorage.clear()
    const riskRule: AlertRule = {
      id: 'rule-risk-1',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'drop_prob_24h',
      condition: 'above',
      threshold: 65,
      active: true,
      createdAt: '2026-12-08T10:00:00.000Z',
    }
    await syncAlarmsToWidget([riskRule], { [SAMPLE_MINTS.JUP]: 1.25 })
    const riskSnap = await getPinnedWidgetSnapshot()
    expect(riskSnap?.activeTargetPriceUsd).toBeNull()
    expect(riskSnap?.activeTargetCondition).toBeNull()
  })

  it('syncs active target in BOTH orders: (a) Create JUP alarm -> Pin JUP and (b) Pin JUP -> Create JUP alarm', async () => {
    const jupRiskScore = computePocketRiskScore({
      liquidityUsd: 650_000,
      top10HolderPct: 22,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 85,
      poolAgeHours: 500,
      h1Buys: 100,
      h1Sells: 80,
      priceDeviationBps: 12,
      priceChange24hPct: 4.5,
    })

    const jupAudit: TokenAuditResponse = {
      mint: SAMPLE_MINTS.JUP,
      found: true,
      pooled: true,
      token: {
        name: 'Jupiter',
        symbol: 'JUP',
        decimals: 6,
        imageUrl: null,
        priceUsd: 1.25,
        fdvUsd: 125_000_000,
        marketCapUsd: 90_000_000,
        volume24hUsd: 4_500_000,
        priceChange24hPct: 4.5,
        coingeckoCoinId: 'jupiter-exchange-solana',
      },
      primaryPool: null,
      pools: [],
      ohlcvHourly: {
        available: true,
        candles: [
          { timestamp: 1700000000, open: 1.0, high: 1.1, low: 0.98, close: 1.05, volume: 1000 },
          { timestamp: 1700003600, open: 1.05, high: 1.3, low: 1.04, close: 1.25, volume: 2000 },
        ],
      },
      recentTrades: { available: false, trades: [] },
      topHolders: { available: false, top10Pct: null, holders: null },
      holdersChart: { available: false, points: null },
      security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 85 },
      jupiterSpread: { available: true, deviationBps: 12, jupiterImpliedPriceUsd: 1.251 },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 996,
        exitSlippagePct: -0.4,
        exitLossUsd: 4,
        priceImpactPct: 0.4,
      },
      riskScore: jupRiskScore,
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-08T10:00:00.000Z',
      warnings: [],
    }

    const jupRule: AlertRule = {
      id: 'rule-jup-sync',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'price_usd',
      condition: 'above',
      threshold: 1.65,
      active: true,
      createdAt: '2026-12-08T10:00:00.000Z',
    }

    // Order (a): Create JUP alarm -> Pin JUP => widget immediately has JUP's activeTargetPriceUsd & activeTargetCondition
    await syncAlarmsToWidget([jupRule], { [SAMPLE_MINTS.JUP]: 1.25 })
    const pinnedAfterAlarm = await savePinnedWidgetSnapshot(snapshotFromTokenAudit(jupAudit))
    expect(pinnedAfterAlarm.mint).toBe(SAMPLE_MINTS.JUP)
    expect(pinnedAfterAlarm.activeTargetPriceUsd).toBe(1.65)
    expect(pinnedAfterAlarm.activeTargetCondition).toBe('above')
    expect(pinnedAfterAlarm.activeAlertsCount).toBe(1)

    const storedAfterA = await getPinnedWidgetSnapshot()
    expect(storedAfterA?.activeTargetPriceUsd).toBe(1.65)
    expect(storedAfterA?.activeTargetCondition).toBe('above')
    const treeA = expandElementTree(React.createElement(TapCheckWidget, { snapshot: storedAfterA }))
    const svgA = String(treeA.find((n) => typeof n.props.svg === 'string')?.props.svg ?? '')
    expect(svgA).toContain('stroke-dasharray="4,3"')

    // Reset storage and test Order (b): Pin JUP -> Create JUP alarm => widget updates with JUP's target line
    await AsyncStorage.clear()
    const pinnedFirst = await savePinnedWidgetSnapshot(snapshotFromTokenAudit(jupAudit))
    expect(pinnedFirst.activeTargetPriceUsd).toBeNull()
    expect(pinnedFirst.activeTargetCondition).toBeNull()

    await syncAlarmsToWidget([jupRule], { [SAMPLE_MINTS.JUP]: 1.25 })
    const storedAfterB = await getPinnedWidgetSnapshot()
    expect(storedAfterB?.mint).toBe(SAMPLE_MINTS.JUP)
    expect(storedAfterB?.activeTargetPriceUsd).toBe(1.65)
    expect(storedAfterB?.activeTargetCondition).toBe('above')
    expect(storedAfterB?.activeAlertsCount).toBe(1)
    const treeB = expandElementTree(React.createElement(TapCheckWidget, { snapshot: storedAfterB }))
    const svgB = String(treeB.find((n) => typeof n.props.svg === 'string')?.props.svg ?? '')
    expect(svgB).toContain('stroke-dasharray="4,3"')
  })

  it('surfaces v5 neural exit verdict badge, dual TP/SL dashed rails, and CoinGecko attribution for ensembleForecast snapshots', async () => {
    const riskScore = computePocketRiskScore({
      liquidityUsd: 1_500_000,
      top10HolderPct: 24.5,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 86,
      poolAgeHours: 800,
      h1Buys: 210,
      h1Sells: 140,
      priceDeviationBps: 14,
      priceChange24hPct: 6.2,
    })

    const v5Audit: TokenAuditResponse = {
      mint: SAMPLE_MINTS.JUP,
      found: true,
      pooled: true,
      token: {
        name: 'Jupiter',
        symbol: 'JUP',
        decimals: 6,
        imageUrl: null,
        priceUsd: 1.5,
        fdvUsd: 150_000_000,
        marketCapUsd: 100_000_000,
        volume24hUsd: 8_000_000,
        priceChange24hPct: 6.2,
        coingeckoCoinId: 'jupiter-exchange-solana',
      },
      primaryPool: null,
      pools: [],
      ohlcvHourly: {
        available: true,
        candles: [
          { timestamp: 1700000000, open: 1.32, high: 1.4, low: 1.3, close: 1.36, volume: 1200 },
          { timestamp: 1700003600, open: 1.36, high: 1.48, low: 1.35, close: 1.45, volume: 1500 },
          { timestamp: 1700007200, open: 1.45, high: 1.52, low: 1.44, close: 1.5, volume: 1800 },
        ],
      },
      recentTrades: { available: false, trades: [] },
      topHolders: { available: false, top10Pct: null, holders: null },
      holdersChart: { available: false, points: null },
      security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 86 },
      jupiterSpread: { available: true, deviationBps: 14, jupiterImpliedPriceUsd: 1.502 },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 998.1,
        exitSlippagePct: -0.19,
        exitLossUsd: 1.9,
        priceImpactPct: 0.19,
      },
      ensembleForecast: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        evaluatedAt: '2026-12-10T06:00:00.000Z',
        currentPriceUsd: 1.5,
        dropProb4hPct: 28,
        dropProb12hPct: 44,
        dropProb24hPct: 68,
        upsideProb24hPct: 31,
        modelBreakdown: {
          cnnDrop24hPct: 65,
          lgbmDrop24hPct: 71,
          analogDrop24hPct: 66,
          agreementCount: 3,
          agreementLabel: '3/3 signals warn of downside',
          convictionTier: 'HIGH',
        },
        analogSummary: null,
        action: 'TAKE_PROFIT',
        takeProfitZone: {
          tp1Usd: 1.62,
          tp2Usd: 1.8,
          tp1Pct: 8,
          tp2Pct: 20,
        },
        stopLossZone: {
          slUsd: 1.35,
          slPct: 10,
        },
        plainSummary: 'Strong zone to lock in profit.',
        safetyCapApplied: false,
        receiptSha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      },
      riskScore,
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-10T06:00:00.000Z',
      warnings: [],
    }

    const snap = snapshotFromTokenAudit(v5Audit)
    expect(snap).toMatchObject({
      neuralAction: 'TAKE_PROFIT',
      actionLabel: 'Sell some',
      dropProb24hPct: 68,
      agreementCount: 3,
      tp1Usd: 1.62,
      slUsd: 1.35,
    })

    const saved = await savePinnedWidgetSnapshot(snap)
    expect(await getPinnedWidgetSnapshot()).toEqual(saved)

    const tree = expandElementTree(React.createElement(TapCheckWidget, { snapshot: saved }))
    const textNodes = tree.filter((n) => typeof n.props.text === 'string')
    const texts = textNodes.map((n) => String(n.props.text))
    expect(texts).toContain('$JUP')
    expect(texts).toContain('$1.50')
    expect(texts).toContain('24h +6.20%')
    expect(texts).toContain('Sell some')
    expect(texts).not.toContain('Take profit')
    expect(texts).toContain('Target $1.62 · 24h 5%+ Dip 68%')
    // Single header action pill and single summary dip readout (no duplicate chips or 3/3 clutter)
    expect(texts.filter((t) => t.includes('24h 5%+ Dip'))).toHaveLength(1)
    expect(texts.some((t) => t.includes('3/3 ·'))).toBe(false)

    const svgStr = String(tree.find((n) => typeof n.props.svg === 'string')?.props.svg ?? '')
    expect(svgStr).toContain('stroke-dasharray="4,3"')
    expect(svgStr).toContain('stroke-dasharray="3,3"')
    expect(svgStr).toContain('stroke="#DC2626"')

    const cgNode = textNodes.find((n) => n.props.text === 'Data powered by CoinGecko')
    expect(cgNode?.props.clickAction).toBe('OPEN_URI')
    expect(cgNode?.props.clickActionData).toEqual({ uri: 'https://www.coingecko.com/en/api' })

    const gtNode = textNodes.find((n) => n.props.text === 'GeckoTerminal')
    expect(gtNode?.props.clickAction).toBe('OPEN_URI')
    expect(gtNode?.props.clickActionData).toEqual({ uri: 'https://www.geckoterminal.com' })
  })

  it('renders actionLabel + single 24h Risk line when neuralAction and target are omitted, keeping CoinGecko OPEN_URI and fontSize >= 10', async () => {
    const directSnapshot = await savePinnedWidgetSnapshot({
      mint: SAMPLE_MINTS.BONK,
      symbol: 'BONK',
      name: 'Bonk',
      priceUsd: 0.000024,
      priceChange24hPct: -11.4,
      riskScore: 42,
      overallStatus: 'DANGER',
      actionLabel: 'Exit Risk',
      dropProb24hPct: 74,
      sparklinePrices: [0.00003, 0.000028, 0.000026, 0.000024],
      updatedAt: '2026-12-10T09:00:00.000Z',
    })

    expect(directSnapshot.actionLabel).toBe('Exit Risk')
    expect(directSnapshot.dropProb24hPct).toBe(74)
    expect(await getPinnedWidgetSnapshot()).toEqual(directSnapshot)

    const tree = expandElementTree(
      React.createElement(TapCheckWidget, { snapshot: directSnapshot }),
    )
    const textNodes = tree.filter((n) => typeof n.props.text === 'string')
    const texts = textNodes.map((n) => String(n.props.text))
    expect(texts).toContain('Sell now')
    expect(texts).toContain('24h 5%+ Dip 74%')
    expect(texts.filter((t) => t.includes('24h 5%+ Dip'))).toHaveLength(1)

    for (const node of textNodes) {
      expect((node.props.style as { fontSize?: number })?.fontSize).toBeGreaterThanOrEqual(10)
    }

    const cgNode = textNodes.find((n) => n.props.text === 'Data powered by CoinGecko')
    expect(cgNode?.props.clickAction).toBe('OPEN_URI')
    expect(cgNode?.props.clickActionData).toEqual({ uri: 'https://www.coingecko.com/en/api' })
  })

  it('renders unified 3-verdict set (Sell now, Sell some, Hold) and normalizes legacy labels with fontSize >= 10', () => {
    const cases = [
      { action: 'TAKE_PROFIT' as const, expected: 'Sell some' },
      { action: 'SCALE_OUT' as const, expected: 'Sell some' },
      { action: 'HOLD' as const, expected: 'Hold' },
      { action: 'STOP_LOSS_RISK' as const, expected: 'Sell now' },
      { action: 'WAIT_NO_EDGE' as const, expected: 'Hold' },
    ]
    for (const item of cases) {
      const tree = expandElementTree(
        React.createElement(TapCheckWidget, {
          snapshot: {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            name: 'Jupiter',
            priceUsd: 1.5,
            priceChange24hPct: 2.1,
            riskScore: 85,
            overallStatus: 'SAFE',
            neuralAction: item.action,
            tp1Usd: 1.62,
            slUsd: 1.35,
            updatedAt: '2026-12-10T06:00:00.000Z',
          },
        }),
      )
      const textNodes = tree.filter((n) => typeof n.props.text === 'string')
      const texts = textNodes.map((n) => String(n.props.text))
      expect(texts).toContain(item.expected)
      expect(texts).not.toContain('Take profit')
      expect(texts).not.toContain('Wait')
      for (const node of textNodes) {
        expect((node.props.style as { fontSize?: number })?.fontSize).toBeGreaterThanOrEqual(10)
      }
    }

    const legacyCases = [
      { actionLabel: 'Take Profit', expected: 'Sell some' },
      { actionLabel: 'Trim', expected: 'Sell some' },
      { actionLabel: 'Exit Risk', expected: 'Sell now' },
      { actionLabel: 'Wait', expected: 'Hold' },
    ]
    for (const legacy of legacyCases) {
      const tree = expandElementTree(
        React.createElement(TapCheckWidget, {
          snapshot: {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            name: 'Jupiter',
            priceUsd: 1.5,
            priceChange24hPct: 2.1,
            riskScore: 85,
            overallStatus: 'SAFE',
            neuralAction: null,
            actionLabel: legacy.actionLabel,
            updatedAt: '2026-12-10T06:00:00.000Z',
          },
        }),
      )
      const texts = tree
        .filter((n) => typeof n.props.text === 'string')
        .map((n) => String(n.props.text))
      expect(texts).toContain(legacy.expected)
      expect(texts).not.toContain(legacy.actionLabel)
    }
  })
})
