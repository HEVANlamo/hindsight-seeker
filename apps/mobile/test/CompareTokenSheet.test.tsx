import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  computePocketRiskScore,
  SAMPLE_MINTS,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import React from 'react'
import { StyleSheet } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CompareShareCard } from '@/src/components/CompareShareCard'
import { CompareTokenSheet } from '@/src/components/CompareTokenSheet'
import { ApiError } from '@/src/services/apiClient'
import { saveCachedTokenAudit } from '@/src/services/auditCache'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  captureRef: vi.fn(async () => 'file:///tmp/compare-vs.png'),
  isSharingAvailable: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}))

vi.mock('@/src/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/apiClient')>()
  return {
    ...actual,
    apiClient: {
      baseUrl: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      getTokenAudit: mocks.getTokenAudit,
    },
  }
})

vi.mock('react-native-view-shot', () => ({
  captureRef: mocks.captureRef,
}))

vi.mock('expo-sharing', () => ({
  isAvailableAsync: mocks.isSharingAvailable,
  shareAsync: mocks.shareAsync,
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSelectionHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
}))

function makeAudit(
  mint: string,
  symbol: string,
  name: string,
  opts: {
    liquidityUsd: number
    top10Pct: number
    exitLossUsd: number
    change24h: number
  },
): TokenAuditResponse {
  const riskScore = computePocketRiskScore({
    liquidityUsd: opts.liquidityUsd,
    top10HolderPct: opts.top10Pct,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 84,
    poolAgeHours: 500,
    h1Buys: 120,
    h1Sells: 80,
    priceDeviationBps: 15,
    priceChange24hPct: opts.change24h,
  })

  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd: 1.5,
      fdvUsd: 100_000_000,
      marketCapUsd: 80_000_000,
      volume24hUsd: 2_000_000,
      priceChange24hPct: opts.change24h,
      coingeckoCoinId: symbol.toLowerCase(),
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: opts.liquidityUsd,
      volume24hUsd: 2_000_000,
      priceUsd: 1.5,
      priceChange24hPct: opts.change24h,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 500,
      h1Buys: 120,
      h1Sells: 80,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: false, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: {
      available: true,
      top10Pct: opts.top10Pct,
      holders: [],
    },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 84 },
    jupiterSpread: { available: true, deviationBps: 15, jupiterImpliedPriceUsd: 1.5 },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 1000 - opts.exitLossUsd,
      exitSlippagePct: -(opts.exitLossUsd / 10),
      exitLossUsd: opts.exitLossUsd,
      priceImpactPct: opts.exitLossUsd / 10,
    },
    riskScore,
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-06T09:00:00.000Z',
    warnings: [],
  }
}

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

describe('CompareTokenSheet & CompareShareCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('auto-loads SOL vs JUP, compares 5 rows with winner dots, validates self/invalid input, and shares 1080x1350 PNG', async () => {
    const jupAudit = makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
      liquidityUsd: 600_000,
      top10Pct: 22,
      exitLossUsd: 4,
      change24h: 3.2,
    })
    const solAudit = makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
      liquidityUsd: 2_500_000,
      top10Pct: 18,
      exitLossUsd: 1.5,
      change24h: 5.5,
    })
    const bonkAudit = makeAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk', {
      liquidityUsd: 350_000,
      top10Pct: 31,
      exitLossUsd: 8.5,
      change24h: -2.1,
    })

    mocks.getTokenAudit.mockImplementation(async (mint: string) => {
      if (mint === SAMPLE_MINTS.BONK) return bonkAudit
      return solAudit
    })

    const screen = await wrapSafe(
      <CompareTokenSheet visible baseAudit={jupAudit} onClose={vi.fn()} />,
    )

    expect(screen.getByTestId('compare-token-sheet')).toBeTruthy()
    expect(screen.getByTestId('coingecko-attribution')).toBeTruthy()
    expect(screen.queryByTestId('compare-close-button')).toBeNull()
    expect(screen.queryByText(/^Close$/i)).toBeNull()
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
    })
    expect(screen.getByTestId('compare-benchmark-SOL').props.accessibilityState?.selected).toBe(true)
    expect(screen.getByTestId('compare-benchmark-BONK').props.accessibilityState?.selected).toBe(false)

    expect(screen.getByTestId('compare-winner-right-liquidity')).toBeTruthy()
    expect(screen.getByTestId('compare-winner-right-exit')).toBeTruthy()
    expect(screen.getByTestId('compare-winner-right-holders')).toBeTruthy()
    expect(screen.getByTestId('compare-winner-right-momentum')).toBeTruthy()
    expect(screen.getAllByText('$1k Est. Receive').length).toBeGreaterThan(0)
    expect(screen.getAllByText('$996.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('$998.50').length).toBeGreaterThan(0)
    expect(screen.getByText('Share Comparison')).toBeTruthy()
    expect(screen.queryByText(/Exit Reality|VS Battle|Auditing opponent/i)).toBeNull()

    // Invalid mint input error
    await fireEvent.changeText(screen.getByTestId('compare-mint-input'), 'invalid-mint')
    await fireEvent.press(screen.getByTestId('compare-fetch-button'))
    expect(screen.getByTestId('compare-input-error')).toBeTruthy()

    // Self comparison guard
    await fireEvent.changeText(screen.getByTestId('compare-mint-input'), SAMPLE_MINTS.JUP)
    await fireEvent.press(screen.getByTestId('compare-fetch-button'))
    expect(
      within(screen.getByTestId('compare-input-error')).getByText(/different token/i),
    ).toBeTruthy()

    // Switch benchmark to BONK (JUP beats BONK on liquidity, exit, holders, momentum)
    await fireEvent.press(screen.getByTestId('compare-benchmark-BONK'))
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.BONK)
    })
    expect(screen.getByTestId('compare-winner-left-liquidity')).toBeTruthy()
    expect(screen.getByTestId('compare-winner-left-exit')).toBeTruthy()

    // Share VS Card exports 1080x1350 PNG
    await fireEvent.press(screen.getByTestId('share-compare-card-button'))
    await waitFor(() => {
      expect(mocks.captureRef).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          format: 'png',
          quality: 1,
          result: 'tmpfile',
          width: 1080,
          height: 1350,
        }),
      )
      expect(mocks.shareAsync).toHaveBeenCalledWith(
        'file:///tmp/compare-vs.png',
        expect.objectContaining({ mimeType: 'image/png' }),
      )
    })
  })

  it('renders <CompareShareCard /> on sunlit #FAFBFD with collapsable=false and CoinGecko footer >= 10sp', async () => {
    const leftAudit = makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
      liquidityUsd: 600_000,
      top10Pct: 22,
      exitLossUsd: 4,
      change24h: 3.2,
    })
    const rightAudit = makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
      liquidityUsd: 2_500_000,
      top10Pct: 18,
      exitLossUsd: 1.5,
      change24h: 5.5,
    })

    const card = await wrapSafe(
      <CompareShareCard leftAudit={leftAudit} rightAudit={rightAudit} />,
    )
    const root = card.getByTestId('compare-share-card')
    expect(root.props.collapsable).toBe(false)
    expect(StyleSheet.flatten(root.props.style).backgroundColor).toBe('#FAFBFD')
    expect(card.getByText('HINDSIGHT COMPARE')).toBeTruthy()
    const footer = card.getByText('Data powered by CoinGecko • GeckoTerminal')
    expect(StyleSheet.flatten(footer.props.style).fontSize).toBeGreaterThanOrEqual(10)
  })

  it('ignores stale slow SOL responses after switching to BONK and recovers on compare-retry-button', async () => {
    const jupAudit = makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
      liquidityUsd: 600_000,
      top10Pct: 22,
      exitLossUsd: 4,
      change24h: 3.2,
    })
    const solAudit = makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
      liquidityUsd: 2_500_000,
      top10Pct: 18,
      exitLossUsd: 1.5,
      change24h: 5.5,
    })
    const bonkAudit = makeAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk', {
      liquidityUsd: 350_000,
      top10Pct: 31,
      exitLossUsd: 8.5,
      change24h: -2.1,
    })

    let resolveSlowSol!: (value: TokenAuditResponse) => void
    mocks.getTokenAudit.mockImplementation((mint: string) => {
      if (mint === SAMPLE_MINTS.SOL) {
        return new Promise<TokenAuditResponse>((resolve) => {
          resolveSlowSol = resolve
        })
      }
      return Promise.resolve(bonkAudit)
    })

    const screen = await wrapSafe(
      <CompareTokenSheet visible baseAudit={jupAudit} onClose={vi.fn()} />,
    )
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
    })

    // Switch immediately to BONK before SOL resolves
    await fireEvent.press(screen.getByTestId('compare-benchmark-BONK'))
    expect((await screen.findAllByText('$BONK')).length).toBeGreaterThan(0)

    // Resolve stale SOL response — BONK must remain displayed
    await act(async () => {
      resolveSlowSol(solAudit)
      await Promise.resolve()
    })
    expect(screen.getAllByText('$BONK').length).toBeGreaterThan(0)
    expect(screen.queryByText('$SOL')).toBeNull()

    // Now test fetch error + compare-retry-button recovery
    mocks.getTokenAudit
      .mockRejectedValueOnce(
        new ApiError({ kind: 'OFFLINE', code: 'NETWORK_OFFLINE', message: 'Offline error' }),
      )
      .mockResolvedValueOnce(solAudit)

    await fireEvent.press(screen.getByTestId('compare-benchmark-SOL'))
    const errBox = await screen.findByTestId('compare-fetch-error')
    expect(within(errBox).getByText('Offline error')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('compare-retry-button'))
    expect((await screen.findAllByText('$SOL')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('compare-fetch-error')).toBeNull()
  })

  it('uses session Map cache (0ms hit), persistent getCachedTokenAudit cache, same-mint no-op, and in-flight deduplication', async () => {
    const jupAudit = makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
      liquidityUsd: 600_000,
      top10Pct: 22,
      exitLossUsd: 4,
      change24h: 3.2,
    })
    const solAudit = makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
      liquidityUsd: 2_500_000,
      top10Pct: 18,
      exitLossUsd: 1.5,
      change24h: 5.5,
    })
    const bonkAudit = makeAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk', {
      liquidityUsd: 350_000,
      top10Pct: 31,
      exitLossUsd: 8.5,
      change24h: -2.1,
    })

    // Pre-populate persistent cache for BONK so BONK loads without network call
    await saveCachedTokenAudit(bonkAudit)

    let resolveSol!: (value: TokenAuditResponse) => void
    mocks.getTokenAudit.mockImplementation((mint: string) => {
      if (mint === SAMPLE_MINTS.SOL) {
        return new Promise<TokenAuditResponse>((resolve) => {
          resolveSol = resolve
        })
      }
      return Promise.resolve(bonkAudit)
    })

    const screen = await wrapSafe(
      <CompareTokenSheet visible baseAudit={jupAudit} onClose={vi.fn()} />,
    )

    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
    })

    // In-flight deduplication: tapping SOL again while SOL is still in-flight must NOT spawn another request
    await fireEvent.press(screen.getByTestId('compare-benchmark-SOL'))
    expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveSol(solAudit)
      await Promise.resolve()
    })
    expect((await screen.findAllByText('$SOL')).length).toBeGreaterThan(0)
    expect(screen.getByTestId('compare-benchmark-SOL').props.accessibilityState?.selected).toBe(true)

    // Same-mint no-op: pressing SOL or submitting SOL mint while SOL is active does not refetch
    await fireEvent.press(screen.getByTestId('compare-benchmark-SOL'))
    await fireEvent.press(screen.getByTestId('compare-fetch-button'))
    expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)

    // Persistent cache hit for BONK: renders $BONK with 0 additional network calls
    await fireEvent.press(screen.getByTestId('compare-benchmark-BONK'))
    expect((await screen.findAllByText('$BONK')).length).toBeGreaterThan(0)
    expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('compare-benchmark-BONK').props.accessibilityState?.selected).toBe(true)
    expect(screen.getByTestId('compare-benchmark-SOL').props.accessibilityState?.selected).toBe(false)

    // Session Map cache 0ms hit switching back to SOL: 0 additional network calls, no loading spinner
    await fireEvent.press(screen.getByTestId('compare-benchmark-SOL'))
    expect((await screen.findAllByText('$SOL')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('compare-loading')).toBeNull()
    expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
  })

  it('cancels in-flight BONK request and serves cached SOL immediately on A -> B (slow) -> A switch', async () => {
    const jupAudit = makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
      liquidityUsd: 600_000,
      top10Pct: 22,
      exitLossUsd: 4,
      change24h: 3.2,
    })
    const solAudit = makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
      liquidityUsd: 2_500_000,
      top10Pct: 18,
      exitLossUsd: 1.5,
      change24h: 5.5,
    })
    const bonkAudit = makeAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk', {
      liquidityUsd: 350_000,
      top10Pct: 31,
      exitLossUsd: 8.5,
      change24h: -2.1,
    })

    let resolveBonk!: (value: TokenAuditResponse) => void
    mocks.getTokenAudit.mockImplementation((mint: string) => {
      if (mint === SAMPLE_MINTS.SOL) return Promise.resolve(solAudit)
      if (mint === SAMPLE_MINTS.BONK) {
        return new Promise<TokenAuditResponse>((resolve) => {
          resolveBonk = resolve
        })
      }
      return Promise.resolve(solAudit)
    })

    const screen = await wrapSafe(
      <CompareTokenSheet visible baseAudit={jupAudit} onClose={vi.fn()} />,
    )
    expect((await screen.findAllByText('$SOL')).length).toBeGreaterThan(0)

    // Switch A (SOL) -> B (BONK, slow/in-flight)
    await fireEvent.press(screen.getByTestId('compare-benchmark-BONK'))
    expect(screen.getByTestId('compare-loading')).toBeTruthy()

    // Switch back to A (SOL) before BONK resolves — must cancel BONK and immediately stop loading
    await fireEvent.press(screen.getByTestId('compare-benchmark-SOL'))
    expect(screen.getByTestId('compare-benchmark-SOL').props.accessibilityState?.selected).toBe(true)
    expect(screen.queryByTestId('compare-loading')).toBeNull()
    expect(screen.getAllByText('$SOL').length).toBeGreaterThan(0)

    // Slow BONK settling later must NOT overwrite SOL
    await act(async () => {
      resolveBonk(bonkAudit)
      await Promise.resolve()
    })
    expect(screen.getAllByText('$SOL').length).toBeGreaterThan(0)
    expect(screen.queryByText('$BONK')).toBeNull()
  })
})
