import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const MAKER_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou'
const SIG = '5'.repeat(88)

type Transport = 'seeker' | 'mwa' | null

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
    account: { address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou', label: 'Seeker' },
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
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerSelectionHaptic: vi.fn(),
}))

// The real service calls the injected signer after building the transaction; mirror that.
vi.mock('@/src/services/solanaTx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/solanaTx')>()
  return { ...actual, executeMainnetSafeSwap: mocks.executeMainnetSafeSwap }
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
  return render(<SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>)
}

function freshGuard(): TradeGuardResponse {
  return {
    available: true,
    allowed: true,
    severity: 'SAFE',
    deviationBps: 15,
    thresholdBps: 300,
    priceImpactPct: 0.2,
    coingeckoPriceUsd: 1.5,
    jupiterImpliedPriceUsd: 1.502,
    quote: { outAmount: '148000000', otherAmountThreshold: '141250000' },
    reasons: [],
    checkedAt: '2026-12-10T06:00:00.000Z',
  }
}

function renderSheet() {
  return wrapSafe(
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
}

describe('sell receipt (card first, receipt after)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletState.connected = true
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.getWalletShield.mockResolvedValue({
      address: MAKER_WALLET,
      solBalance: 4,
      balances: { available: true, items: [] },
    })
    mocks.checkTradeGuard.mockResolvedValue(freshGuard())
  })

  async function quote(screen: Awaited<ReturnType<typeof renderSheet>>) {
    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy())
  }

  it.each<[string, Transport]>([
    ['Seeker Connect', 'seeker'],
    ['MWA', 'mwa'],
    ['legacy fallback', null],
  ])('%s: "Done" + explorer link appear only after the card, once signed', async (_n, transport) => {
    mocks.walletState.activeTransport = transport
    mocks.executeMainnetSafeSwap.mockImplementation(
      async (params: { signAndSendTransactionBytes: (tx: Uint8Array) => Promise<string> }) => {
        const signature = await params.signAndSendTransactionBytes(new Uint8Array([1]))
        return { signature, explorerUrl: `https://solscan.io/tx/${signature}`, guard: freshGuard(), cluster: 'mainnet-beta' }
      },
    )
    const screen = await renderSheet()
    await quote(screen)
    expect(screen.queryByTestId('mainnet-swap-success')).toBeNull()
    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    const receipt = await waitFor(() => screen.getByTestId('mainnet-swap-success'))
    expect(within(receipt).getByText('Done')).toBeTruthy()
    expect(screen.getByTestId('mainnet-solscan-link')).toBeTruthy()
    expect(screen.queryByText("Didn't go through")).toBeNull()
  })

  it('failure shows "Didn\'t go through" and no receipt or explorer link', async () => {
    mocks.walletState.activeTransport = 'mwa'
    mocks.executeMainnetSafeSwap.mockRejectedValueOnce(new Error(''))
    const screen = await renderSheet()
    await quote(screen)
    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    await waitFor(() => expect(screen.getByText("Didn't go through")).toBeTruthy())
    expect(screen.queryByTestId('mainnet-swap-success')).toBeNull()
    expect(screen.queryByTestId('mainnet-solscan-link')).toBeNull()
  })

  it('non-empty signing failure still shows "Didn\'t go through" and no receipt or explorer link', async () => {
    mocks.walletState.activeTransport = 'seeker'
    mocks.executeMainnetSafeSwap.mockRejectedValueOnce(new Error('Blockhash expired'))
    const screen = await renderSheet()
    await quote(screen)
    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    await waitFor(() => expect(screen.getByText("Didn't go through")).toBeTruthy())
    expect(screen.getByText('Blockhash expired')).toBeTruthy()
    expect(screen.queryByTestId('mainnet-swap-success')).toBeNull()
    expect(screen.queryByTestId('mainnet-solscan-link')).toBeNull()
  })

  it('stale (>30s) quote auto-refreshes and proceeds straight to signing when freshOutAmount >= reviewedMinOutAtomic', async () => {
    vi.useFakeTimers()
    try {
      const { act } = await import('@testing-library/react-native')
      mocks.walletState.activeTransport = 'seeker'
      mocks.executeMainnetSafeSwap.mockImplementationOnce(
        async (params: { signAndSendTransactionBytes: (tx: Uint8Array) => Promise<string> }) => {
          const signature = await params.signAndSendTransactionBytes(new Uint8Array([1]))
          return {
            signature,
            explorerUrl: `https://solscan.io/tx/${signature}`,
            guard: freshGuard(),
            cluster: 'mainnet-beta',
          }
        },
      )

      const screen = await renderSheet()
      await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      await vi.waitFor(() => expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy())

      // Advance past 30s staleness window
      await act(async () => {
        vi.advanceTimersByTime(31_000)
      })
      expect(screen.getByTestId('old-data-chip')).toBeTruthy()

      // Fresh quote has outAmount (142000000) >= reviewed otherAmountThreshold (141250000),
      // even though fresh otherAmountThreshold (140580000) < reviewed (141250000).
      mocks.checkTradeGuard.mockResolvedValueOnce({
        ...freshGuard(),
        quote: { outAmount: '142000000', otherAmountThreshold: '140580000' },
      })

      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      await vi.waitFor(() => expect(screen.getByTestId('mainnet-swap-success')).toBeTruthy())

      expect(mocks.executeMainnetSafeSwap).toHaveBeenCalledTimes(1)
      expect(mocks.walletState.signAndSendTransactionBytes).toHaveBeenCalledTimes(1)
      expect(within(screen.getByTestId('mainnet-swap-success')).getByText('Done')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})
