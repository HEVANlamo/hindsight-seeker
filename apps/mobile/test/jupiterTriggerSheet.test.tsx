import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS } from '@tapcheck/shared'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'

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

describe('PreTradeGuardSheet Auto TP (Jupiter Trigger Limit Orders)', () => {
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

  it('switches to Auto TP, applies size/target/expiry presets, validates spot guard, and signs non-custodial limit order', async () => {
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

    // Switch to Auto TP tab
    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    expect(await screen.findByTestId('auto-tp-panel')).toBeTruthy()
    expect(
      screen.getByText(
        /Signs a Jupiter on-chain limit order via your wallet — executes automatically if price hits target while you sleep\./i,
      ),
    ).toBeTruthy()

    // Defaults to suggestedTargetUsd ($1.80)
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('1.80')

    // Apply 50% of 200 JUP (= 100 JUP) and +25% target ($1.50 * 1.25 = $1.875)
    await fireEvent.press(screen.getByTestId('auto-tp-size-50'))
    expect(screen.getByTestId('auto-tp-amount-input').props.value).toBe('100')

    await fireEvent.press(screen.getByTestId('auto-tp-preset-25'))
    expect(screen.getByTestId('auto-tp-target-input').props.value).toBe('1.875')
    expect(String(screen.getByTestId('auto-tp-estimated-proceeds').props.children)).toContain('$187.50')

    // Select 24h expiry
    await fireEvent.press(screen.getByTestId('auto-tp-expiry-24h'))

    // Entering target <= spot shows clear warning and blocks submit
    fireEvent.changeText(screen.getByTestId('auto-tp-target-input'), '1.40')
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

    // Verify open orders list loaded & Cancel flow works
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

    // Zero banned AI-slop terms or bps jargon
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
})
