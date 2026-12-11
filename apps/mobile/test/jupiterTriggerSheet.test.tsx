import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS } from '@tapcheck/shared'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatTargetUsdInput, PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { WalletSeekerSheet } from '@/src/components/WalletSeekerSheet'
import { resolveTriggerTokenDecimals } from '@/src/services/triggerOrders'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const MAKER_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou'
const ORDER_PUBKEY = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL'

const mocks = vi.hoisted(() => ({
  getWalletShield: vi.fn(),
  triggerSuccessHaptic: vi.fn(async () => undefined),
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
    connect: vi.fn(),
    disconnect: vi.fn(async () => undefined),
    signIn: vi.fn(),
    signAndSendTransactionBytes: vi.fn(
      async () => 'TriggerSig111111111111111111111111111111111111111',
    ),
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
      checkTradeGuard: vi.fn(),
      buildTradeSwap: vi.fn(),
    },
  }
})

vi.mock('@/src/services/haptics', () => ({
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
  triggerSelectionHaptic: vi.fn(),
}))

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

describe('PreTradeGuardSheet Auto TP & WalletSeekerSheet regressions', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>
  let capturedCreateBodies: Array<Record<string, unknown>>
  let capturedCancelBodies: Array<Record<string, unknown>>

  beforeEach(() => {
    vi.clearAllMocks()
    capturedCreateBodies = []
    capturedCancelBodies = []
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.walletState.signAndSendTransactionBytes.mockResolvedValue(
      'TriggerSig111111111111111111111111111111111111111',
    )

    mocks.getWalletShield.mockResolvedValue({
      address: MAKER_WALLET,
      solBalance: 4.0,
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
      pnl: {
        available: false,
        realizedPnlUsd: null,
        unrealizedPnlUsd: null,
        totalPnlUsd: null,
        winRatePct: null,
      },
      recentTrades: { available: false, trades: null },
      riskFlags: [],
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-10T06:00:00.000Z',
      warnings: [],
    })

    let activeOrdersList = [
      {
        orderKey: ORDER_PUBKEY,
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '50000000',
        takingAmountAtomic: '100000000',
        remainingMakingAmountAtomic: '50000000',
        remainingTakingAmountAtomic: '100000000',
        status: 'active',
        createdAt: '2026-12-10T05:00:00.000Z',
        expiresAtIso: '2026-12-17T05:00:00.000Z',
      },
    ]

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

      if (url.includes('/api/trade/trigger/orders')) {
        return new Response(
          JSON.stringify({
            available: true,
            orders: activeOrdersList,
            reason: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.includes('/api/trade/trigger/create')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        capturedCreateBodies.push(body)
        return new Response(
          JSON.stringify({
            order: 'NewOrder11111111111111111111111111111111111',
            transactionBase64: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            requestId: 'req-create-1',
            makingAmountAtomic: body.makingAmountAtomic,
            takingAmountAtomic: '187500000',
            targetPriceUsd: body.targetPriceUsd,
            expiresAtIso: '2026-12-17T06:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.includes('/api/trade/trigger/cancel')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        capturedCancelBodies.push(body)
        activeOrdersList = []
        return new Response(
          JSON.stringify({
            order: body.order,
            transactionBase64: 'BQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            requestId: 'req-cancel-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      return new Response(JSON.stringify({}), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  it('switches to Auto TP, renders 2-line preview, validates spot guard, and signs non-custodial limit order', async () => {
    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        suggestedTargetUsd={1.8}
        onClose={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(mocks.getWalletShield).toHaveBeenCalledWith(MAKER_WALLET)
    })

    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    expect(await screen.findByTestId('auto-tp-panel')).toBeTruthy()
    expect(screen.queryByText(/while you sleep/i)).toBeNull()
    expect(screen.queryByText(/Non-custodial on-chain limit/i)).toBeNull()

    // Defaults to suggestedTargetUsd ($1.80)
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('1.80')

    // Apply 50% of 200 JUP (= 100 JUP) and +25% target ($1.50 * 1.25 = $1.875)
    await fireEvent.press(screen.getByTestId('auto-tp-size-50'))
    expect(screen.getByTestId('auto-tp-amount-input').props.value).toBe('100')

    await fireEvent.press(screen.getByTestId('auto-tp-preset-25'))
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('1.875')
    await fireEvent.press(screen.getByTestId('auto-tp-expiry-24h'))

    // Crisp 2-line preview assertions
    expect(screen.getByTestId('auto-tp-preview-target').props.children).toBe(
      'Target $1.88 (+25.0%) · Exp 24h',
    )
    expect(screen.getByTestId('auto-tp-estimated-proceeds').props.children).toBe(
      'Est. Proceeds ~$187.50 USDC',
    )

    // Entering target <= spot shows concise warning and blocks submit
    await fireEvent.changeText(screen.getByTestId('auto-tp-target-input'), '1.40')
    expect(await screen.findByTestId('auto-tp-target-warning')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))
    expect(capturedCreateBodies).toHaveLength(0)

    // Restore valid +25% target ($1.875) and submit
    await fireEvent.press(screen.getByTestId('auto-tp-preset-25'))
    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))

    await waitFor(() => {
      expect(capturedCreateBodies).toHaveLength(1)
      expect(mocks.walletState.signAndSendTransactionBytes).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        { targetCluster: 'mainnet-beta' },
      )
    })

    expect(capturedCreateBodies[0]).toMatchObject({
      maker: MAKER_WALLET,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      makingAmountAtomic: '100000000',
      targetPriceUsd: 1.875,
      inputDecimals: 6,
      currentPriceUsd: 1.5,
    })

    expect(await screen.findByTestId('auto-tp-success')).toBeTruthy()
    expect(screen.getByTestId('auto-tp-solscan-link')).toBeTruthy()
    expect(mocks.triggerSuccessHaptic).toHaveBeenCalledTimes(1)

    const openOrdersCard = await screen.findByTestId('auto-tp-open-orders')
    expect(within(openOrdersCard).getByTestId(`auto-tp-order-row-${ORDER_PUBKEY}`)).toBeTruthy()

    mocks.walletState.signAndSendTransactionBytes.mockResolvedValueOnce(
      'CancelSig1111111111111111111111111111111111111111',
    )
    await fireEvent.press(screen.getByTestId(`auto-tp-cancel-${ORDER_PUBKEY}`))

    await waitFor(() => {
      expect(capturedCancelBodies).toHaveLength(1)
      expect(capturedCancelBodies[0]).toEqual({
        maker: MAKER_WALLET,
        order: ORDER_PUBKEY,
      })
    })
    expect(await screen.findByTestId('auto-tp-cancel-success')).toBeTruthy()

    const treeText = JSON.stringify(screen.toJSON())
    expect(treeText).not.toMatch(/bps|1-tap|neural|causal proof|proof tiles|quant ensemble|TapCheck/i)
  })

  it('defaults target price to +15% above spot when suggestedTargetUsd is omitted', async () => {
    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={80}
        decimals={6}
        priceUsd={2.0}
        onClose={vi.fn()}
      />,
    )

    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('2.30')
  })

  it('resets target/amount cleanly when switching SOL -> BONK, avoids scientific notation, and uses BONK 5-decimal fallback', async () => {
    expect(formatTargetUsdInput(0.00000187)).toBe('0.00000187')
    expect(formatTargetUsdInput(0.00000042)).toBe('0.00000042')
    expect(resolveTriggerTokenDecimals(SAMPLE_MINTS.BONK, null)).toBe(5)

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.SOL}
        symbol="SOL"
        riskScore={90}
        decimals={9}
        priceUsd={60}
        suggestedTargetUsd={72}
        onClose={vi.fn()}
      />,
    )

    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('72')

    // User edits SOL target, then closes and reopens on tiny-price BONK
    await fireEvent.changeText(screen.getByTestId('auto-tp-target-input'), '80')
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('80')

    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible={false}
          mint={SAMPLE_MINTS.SOL}
          symbol="SOL"
          riskScore={90}
          decimals={9}
          priceUsd={60}
          suggestedTargetUsd={72}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )

    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.BONK}
          symbol="BONK"
          riskScore={72}
          decimals={5}
          priceUsd={0.00000187}
          suggestedTargetUsd={0.00000215}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )

    const bonkTargetVal = screen.getByTestId('auto-tp-target-input').props.value
    expect(bonkTargetVal).toBe('0.00000215')
    expect(bonkTargetVal).not.toMatch(/e/i)

    // +25% preset keeps full sub-cent precision above spot
    await fireEvent.press(screen.getByTestId('auto-tp-preset-25'))
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('0.000002338')
    expect(screen.queryByTestId('auto-tp-target-warning')).toBeNull()

    // Delayed price arrival after switching to a token with priceUsd=null auto-hydrates +15%
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.LONG_TAIL_SAMPLE}
          symbol="MNGO"
          riskScore={65}
          decimals={6}
          priceUsd={null}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('')

    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.LONG_TAIL_SAMPLE}
          symbol="MNGO"
          riskScore={65}
          decimals={6}
          priceUsd={0.00000187}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('0.00000215')

    // Omitted decimals on BONK falls back to 5 decimals when submitting
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.BONK}
          symbol="BONK"
          riskScore={72}
          priceUsd={0.00000187}
          suggestedTargetUsd={0.00000215}
          onClose={vi.fn()}
        />
      </SafeAreaProvider>,
    )

    await fireEvent.changeText(screen.getByTestId('auto-tp-amount-input'), '1000')
    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))

    await waitFor(() => {
      expect(capturedCreateBodies).toHaveLength(1)
    })
    expect(capturedCreateBodies[0]).toMatchObject({
      inputMint: SAMPLE_MINTS.BONK,
      makingAmountAtomic: '100000000',
      inputDecimals: 5,
    })
  })

  it('maps upstream insufficient SOL/rent errors to plain English and recovers on retry', async () => {
    let failOnce = true
    fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/trade/trigger/orders')) {
        return new Response(JSON.stringify({ available: true, orders: [], reason: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/trade/trigger/create')) {
        if (failOnce) {
          failOnce = false
          return new Response(
            JSON.stringify({
              error: 'JUPITER_TRIGGER_CREATE_FAILED',
              message: 'Jupiter Trigger createOrder returned HTTP 400: insufficient lamports for rent',
            }),
            { status: 502, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        capturedCreateBodies.push(body)
        return new Response(
          JSON.stringify({
            order: 'RecoveredOrder111111111111111111111111111111',
            transactionBase64: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            requestId: 'req-retry-1',
            makingAmountAtomic: body.makingAmountAtomic,
            takingAmountAtomic: '180000000',
            targetPriceUsd: body.targetPriceUsd,
            expiresAtIso: '2026-12-17T06:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        suggestedTargetUsd={1.8}
        onClose={vi.fn()}
      />,
    )

    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))

    const banner = await screen.findByTestId('pretrade-error-banner')
    expect(
      within(banner).getByText('Not enough token balance or SOL for order rent & network fees.'),
    ).toBeTruthy()
    expect(within(banner).queryByText(/HTTP 400/i)).toBeNull()

    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))
    expect(await screen.findByTestId('auto-tp-success')).toBeTruthy()
    expect(screen.queryByTestId('pretrade-error-banner')).toBeNull()
  })

  it('WalletSeekerSheet shows friendly .skr 404 message, ignores stale rapid scans, and renders clean Value -> Net Exit rows', async () => {
    mocks.walletState.connected = false
    mocks.walletState.account = undefined

    let resolveSlow!: (res: Response) => void
    const slowPromise = new Promise<Response>((resolve) => {
      resolveSlow = resolve
    })

    fetchSpy.mockImplementation(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/wallet/unknown.skr/triage')) {
        return new Response(
          JSON.stringify({
            error: 'SKR_DOMAIN_NOT_FOUND',
            message: 'Seeker domain "unknown.skr" is unregistered or has expired.',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('/api/wallet/slow.skr/triage')) {
        return slowPromise
      }
      if (url.includes('/api/wallet/fast.skr/triage')) {
        return new Response(
          JSON.stringify({
            walletAddress: MAKER_WALLET,
            resolvedFromSkr: 'fast.skr',
            totalValueUsd: 2400,
            atRiskValueUsd: 2400,
            estimatedTotalNetExitUsd: 2320,
            urgentCount: 1,
            headline: '1 position flagged for exit or trim.',
            holdings: [
              {
                mint: SAMPLE_MINTS.JUP,
                symbol: 'JUP',
                amount: 1600,
                priceUsd: 1.5,
                valueUsd: 2400,
                estimatedNetExitUsd: 2320,
                urgency: 'TRIM_PROFIT',
                urgencyScore: 70,
                action: 'TAKE_PROFIT',
                actionLabel: 'Take Profit',
                dropProb24hPct: 64,
                reason: 'Take profit zone',
              },
            ],
            warnings: [],
            updatedAt: '2026-12-10T10:00:00.000Z',
            cached: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })

    const screen = await wrapSafe(
      <WalletSeekerSheet
        visible
        onClose={vi.fn()}
        verification={null}
        onVerificationChange={vi.fn()}
      />,
    )

    // Friendly 404 .skr error copy
    await fireEvent.changeText(screen.getByTestId('wallet-watch-input'), 'unknown.skr')
    await fireEvent.press(screen.getByTestId('wallet-watch-scan-btn'))

    const errNode = await screen.findByTestId('wallet-triage-error')
    expect(errNode.props.children).toBe(
      'Domain not found — check spelling or paste a Solana wallet address.',
    )

    // Rapid scan: start slow.skr then immediately scan fast.skr
    await fireEvent.changeText(screen.getByTestId('wallet-watch-input'), 'slow.skr')
    await fireEvent.press(screen.getByTestId('wallet-watch-scan-btn'))

    await fireEvent.changeText(screen.getByTestId('wallet-watch-input'), 'fast.skr')
    await fireEvent.press(screen.getByTestId('wallet-watch-scan-btn'))

    const jupRow = await screen.findByTestId(`wallet-holding-row-${SAMPLE_MINTS.JUP}`)
    expect(within(jupRow).getByText('$2,400 -> $2,320 net')).toBeTruthy()

    const summary = screen.getByTestId('wallet-triage-summary')
    expect(within(summary).getByText('Total')).toBeTruthy()
    expect(within(summary).getByText('At Risk')).toBeTruthy()
    expect(within(summary).getByText('Urgent')).toBeTruthy()

    // Late resolution of slow.skr must NEVER overwrite fast.skr results
    await act(async () => {
      resolveSlow(
        new Response(
          JSON.stringify({
            walletAddress: MAKER_WALLET,
            resolvedFromSkr: 'slow.skr',
            totalValueUsd: 9000,
            atRiskValueUsd: 9000,
            estimatedTotalNetExitUsd: 8000,
            urgentCount: 1,
            headline: 'Stale slow scan.',
            holdings: [
              {
                mint: SAMPLE_MINTS.BONK,
                symbol: 'BONK',
                amount: 1000,
                priceUsd: 9,
                valueUsd: 9000,
                estimatedNetExitUsd: 8000,
                urgency: 'EXIT_NOW',
                urgencyScore: 99,
                action: 'STOP_LOSS_RISK',
                actionLabel: 'Exit Risk',
                dropProb24hPct: 90,
                reason: 'Stale',
              },
            ],
            warnings: [],
            updatedAt: '2026-12-10T10:00:00.000Z',
            cached: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      await Promise.resolve()
    })

    expect(screen.getByTestId(`wallet-holding-row-${SAMPLE_MINTS.JUP}`)).toBeTruthy()
    expect(screen.queryByTestId(`wallet-holding-row-${SAMPLE_MINTS.BONK}`)).toBeNull()
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/bps|1-tap|neural|causal proof|proof tiles|quant ensemble|TapCheck/i)
  })
})
