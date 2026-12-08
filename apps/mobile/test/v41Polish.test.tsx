import { AppConfig } from '@/constants/app-config'
import { isValidSolanaAddress, SAMPLE_MINTS, type DailyCandleCard } from '@tapcheck/shared'
import { render, within } from '@testing-library/react-native'
import * as Sharing from 'expo-sharing'
import React from 'react'
import { Share } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { captureRef } from 'react-native-view-shot'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DailyResultShareCard } from '@/src/components/DailyResultShareCard'
import { filterPopularCoins, POPULAR_SOLANA_COINS } from '@/src/constants/popularCoins'
import { shareDailyResultCardPng } from '@/src/services/hindsightShare'
import { DevnetFaucetError, requestDevnetAirdropSol } from '@/src/services/solanaTx'
import { adjustAccelerometerXForPlatform } from '@/src/services/tiltSensor'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

describe('Hindsight v4.1.0 Polish Unit Suites', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('POPULAR_SOLANA_COINS & filterPopularCoins', () => {
    it('exports 16 valid Solana coins and filters case-insensitively by symbol or name', () => {
      expect(POPULAR_SOLANA_COINS).toHaveLength(16)
      for (const coin of POPULAR_SOLANA_COINS) {
        expect(isValidSolanaAddress(coin.mint)).toBe(true)
        expect(coin.symbol.length).toBeGreaterThan(0)
        expect(coin.name.length).toBeGreaterThan(0)
      }

      expect(filterPopularCoins('')).toHaveLength(16)
      const btcMatches = filterPopularCoins('btc')
      expect(btcMatches.map((c) => c.symbol)).toContain('cbBTC')

      const jupMatches = filterPopularCoins('jupiter')
      expect(jupMatches.map((c) => c.symbol)).toEqual(['JUP'])
    })
  })

  describe('tiltSensor adjustAccelerometerXForPlatform', () => {
    it('inverts raw X on Android and preserves raw X on iOS while normalizing -0', () => {
      expect(adjustAccelerometerXForPlatform(-0.5, 'android')).toBe(0.5)
      expect(adjustAccelerometerXForPlatform(0.5, 'android')).toBe(-0.5)
      expect(Object.is(adjustAccelerometerXForPlatform(0, 'android'), 0)).toBe(true)
      expect(adjustAccelerometerXForPlatform(-0.5, 'ios')).toBe(-0.5)
      expect(adjustAccelerometerXForPlatform(0.5, 'ios')).toBe(0.5)
    })
  })

  describe('DailyResultShareCard & shareDailyResultCardPng', () => {
    const sampleCards: DailyCandleCard[] = [0, 1, 2, 3, 4].map((idx) => ({
      id: `2026-12-08-${idx}`,
      dateKey: '2026-12-08',
      index: idx,
      mint: SAMPLE_MINTS.JUP,
      symbol: `TOK${idx}`,
      name: `Token ${idx}`,
      visibleCandles: [
        { timestamp: 1700000000, open: 1, high: 1.05, low: 0.95, close: 1.02, volume: 1000 },
        { timestamp: 1700003600, open: 1.02, high: 1.08, low: 1.0, close: 1.04, volume: 1200 },
      ],
      revealCandles: [
        { timestamp: 1700007200, open: 1.04, high: 1.35, low: 1.02, close: 1.3, volume: 2200 },
      ],
      outcome: idx % 2 === 0 ? 'PUMP' : 'DUMP',
      movePct: idx % 2 === 0 ? 22.5 : -14.2,
      liquidityUsd: 250_000,
      exit1kSlippagePct: -0.5,
      quickRiskLabel: 'SAFE · Healthy pool liquidity',
      timeframeLabel: 'Recent 1h',
    }))

    it('renders DailyResultShareCard with 5 result rows, ExitAccuracyRing, SGT badge, and Data by CoinGecko footer', async () => {
      const picks = Object.fromEntries(
        sampleCards.map((c, idx) => [
          c.id,
          { correct: idx < 4, guess: c.outcome },
        ]),
      )

      const screen = await render(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <DailyResultShareCard
            challengeNumber={342}
            correctCount={4}
            totalCount={5}
            streakDays={7}
            seekerVerified
            cards={sampleCards}
            picks={picks}
          />
        </SafeAreaProvider>,
      )

      const card = screen.getByTestId('daily-result-share-card')
      expect(card).toBeTruthy()
      expect(within(card).getByText('HINDSIGHT EXIT TRAINER · #342')).toBeTruthy()
      expect(within(card).getByText('7d Streak')).toBeTruthy()
      expect(within(card).getByText('Seeker SGT Verified')).toBeTruthy()
      expect(within(card).getByText('4/5')).toBeTruthy()
      expect(within(card).getByText('Sharper Than Crowd')).toBeTruthy()
      expect(within(card).getByText('Data by CoinGecko')).toBeTruthy()
      for (const c of sampleCards) {
        expect(within(card).getByText(`$${c.symbol}`)).toBeTruthy()
      }
    })

    it('shares 1080x1350 PNG via captureRef + expo-sharing and falls back to Share.share with Data by CoinGecko', async () => {
      vi.mocked(captureRef).mockResolvedValueOnce('file:///tmp/daily-result.png')
      vi.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(true)

      const primary = await shareDailyResultCardPng({
        viewRef: { current: { mockView: true } },
        challengeNumber: 342,
        results: [true, true, true, true, false],
        streakDays: 7,
        seekerVerified: true,
      })

      expect(captureRef).toHaveBeenCalledWith(
        { current: { mockView: true } },
        { format: 'png', quality: 1, width: 1080, height: 1350, result: 'tmpfile' },
      )
      expect(Sharing.shareAsync).toHaveBeenCalledWith(
        'file:///tmp/daily-result.png',
        expect.objectContaining({ mimeType: 'image/png' }),
      )
      expect(primary.method).toBe('expo-sharing')
      expect(primary.source).toBe('view-shot')

      vi.mocked(captureRef).mockRejectedValueOnce(new Error('No view'))
      const shareSpy = vi.spyOn(Share, 'share').mockResolvedValueOnce({
        action: Share.sharedAction,
        activityType: undefined,
      })

      const fallback = await shareDailyResultCardPng({
        viewRef: { current: { mockView: true } },
        challengeNumber: 342,
        results: [true, false, true, true, true],
        streakDays: 3,
        seekerVerified: false,
      })

      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('HINDSIGHT #342 · 4/5'),
        }),
      )
      expect(fallback.method).toBe('rn-share')
      expect(fallback.summary).toContain('Data by CoinGecko')
      shareSpy.mockRestore()
    })
  })

  describe('requestDevnetAirdropSol', () => {
    it('tries direct https://api.devnet.solana.com with 500_000_000 lamports first, then falls back to AppConfig.devnetRpcUrl', async () => {
      const sigPrimary = '2'.repeat(88)
      const fetchPrimary = vi.fn(async () =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: sigPrimary }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )

      const resPrimary = await requestDevnetAirdropSol(SAMPLE_MINTS.SOL, undefined, fetchPrimary)
      expect(resPrimary.signature).toBe(sigPrimary)
      expect(fetchPrimary).toHaveBeenCalledTimes(1)
      expect(fetchPrimary).toHaveBeenCalledWith(
        'https://api.devnet.solana.com',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'requestAirdrop',
            params: [SAMPLE_MINTS.SOL, 500_000_000],
          }),
        }),
      )

      // Fallback path when direct Solana faucet returns 429
      const sigFallback = '3'.repeat(88)
      const fetchFallback = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'RATE_LIMITED', message: 'Busy' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: sigFallback }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )

      const resFallback = await requestDevnetAirdropSol(SAMPLE_MINTS.SOL, 500_000_000, fetchFallback)
      expect(resFallback.signature).toBe(sigFallback)
      expect(fetchFallback).toHaveBeenCalledTimes(2)
      expect(fetchFallback.mock.calls[0]?.[0]).toBe('https://api.devnet.solana.com')
      expect(fetchFallback.mock.calls[1]?.[0]).toBe(AppConfig.devnetRpcUrl)

      // Both failing throws DevnetFaucetError
      const fetchBothFail = vi
        .fn()
        .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
        .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))

      await expect(
        requestDevnetAirdropSol(SAMPLE_MINTS.SOL, 500_000_000, fetchBothFail),
      ).rejects.toBeInstanceOf(DevnetFaucetError)
    })
  })
})
