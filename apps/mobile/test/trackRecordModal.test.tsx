import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  buildPredictionReceiptHash,
  formatDisplayProbability,
  SAMPLE_MINTS,
  type TrackRecordResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TrackRecordScreen } from '@/src/screens/TrackRecordScreen'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTrackRecord: vi.fn(),
}))

vi.mock('@/src/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/apiClient')>()
  return {
    ...actual,
    apiClient: {
      baseUrl: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      getTrackRecord: mocks.getTrackRecord,
    },
  }
})

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function makeSampleRecord(overrides: Partial<TrackRecordResponse> = {}): TrackRecordResponse {
  const lockedAtHit = '2026-12-09T06:00:00.000Z'
  const validSha = buildPredictionReceiptHash({
    mint: SAMPLE_MINTS.JUP,
    lockedAt: lockedAtHit,
    entryPriceUsd: 1.5,
    action: 'TAKE_PROFIT',
    dropProb4hPct: 30,
    dropProb24hPct: 72,
    upsideProb24hPct: 24,
  })

  return {
    totalLocked: 4,
    graded4hCount: 3,
    graded24hCount: 2,
    hits4h: 2,
    hits24h: 1,
    winRate4hPct: 66.7,
    winRate24hPct: 50,
    overallWinRatePct: 88.8,
    updatedAt: '2026-12-10T06:00:00.000Z',
    recentEntries: [
      {
        id: 'entry-hit',
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        lockedAt: lockedAtHit,
        entryPriceUsd: 1.5,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 30,
        dropProb24hPct: 72,
        upsideProb24hPct: 24,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 1.62,
        slUsd: 1.35,
        receiptSha256: validSha,
        memoTxSignature: 'SigDev111111111111111111111111111111111111111111',
        memoCluster: 'devnet',
        status: 'GRADED',
        grade4h: {
          grade: 'HIT',
          realizedPct: -4.2,
          resolvedPriceUsd: 1.437,
          gradedAt: '2026-12-09T10:00:00.000Z',
        },
        grade24h: {
          grade: 'HIT',
          realizedPct: -9.5,
          resolvedPriceUsd: 1.3575,
          gradedAt: '2026-12-10T06:00:00.000Z',
        },
      },
      {
        id: 'entry-miss',
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        lockedAt: '2026-12-09T08:00:00.000Z',
        entryPriceUsd: 190,
        action: 'HOLD',
        dropProb4hPct: 20,
        dropProb24hPct: 22,
        upsideProb24hPct: 65,
        agreementCount: 2,
        convictionTier: 'MEDIUM',
        tp1Usd: 210,
        slUsd: 175,
        receiptSha256: 'deadbeef'.repeat(8),
        memoTxSignature: null,
        memoCluster: null,
        status: 'GRADED',
        grade4h: {
          grade: 'MISS',
          realizedPct: -3.1,
          resolvedPriceUsd: 184.11,
          gradedAt: '2026-12-09T12:00:00.000Z',
        },
        grade24h: {
          grade: 'MISS',
          realizedPct: -6.4,
          resolvedPriceUsd: 177.84,
          gradedAt: '2026-12-10T08:00:00.000Z',
        },
      },
      {
        id: 'entry-wait',
        mint: SAMPLE_MINTS.BONK,
        symbol: 'BONK',
        lockedAt: '2026-12-09T10:00:00.000Z',
        entryPriceUsd: 0.00002,
        action: 'WAIT_NO_EDGE',
        dropProb4hPct: 40,
        dropProb24hPct: 45,
        upsideProb24hPct: 45,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
        tp1Usd: 0.000022,
        slUsd: 0.000018,
        receiptSha256: 'abcd'.repeat(16),
        memoTxSignature: null,
        memoCluster: null,
        status: 'PARTIAL',
        grade4h: {
          grade: 'NEUTRAL',
          realizedPct: 1.2,
          resolvedPriceUsd: 0.00002024,
          gradedAt: '2026-12-09T14:00:00.000Z',
        },
        grade24h: null,
      },
      {
        id: 'entry-pending',
        mint: SAMPLE_MINTS.USDC,
        symbol: 'USDC',
        lockedAt: '2026-12-10T05:00:00.000Z',
        entryPriceUsd: 1,
        action: 'STOP_LOSS_RISK',
        dropProb4hPct: 60,
        dropProb24hPct: 75,
        upsideProb24hPct: 12,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 1.01,
        slUsd: 0.99,
        receiptSha256: 'cafe'.repeat(16),
        memoTxSignature: null,
        memoCluster: null,
        status: 'LOCKED',
        grade4h: null,
        grade24h: null,
      },
    ],
    ...overrides,
  }
}

describe('TrackRecordScreen Proof History Modal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders explainer text, Checked / Checking in 24h labels, Predicted vs Actual %, Wait badge, and Verify timestamp without Sign this call', async () => {
    const openBrowserSpy = vi
      .spyOn(WebBrowser, 'openBrowserAsync')
      .mockResolvedValue({ type: 'cancel' } as never)

    try {
      const onClose = vi.fn()
      const onSelectMint = vi.fn()
      mocks.getTrackRecord.mockResolvedValueOnce(makeSampleRecord())

      const screen = await wrapSafe(
        <TrackRecordScreen onClose={onClose} onSelectMint={onSelectMint} />,
      )

      expect(await screen.findByTestId('track-record-row-entry-hit')).toBeTruthy()
      expect(screen.getByTestId('track-record-explainer').props.children).toBe(
        "Every hour we lock predictions before price moves, then check actual prices 4h & 24h later. Neutral 'Wait' calls are shown for transparency and not counted as wins.",
      )

      // N < 10 suppresses headline % separately for 24h and 4h and never displays overallWinRatePct
      expect(screen.getByTestId('track-record-accuracy-24h').props.children).toBe(
        'Not enough calls yet',
      )
      expect(screen.getByTestId('track-record-accuracy-4h').props.children).toBe(
        'Not enough calls yet',
      )
      expect(screen.getByText('1/2 right')).toBeTruthy()
      expect(screen.getByText('2/3 right')).toBeTruthy()
      expect(screen.queryByText(/88\.8%|89%/)).toBeNull()

      // Stat labels & filter pills
      expect(screen.getByTestId('track-record-graded-count').props.children).toBe('3')
      expect(within(screen.getByTestId('track-filter-graded')).getByText('Checked')).toBeTruthy()
      expect(
        within(screen.getByTestId('track-filter-pending')).getByText('Checking in 24h'),
      ).toBeTruthy()

      // Outcome badges & Predicted vs Actual % lines
      expect(
        within(screen.getByTestId('track-grade-entry-hit')).getByText('Checked: Right ✓'),
      ).toBeTruthy()
      expect(screen.getByTestId('track-outcome-detail-entry-hit').props.children).toBe(
        `Predicted: Drop (${formatDisplayProbability(72)}) · Actual (24h): -9.5%`,
      )

      expect(
        within(screen.getByTestId('track-grade-entry-miss')).getByText('Checked: Missed ✗'),
      ).toBeTruthy()
      expect(screen.getByTestId('track-outcome-detail-entry-miss').props.children).toBe(
        `Predicted: Rise (${formatDisplayProbability(65)}) · Actual (24h): -6.4%`,
      )

      expect(within(screen.getByTestId('track-action-entry-wait')).getByText('Wait')).toBeTruthy()
      expect(
        within(screen.getByTestId('track-grade-entry-wait')).getByText('Checked: Neutral'),
      ).toBeTruthy()
      expect(screen.getByTestId('track-outcome-detail-entry-wait').props.children).toBe(
        'Predicted: Wait · Actual (4h): +1.2%',
      )

      expect(
        within(screen.getByTestId('track-grade-entry-pending')).getByText('Checking in 24h'),
      ).toBeTruthy()
      expect(screen.queryByTestId('track-outcome-detail-entry-pending')).toBeNull()

      // Quiet Verify timestamp toggle + zero "Sign this call"
      expect(screen.queryByText(/Sign this call/i)).toBeNull()
      await fireEvent.press(screen.getByTestId('track-verify-toggle-entry-hit'))
      expect(screen.getByTestId('track-receipt-status-entry-hit').props.children).toBe(
        'Timestamp verified (SHA-256 match)',
      )
      await fireEvent.press(screen.getByTestId('track-verify-toggle-entry-miss'))
      expect(screen.getByTestId('track-receipt-status-entry-miss').props.children).toBe(
        'Timestamp mismatch',
      )
      expect(screen.queryByTestId('track-lock-memo-entry-miss')).toBeNull()
      expect(screen.queryByText(/Sign this call/i)).toBeNull()

      // Solscan link
      await fireEvent.press(screen.getByTestId('track-solscan-entry-hit'))
      expect(openBrowserSpy).toHaveBeenCalledWith(
        'https://solscan.io/tx/SigDev111111111111111111111111111111111111111111?cluster=devnet',
      )

      // Filters
      await fireEvent.press(screen.getByTestId('track-filter-pending'))
      expect(screen.queryByTestId('track-record-row-entry-hit')).toBeNull()
      expect(screen.getByTestId('track-record-row-entry-pending')).toBeTruthy()

      await fireEvent.press(screen.getByTestId('track-filter-graded'))
      expect(screen.getByTestId('track-record-row-entry-hit')).toBeTruthy()
      expect(screen.queryByTestId('track-record-row-entry-pending')).toBeNull()

      // Row tap & close button
      await fireEvent.press(screen.getByTestId('track-record-press-entry-hit'))
      expect(onSelectMint).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)

      await fireEvent.press(screen.getByTestId('track-record-close-btn'))
      expect(onClose).toHaveBeenCalledOnce()
    } finally {
      openBrowserSpy.mockRestore()
    }
  })

  it('keeps 24h and 4h headline percentages strictly separated when N >= 10 and omits close button when onClose is absent', async () => {
    mocks.getTrackRecord.mockResolvedValueOnce(
      makeSampleRecord({
        totalLocked: 18,
        graded4hCount: 15,
        graded24hCount: 12,
        hits4h: 12,
        hits24h: 8,
        winRate4hPct: 80,
        winRate24hPct: 66.7,
        overallWinRatePct: 99,
        recentEntries: [],
      }),
    )

    const screen = await wrapSafe(<TrackRecordScreen />)
    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h').props.children).toBe('67%')
      expect(screen.getByTestId('track-record-accuracy-4h').props.children).toBe('80%')
    })
    expect(screen.getByText('8/12 right')).toBeTruthy()
    expect(screen.getByText('12/15 right')).toBeTruthy()
    expect(screen.queryByText(/99%/)).toBeNull()
    expect(screen.queryByTestId('track-record-close-btn')).toBeNull()
  })
})
