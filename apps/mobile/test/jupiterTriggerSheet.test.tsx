import { getAddMemoInstruction } from '@solana-program/memo'
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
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
const VALID_TRIGGER_SIG = '5'.repeat(88)
const VALID_CANCEL_SIG = '6'.repeat(88)

function buildCompiledTxBase64(feePayer: string): string {
  const compiled = pipe(
    createTransactionMessage({ version: 0 }),
    (msg) => setTransactionMessageFeePayer(feePayer as Address, msg),
    (msg) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: '11111111111111111111111111111111' as never,
          lastValidBlockHeight: 500n,
        },
        msg,
      ),
    (msg) =>
      appendTransactionMessageInstructions(
        [
          getAddMemoInstruction(
            { memo: 'Hindsight|trigger-test' },
            { programAddress: 'j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X' as Address },
          ),
        ],
        msg,
      ),
    compileTransaction,
  )
  return Buffer.from(getTransactionEncoder().encode(compiled)).toString('base64')
}

const mocks = vi.hoisted(() => ({
  getWalletShield: vi.fn(),
  checkTradeGuard: vi.fn(),
  buildTradeSwap: vi.fn(),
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
  let validMakerTxBase64: string

  beforeEach(() => {
    vi.clearAllMocks()
    capturedCreateBodies = []
    capturedCancelBodies = []
    validMakerTxBase64 = buildCompiledTxBase64(MAKER_WALLET)
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.walletState.signAndSendTransactionBytes.mockResolvedValue(VALID_TRIGGER_SIG)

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

      if (url.includes('/api/rpc/')) {
        const rpcBody = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
        if (rpcBody.method === 'simulateTransaction') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 10 }, value: { err: null } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (rpcBody.method === 'getLatestBlockhash') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                context: { slot: 10 },
                value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 9999 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (rpcBody.method === 'getSignatureStatuses') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                context: { slot: 10 },
                value: [{ err: null, confirmationStatus: 'confirmed' }],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (rpcBody.method === 'getBlockHeight') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: 100 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }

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
            transactionBase64: validMakerTxBase64,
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
            transactionBase64: validMakerTxBase64,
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

    // Crisp 2-line Auto-Sell notice assertions (no escrow jargon)
    expect(screen.getByTestId('auto-tp-preview-target').props.children).toBe(
      'Holds 100 JUP in this sell order until it fills or you cancel → ~$187.50',
    )
    expect(screen.getByTestId('auto-tp-estimated-proceeds').props.children).toBe(
      'Cancel anytime to return your coins',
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

    mocks.walletState.signAndSendTransactionBytes.mockResolvedValueOnce(VALID_CANCEL_SIG)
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
    expect(treeText).not.toMatch(/bps|1-tap|neural|causal proof|proof tiles|quant ensemble|TapCheck|escrow|order rent|Auto TP|above spot|Trigger \(\$\)/i)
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
      if (url.includes('/api/rpc/')) {
        const rpcBody = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
        if (rpcBody.method === 'simulateTransaction') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 10 }, value: { err: null } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (rpcBody.method === 'getLatestBlockhash') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                context: { slot: 10 },
                value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 9999 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (rpcBody.method === 'getSignatureStatuses') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                context: { slot: 10 },
                value: [{ err: null, confirmationStatus: 'confirmed' }],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }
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
            transactionBase64: validMakerTxBase64,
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
    await waitFor(() => {
      expect(screen.getByTestId('auto-tp-amount-input').props.value).toBe('100')
    })
    await fireEvent.press(screen.getByTestId('create-auto-tp-button'))

    const banner = await screen.findByTestId('pretrade-error-banner')
    expect(
      within(banner).getByText('Not enough token balance or SOL for network fees.'),
    ).toBeTruthy()
    expect(within(banner).queryByText(/HTTP 400|order rent/i)).toBeNull()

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

  it('PreTradeGuardSheet hides Get Quote when fresh, computes You get directly from outAmount, uses plain status labels, and keeps BLOCK unbypassable', async () => {
    const warnGuardWithBpsReason: TradeGuardResponse = {
      available: true,
      allowed: true,
      severity: 'WARN',
      deviationBps: 185,
      thresholdBps: 300,
      priceImpactPct: 1.2,
      coingeckoPriceUsd: 1.5,
      jupiterImpliedPriceUsd: 1.528,
      quote: {
        outAmount: '148000000',
        otherAmountThreshold: '141250000',
      },
      reasons: ['Deviation 185 bps is moderate'],
      checkedAt: '2026-12-10T06:00:00.000Z',
    }
    mocks.checkTradeGuard.mockResolvedValueOnce(warnGuardWithBpsReason)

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

    // Only Sell Now and Auto-Sell at Target tabs exist; Devnet Test tab is removed
    expect(screen.getByTestId('tab-mainnet-swap')).toBeTruthy()
    expect(screen.getByTestId('tab-auto-tp')).toBeTruthy()
    expect(screen.queryByTestId('tab-devnet-memo')).toBeNull()
    expect(screen.queryByText('Devnet Test')).toBeNull()

    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))

    await waitFor(() => {
      expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy()
    })

    // Fresh quote hides redundant manual Get Quote button
    expect(screen.queryByTestId('run-trade-guard-button')).toBeNull()

    // Direct outAmount math (148000000 / 10^6 = $148.00, no double-subtract of priceImpactPct) >= $141.25 min
    expect(screen.getByTestId('trade-guard-net-proceeds').props.children).toBe(
      'You get: ~$148.00 (Dollars (USDC))',
    )
    expect(within(screen.getByTestId('trade-guard-severity-pill')).getByText('High price cost')).toBeTruthy()

    // Exact Minimum you receive from otherAmountThreshold (141250000 / 10^6 = $141.25 USDC)
    expect(within(screen.getByTestId('sign-card-give')).getByText('You give')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-give')).getByText('$150.00')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-get')).getByText('You get about')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-get')).getByText('$148.00')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-fee')).getByText('Fee')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-fee')).getByText('$0.001')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-worst')).getByText('Worst case')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-worst')).getByText('$141.25')).toBeTruthy()

    // Sanitized reason renders percentage with zero bps / MWA / Spread / Impact jargon
    expect(screen.getByText(/Deviation 1\.85% is moderate/)).toBeTruthy()
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/bps|MWA · Mainnet|Spread:|Impact:/i)

    // WARN checkbox gates execution
    expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(true)
    await fireEvent.press(screen.getByTestId('override-warn-checkbox'))
    expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(false)

    // BLOCK guard stays strictly unbypassable (edit amount to trigger Get Quote for BLOCK check)
    mocks.checkTradeGuard.mockResolvedValueOnce({
      available: true,
      allowed: false,
      severity: 'BLOCK',
      deviationBps: 450,
      thresholdBps: 300,
      priceImpactPct: 5.5,
      coingeckoPriceUsd: 1.5,
      jupiterImpliedPriceUsd: 1.57,
      quote: { outAmount: '136000000', otherAmountThreshold: '130000000' },
      reasons: ['Deviation 450 bps exceeds 300 bps threshold'],
      checkedAt: '2026-12-10T06:00:00.000Z',
    })
    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '101')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(screen.getByTestId('execute-mainnet-swap-button')).toBeTruthy()
      expect(within(screen.getByTestId('execute-mainnet-swap-button')).getByText('Blocked — cost over 3%')).toBeTruthy()
    })
    expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(true)
    expect(screen.queryByTestId('override-warn-checkbox')).toBeNull()
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/bps/i)
  })

  it('PreTradeGuardSheet fixes USDC -> SOL proceeds math ($1.00 input, no 150x overstatement) and respects initialPositionUsd', async () => {
    mocks.checkTradeGuard.mockResolvedValueOnce({
      available: true,
      allowed: true,
      severity: 'SAFE',
      deviationBps: 10,
      thresholdBps: 300,
      priceImpactPct: 0.1,
      coingeckoPriceUsd: 150, // SOL spot price returned when input is USDC
      jupiterImpliedPriceUsd: 150,
      quote: {
        inAmount: '1000000000', // 1000 USDC
        outAmount: '6660000000', // 6.66 SOL (~$999)
        otherAmountThreshold: '6593400000', // 6.5934 SOL (~$989.01)
      },
      reasons: [],
      checkedAt: '2026-12-10T06:00:00.000Z',
    })

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.USDC}
        symbol="USDC"
        riskScore={95}
        decimals={6}
        priceUsd={1}
        initialPositionUsd={1000}
        onClose={vi.fn()}
      />,
    )

    // initialPositionUsd={1000} pre-fills 1000 USDC
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('1000')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))

    await waitFor(() => {
      expect(screen.getByTestId('trade-guard-net-proceeds')).toBeTruthy()
    })

    // 6.66 SOL * $150 = $999.00 (NOT ~$150,000!), and You get ($999.00) >= Minimum ($989.01)
    expect(screen.getByTestId('trade-guard-net-proceeds').props.children).toBe(
      'You get: ~$999.00 (SOL)',
    )
    expect(within(screen.getByTestId('sign-card-give')).getByText('$1,000')).toBeTruthy()
    expect(within(screen.getByTestId('sign-card-worst')).getByText('$989.01')).toBeTruthy()
    expect(within(screen.getByTestId('trade-guard-severity-pill')).getByText('Good price')).toBeTruthy()
  })

  it('PreTradeGuardSheet renders pending trigger receipt ("Submitted — verify on Solscan") when confirmation times out', async () => {
    vi.useFakeTimers()
    try {
      fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (url.includes('/api/rpc/')) {
          const rpcBody = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
          if (rpcBody.method === 'simulateTransaction') {
            return new Response(
              JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 10 }, value: { err: null } } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          if (rpcBody.method === 'getLatestBlockhash') {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: {
                  context: { slot: 10 },
                  value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 9999 },
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          if (rpcBody.method === 'getSignatureStatuses') {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: {
                  context: { slot: 10 },
                  value: [{ err: null, confirmationStatus: 'processed' }],
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          if (rpcBody.method === 'getBlockHeight') {
            return new Response(
              JSON.stringify({ jsonrpc: '2.0', id: 1, result: 100 }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
        }
        if (url.includes('/api/trade/trigger/orders')) {
          return new Response(JSON.stringify({ available: true, orders: [], reason: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('/api/trade/trigger/create')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
          return new Response(
            JSON.stringify({
              order: 'PendingOrder1111111111111111111111111111111',
              transactionBase64: validMakerTxBase64,
              requestId: 'req-pending-1',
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
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByTestId('auto-tp-amount-input').props.value).toBe('100')
      await fireEvent.press(screen.getByTestId('create-auto-tp-button'))

      for (let i = 0; i < 16; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000)
        })
      }

      const pendingBox = screen.getByTestId('auto-tp-pending')
      expect(pendingBox).toBeTruthy()
      expect(within(pendingBox).getByText('Submitted — verify on Solscan')).toBeTruthy()
      expect(screen.getByTestId('auto-tp-solscan-link')).toBeTruthy()
      expect(screen.queryByTestId('auto-tp-success')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('PreTradeGuardSheet auto-quotes after 300ms debounce, ignores offline/zero/stale responses, shows Refresh after >30s, and aborts if stale refresh worsens', async () => {
    vi.useFakeTimers()
    try {
      const safeGuard = (outAtomic: string, minOutAtomic: string = outAtomic): TradeGuardResponse => ({
        available: true,
        allowed: true,
        severity: 'SAFE',
        deviationBps: 15,
        thresholdBps: 300,
        priceImpactPct: 0.2,
        coingeckoPriceUsd: 1.5,
        jupiterImpliedPriceUsd: 1.502,
        quote: { outAmount: outAtomic, otherAmountThreshold: minOutAtomic },
        reasons: [],
        checkedAt: '2026-12-10T06:00:00.000Z',
      })

      // 1. Offline or 0 amount must NOT trigger auto-quote
      const offlineScreen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={88}
          decimals={6}
          priceUsd={1.5}
          isOffline
          onClose={vi.fn()}
        />,
      )
      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      expect(mocks.checkTradeGuard).not.toHaveBeenCalled()

      await offlineScreen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <PreTradeGuardSheet
            visible
            mint={SAMPLE_MINTS.JUP}
            symbol="JUP"
            riskScore={88}
            decimals={6}
            priceUsd={1.5}
            isOffline={false}
            onClose={vi.fn()}
          />
        </SafeAreaProvider>,
      )

      // Clear amount to 0 -> must not auto-quote
      await fireEvent.changeText(offlineScreen.getByTestId('swap-amount-input'), '0')
      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      expect(mocks.checkTradeGuard).not.toHaveBeenCalled()

      // 2. Out-of-order / stale response suppression on debounced edits
      let resolveFirst!: (val: TradeGuardResponse) => void
      const firstPromise = new Promise<TradeGuardResponse>((resolve) => {
        resolveFirst = resolve
      })
      mocks.checkTradeGuard
        .mockReturnValueOnce(firstPromise)
        .mockResolvedValueOnce(safeGuard('295000000'))

      await fireEvent.changeText(offlineScreen.getByTestId('swap-amount-input'), '100')
      await act(async () => {
        vi.advanceTimersByTime(310)
      })
      expect(mocks.checkTradeGuard).toHaveBeenCalledTimes(1)

      await fireEvent.changeText(offlineScreen.getByTestId('swap-amount-input'), '200')
      await act(async () => {
        vi.advanceTimersByTime(310)
        await Promise.resolve()
      })
      expect(mocks.checkTradeGuard).toHaveBeenCalledTimes(2)
      expect(
        within(offlineScreen.getByTestId('sign-card-worst')).getByText('$295.00'),
      ).toBeTruthy()
      // Fresh quote hides Get Quote / Refresh button
      expect(offlineScreen.queryByTestId('run-trade-guard-button')).toBeNull()

      // Late resolution of first request must NOT overwrite newer $295.00 USDC quote
      await act(async () => {
        resolveFirst(safeGuard('111000000'))
        await Promise.resolve()
      })
      expect(
        within(offlineScreen.getByTestId('sign-card-worst')).getByText('$295.00'),
      ).toBeTruthy()

      // 3. Stays fresh at 20s, then >30s stale quote surfaces compact Refresh button and aborts before signing if fresh outAmount < reviewedMinOutAtomic
      await act(async () => {
        vi.advanceTimersByTime(20_000)
      })
      expect(offlineScreen.queryByTestId('run-trade-guard-button')).toBeNull()

      await act(async () => {
        vi.advanceTimersByTime(11_000)
      })
      const refreshBtn = offlineScreen.getByTestId('run-trade-guard-button')
      expect(within(refreshBtn).getByText('Refresh')).toBeTruthy()

      mocks.checkTradeGuard.mockResolvedValueOnce(safeGuard('280000000'))
      await fireEvent.press(offlineScreen.getByTestId('execute-mainnet-swap-button'))
      await act(async () => {
        await Promise.resolve()
      })
      expect(mocks.checkTradeGuard).toHaveBeenCalledTimes(3)
      expect(mocks.buildTradeSwap).not.toHaveBeenCalled()
      expect(offlineScreen.getByTestId('pretrade-error-banner')).toBeTruthy()
      expect(
        within(offlineScreen.getByTestId('pretrade-error-banner')).getByText(
          /Price moved lower than the quote you reviewed/i,
        ),
      ).toBeTruthy()
      expect(offlineScreen.getByTestId('retry-wider-buffer-btn')).toBeTruthy()
      expect(offlineScreen.getByTestId('pretrade-open-jupiter-btn')).toBeTruthy()
      expect(JSON.stringify(offlineScreen.toJSON())).not.toMatch(/bps/i)
    } finally {
      vi.useRealTimers()
    }
  })

  it('WalletSeekerSheet renders single Connect Wallet button, collapsed Developer & Judge Tools drawer, and resets verification via useEffect on disconnect', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.walletState.connected = false
    mocks.walletState.account = undefined

    const onVerificationChange = vi.fn()

    try {
      const screen = await wrapSafe(
        <WalletSeekerSheet
          visible
          onClose={vi.fn()}
          verification={null}
          onVerificationChange={onVerificationChange}
        />,
      )

      // Single Connect Wallet button (no split Connect Seeker / Connect MWA)
      expect(screen.getByTestId('wallet-sheet-connect')).toBeTruthy()
      expect(screen.queryByTestId('wallet-sheet-connect-seeker')).toBeNull()
      expect(screen.queryByTestId('wallet-sheet-connect-mwa')).toBeNull()

      // Developer & Judge Tools collapsed by default
      const toggle = screen.getByTestId('wallet-dev-tools-toggle')
      expect(toggle.props.accessibilityState?.expanded).toBe(false)
      expect(screen.queryByTestId('wallet-dev-tools-panel')).toBeNull()
      expect(screen.queryByTestId('wallet-cluster-segmented')).toBeNull()

      // Expand Developer & Judge Tools -> reveals cluster toggle, Devnet Test, and Seeker SGT
      await fireEvent.press(toggle)
      expect(screen.getByTestId('wallet-dev-tools-panel')).toBeTruthy()
      expect(screen.getByTestId('wallet-cluster-segmented')).toBeTruthy()
      expect(screen.getByTestId('sign-devnet-memo-button')).toBeTruthy()

      // Connect wallet, verify, then disconnect via state transition -> resets verification in useEffect without render warnings
      mocks.walletState.connected = true
      mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WalletSeekerSheet
            visible
            onClose={vi.fn()}
            verification={{
              verified: true,
              address: MAKER_WALLET,
              hasSgt: true,
              sgtMints: [],
              primarySgtMint: null,
              isFirstClaimForSgt: true,
              sgtAlreadyClaimedByOtherWallet: false,
              skrBalance: 100,
              tier: 'SEEKER_PRO',
              devAllowlisted: false,
              verifiedAt: '2026-12-10T06:00:00.000Z',
            }}
            onVerificationChange={onVerificationChange}
          />
        </SafeAreaProvider>,
      )

      expect(screen.getByTestId('wallet-sheet-verify-sgt')).toBeTruthy()

      onVerificationChange.mockClear()
      mocks.walletState.connected = false
      mocks.walletState.account = undefined
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WalletSeekerSheet
            visible
            onClose={vi.fn()}
            verification={null}
            onVerificationChange={onVerificationChange}
          />
        </SafeAreaProvider>,
      )

      await waitFor(() => {
        expect(onVerificationChange).toHaveBeenCalledWith(null)
      })
      const setStateWarnings = consoleErrorSpy.mock.calls.filter((call) =>
        call.some((arg) => String(arg).includes('Cannot update a component')),
      )
      expect(setStateWarnings).toHaveLength(0)
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })
})
