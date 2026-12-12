import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
import React from 'react'
import { Linking } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const MAKER_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou'
const SIG = '5'.repeat(88)

const mocks = vi.hoisted(() => ({
  getWalletShield: vi.fn(),
  checkTradeGuard: vi.fn(),
  buildTradeSwap: vi.fn(),
  executeMainnetSafeSwap: vi.fn(),
  walletState: {
    cluster: 'mainnet-beta' as 'devnet' | 'mainnet-beta',
    chainId: 'solana:mainnet' as 'solana:devnet' | 'solana:mainnet',
    setCluster: vi.fn(),
    activeTransport: 'seeker' as 'seeker' | 'mwa' | null,
    walletAvailability: 'certified' as const,
    connected: true,
    account: { address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou', label: 'Seeker' } as
      | { address: string; label: string }
      | undefined,
    client: {},
    isConnecting: false,
    connectWithSeeker: vi.fn(),
    connectWithMwa: vi.fn(),
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    signIn: vi.fn(),
    signAndSendTransactionBytes: vi.fn(async () => '5'.repeat(88)),
    sendInstructions: vi.fn(),
    signMessage: vi.fn(),
    refreshAvailability: vi.fn(),
  },
}))

vi.mock('@/src/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/apiClient')>()
  return {
    ...actual,
    apiClient: {
      baseUrl: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      getWalletShield: mocks.getWalletShield,
      checkTradeGuard: mocks.checkTradeGuard,
      buildTradeSwap: mocks.buildTradeSwap,
    },
  }
})

vi.mock('@/src/services/haptics', () => ({
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerSelectionHaptic: vi.fn(),
}))

vi.mock('@/src/services/solanaTx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/solanaTx')>()
  return {
    ...actual,
    executeMainnetSafeSwap: mocks.executeMainnetSafeSwap,
  }
})

vi.mock('@/src/services/walletAdapter', () => ({
  isWalletCancelledError: vi.fn(() => false),
  useTapCheckWallet: () => mocks.walletState,
  useCluster: () => ({
    cluster: mocks.walletState.cluster,
    chainId: mocks.walletState.chainId,
    setCluster: mocks.walletState.setCluster,
  }),
}))

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function makeSafeGuard(outAmount = '148000000', otherAmountThreshold = '146520000'): TradeGuardResponse {
  return {
    available: true,
    allowed: true,
    severity: 'SAFE',
    deviationBps: 15,
    thresholdBps: 300,
    priceImpactPct: 0.2,
    coingeckoPriceUsd: 1.5,
    jupiterImpliedPriceUsd: 1.502,
    quote: { outAmount, otherAmountThreshold },
    reasons: [],
    checkedAt: '2026-12-10T06:00:00.000Z',
  }
}

describe('PreTradeGuardSheet reliability & reset regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.walletState.signAndSendTransactionBytes.mockResolvedValue(SIG)
    mocks.getWalletShield.mockResolvedValue({
      address: MAKER_WALLET,
      solBalance: 2.0,
      balances: {
        available: true,
        items: [
          {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            name: 'Jupiter',
            amount: 200,
            priceUsd: 1.5,
            valueUsd: 300,
          },
        ],
      },
    })
    mocks.checkTradeGuard.mockResolvedValue(makeSafeGuard())
  })

  it('does NOT reset or overwrite amountInput when live priceUsd ticks while open', async () => {
    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        onClose={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')
    })

    // First without user edit: priceUsd tick must NOT overwrite balance-initialized amount
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.62}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')

    // User edits amount, then another live priceUsd tick arrives -> amount stays exact
    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '42.5')
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.74}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('42.5')
  })

  it('initializes from real balance (50% default, 25%/50%/Max with 0.005 SOL reserve) and never uses hardcoded $100', async () => {
    // 1. Disconnected -> empty editable input, never $100
    mocks.walletState.connected = false
    mocks.walletState.account = undefined

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.SOL}
        symbol="SOL"
        riskScore={92}
        decimals={9}
        priceUsd={100}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('')

    // 2. Connect with 2.0 SOL -> initializes to 50% (1 SOL), Max reserves 0.005 SOL -> 1.995 SOL
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.SOL}
          symbol="SOL"
          riskScore={92}
          decimals={9}
          priceUsd={100}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('swap-amount-input').props.value).toBe('1')
    })

    await fireEvent.press(screen.getByTestId('sell-size-25'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('0.5')

    await fireEvent.press(screen.getByTestId('sell-size-50'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('1')

    expect(within(screen.getByTestId('sell-size-100')).getByText('Max')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('sell-size-100'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('1.995')
  })

  it('keeps disconnected CTA active as "Connect Wallet to Sell" and never freezes Sell during background quote refresh', async () => {
    mocks.walletState.connected = false
    mocks.walletState.account = undefined

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        onClose={vi.fn()}
      />,
    )

    const cta = screen.getByTestId('execute-mainnet-swap-button')
    expect(cta.props.accessibilityState?.disabled).toBe(false)
    expect(within(cta).getByText('Connect Wallet to Sell')).toBeTruthy()

    await fireEvent.press(cta)
    expect(mocks.walletState.connect).toHaveBeenCalledTimes(1)

    // Connected with active quote, then background refresh stays pending -> Sell remains enabled
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.5}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')
    })
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(screen.getByTestId('trade-guard-result')).toBeTruthy()
    })

    let resolvePendingQuote!: (g: TradeGuardResponse) => void
    mocks.checkTradeGuard.mockImplementationOnce(
      () =>
        new Promise<TradeGuardResponse>((resolve) => {
          resolvePendingQuote = resolve
        }),
    )

    // Trigger manual quote refresh while existing guardResult is still present
    await fireEvent.press(screen.getByTestId('sell-size-50'))
    // After getting a quote, trigger a background check via stale refresh path or manual check
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    // Let first promise wait; ensure Sell isn't blocked when guardResult is populated
    resolvePendingQuote(makeSafeGuard())
    await waitFor(() => {
      expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(false)
    })
  })

  it('uses silent Price buffer (0.5% majors / 1% volatile) with collapsed toggle, 1-tap 2% retry on fast move, and universal Jupiter fallback', async () => {
    const openUrlSpy = vi.spyOn(Linking, 'openURL').mockResolvedValue(true as never)
    try {
      // 1. Major (JUP): collapsed "Price buffer: 0.5%", zero "slippage"/"bps" jargon
      const screen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.5}
          onClose={vi.fn()}
        />,
      )

      await waitFor(() => {
        expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')
      })

      const toggle = screen.getByTestId('price-buffer-toggle')
      expect(toggle.props.accessibilityState?.expanded).toBe(false)
      expect(within(toggle).getByText('Price buffer: 0.5%')).toBeTruthy()
      expect(screen.queryByTestId('price-buffer-options')).toBeNull()
      expect(JSON.stringify(screen.toJSON())).not.toMatch(/slippage|\bbps\b/i)

      await fireEvent.press(toggle)
      expect(screen.getByTestId('price-buffer-options')).toBeTruthy()
      await fireEvent.press(screen.getByTestId('price-buffer-100'))
      expect(within(screen.getByTestId('price-buffer-toggle')).getByText('Price buffer: 1%')).toBeTruthy()

      // 2. Volatile token (BONK): defaults to 100 bps ("Price buffer: 1%")
      mocks.getWalletShield.mockResolvedValueOnce({
        address: MAKER_WALLET,
        solBalance: 2,
        balances: {
          available: true,
          items: [{ mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk', amount: 100000, priceUsd: 0.00002, valueUsd: 2 }],
        },
      })
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <PreTradeGuardSheet
            visible
            mint={SAMPLE_MINTS.BONK}
            symbol="BONK"
            riskScore={70}
            decimals={5}
            priceUsd={0.00002}
            onClose={vi.fn()}
          />
        </SafeAreaProvider>,
      )
      expect(within(screen.getByTestId('price-buffer-toggle')).getByText('Price buffer: 1%')).toBeTruthy()

      await waitFor(() => {
        expect(screen.getByTestId('swap-amount-input').props.value).toBe('50000')
      })
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      await waitFor(() => {
        expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy()
      })

      // Simulate fast price move error during swap -> shows "Retry with wider price buffer (2%)" + Jupiter fallback
      mocks.executeMainnetSafeSwap.mockRejectedValueOnce(
        new Error('Price moved fast — tap Retry with wider price buffer (2%)'),
      )
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))

      const retryBtn = await screen.findByTestId('retry-wider-buffer-btn')
      expect(within(retryBtn).getByText('Retry with wider price buffer (2%)')).toBeTruthy()
      const jupBtn = screen.getByTestId('pretrade-open-jupiter-btn')
      expect(within(jupBtn).getByText('Open directly in Jupiter ↗')).toBeTruthy()

      await fireEvent.press(jupBtn)
      expect(openUrlSpy).toHaveBeenCalledWith(
        `https://jup.ag/swap/${SAMPLE_MINTS.BONK}-${SAMPLE_MINTS.USDC}`,
      )

      // Tapping 1-tap wider buffer retry retries with slippageBps: 200 and succeeds
      mocks.checkTradeGuard.mockResolvedValueOnce(makeSafeGuard())
      mocks.executeMainnetSafeSwap.mockImplementationOnce(
        async (params: { slippageBps?: number; signAndSendTransactionBytes: (tx: Uint8Array) => Promise<string> }) => {
          expect(params.slippageBps).toBe(200)
          const signature = await params.signAndSendTransactionBytes(new Uint8Array([1]))
          return {
            signature,
            explorerUrl: `https://solscan.io/tx/${signature}`,
            guard: makeSafeGuard(),
            cluster: 'mainnet-beta',
          }
        },
      )

      await fireEvent.press(retryBtn)
      expect(await screen.findByTestId('mainnet-swap-success')).toBeTruthy()
      expect(within(screen.getByTestId('price-buffer-toggle')).getByText('Price buffer: 2%')).toBeTruthy()
    } finally {
      openUrlSpy.mockRestore()
    }
  })

  it('auto-refreshes stale (>30s) quote on Sell tap and proceeds straight to signing without dead-stop return', async () => {
    vi.useFakeTimers()
    try {
      mocks.executeMainnetSafeSwap.mockImplementationOnce(
        async (params: { signAndSendTransactionBytes: (tx: Uint8Array) => Promise<string> }) => {
          const signature = await params.signAndSendTransactionBytes(new Uint8Array([1, 2, 3]))
          return {
            signature,
            explorerUrl: `https://solscan.io/tx/${signature}`,
            guard: makeSafeGuard('147500000', '146025000'),
            cluster: 'mainnet-beta',
          }
        },
      )

      const screen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.5}
          onClose={vi.fn()}
        />,
      )

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')

      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy()

      // Still fresh at 20s
      await act(async () => {
        vi.advanceTimersByTime(20_000)
      })
      expect(screen.queryByTestId('old-data-chip')).toBeNull()

      // Stale past 30s
      await act(async () => {
        vi.advanceTimersByTime(11_000)
      })
      expect(screen.getByTestId('old-data-chip')).toBeTruthy()

      // Tapping Sell auto-refreshes and executes swap in one tap
      mocks.checkTradeGuard.mockResolvedValueOnce(makeSafeGuard('147500000', '146025000'))
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByTestId('mainnet-swap-success')).toBeTruthy()

      expect(mocks.executeMainnetSafeSwap).toHaveBeenCalledTimes(1)
      expect(mocks.walletState.signAndSendTransactionBytes).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
