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
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { ApiError } from '@/src/services/apiClient'
import {
  buildCancelSignCard,
  buildSignCard,
  CANT_CHECK,
  createCardGatedSigner,
  SignCardMissingError,
} from '@/src/services/signCard'
import { createAndSignTriggerOrder } from '@/src/services/triggerOrders'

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

describe('sign card model', () => {
  const ready = {
    kind: 'swap' as const,
    hasFreshQuote: true,
    giveUsd: 150,
    getUsd: 148,
    worstCaseUsd: 141.25,
  }

  it('has exactly the four items in order, from real figures', () => {
    const card = buildSignCard(ready)
    expect(card.ready).toBe(true)
    expect(card.items.map((i) => [i.label, i.value])).toEqual([
      ['You give', '$150.00'],
      ['You get about', '$148.00'],
      ['Fee', '$0.001'],
      ['Worst case', '$141.25'],
    ])
  })

  it.each([
    ['no fresh quote', { ...ready, hasFreshQuote: false }],
    ['missing worst case', { ...ready, worstCaseUsd: null }],
    ['missing give', { ...ready, giveUsd: null }],
    ['missing get', { ...ready, getUsd: null }],
  ])('is not ready and shows no number when %s', (_name, input) => {
    const card = buildSignCard(input)
    expect(card.ready).toBe(false)
    const text = card.items.map((i) => i.value).join(' ')
    if (!input.hasFreshQuote) {
      expect(text).not.toMatch(/\d/)
    }
    expect(card.items.find((i) => i.key === 'worst')?.value).toBe(
      input.worstCaseUsd === null || !input.hasFreshQuote ? CANT_CHECK : '$141.25',
    )
    expect(card.items.find((i) => i.key === 'fee')?.value).toBe(CANT_CHECK)
  })

  it('gated signer never reaches the wallet without a ready card', async () => {
    const wallet = vi.fn(async (_tx: Uint8Array) => SIG)
    let card: ReturnType<typeof buildSignCard> | null = null
    const signer = createCardGatedSigner(wallet, () => card)

    await expect(signer(new Uint8Array([1]))).rejects.toBeInstanceOf(SignCardMissingError)
    card = buildSignCard({ ...ready, hasFreshQuote: false })
    await expect(signer(new Uint8Array([1]))).rejects.toBeInstanceOf(SignCardMissingError)
    expect(wallet).not.toHaveBeenCalled()

    card = buildSignCard(ready)
    await expect(signer(new Uint8Array([1]))).resolves.toBe(SIG)
    expect(wallet).toHaveBeenCalledTimes(1)
  })

  it('cancel is the single explicit exemption and carries no figures', () => {
    const card = buildCancelSignCard()
    expect(card.kind).toBe('cancel')
    expect(card.items).toEqual([])
  })
})

describe('sell sheet signing gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletState.connected = true
    mocks.walletState.account = { address: MAKER_WALLET, label: 'Seeker' }
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.walletState.signAndSendTransactionBytes.mockResolvedValue(SIG)
    mocks.getWalletShield.mockResolvedValue({
      address: MAKER_WALLET,
      solBalance: 4,
      balances: { available: true, items: [] },
    })
    mocks.executeMainnetSafeSwap.mockImplementation(
      async (params: {
        signAndSendTransactionBytes: (tx: Uint8Array, o?: unknown) => Promise<string>
      }) => {
        const signature = await params.signAndSendTransactionBytes(new Uint8Array([1, 2, 3]))
        return {
          signature,
          explorerUrl: `https://solscan.io/tx/${signature}`,
          guard: freshGuard(),
          cluster: 'mainnet-beta',
        }
      },
    )
  })

  it.each<[string, Transport]>([
    ['Seeker Connect', 'seeker'],
    ['MWA', 'mwa'],
    ['legacy fallback', null],
  ])('%s: four-item card is shown before the wallet is asked, and signing runs once', async (_n, transport) => {
    mocks.walletState.activeTransport = transport
    mocks.checkTradeGuard.mockResolvedValueOnce(freshGuard())
    const screen = await renderSheet()

    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy())

    const card = screen.getByTestId('sell-confirmation-summary')
    expect(within(card).getByText('You give')).toBeTruthy()
    expect(within(card).getByText('$150.00')).toBeTruthy()
    expect(within(card).getByText('You get about')).toBeTruthy()
    expect(within(card).getByText('$148.00')).toBeTruthy()
    expect(within(card).getByText('Fee')).toBeTruthy()
    expect(within(card).getByText('$0.001')).toBeTruthy()
    expect(within(card).getByText('Worst case')).toBeTruthy()
    expect(within(card).getByText('$141.25')).toBeTruthy()
    expect(mocks.walletState.signAndSendTransactionBytes).not.toHaveBeenCalled()

    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    await waitFor(() => expect(screen.getByTestId('mainnet-swap-success')).toBeTruthy())
    expect(mocks.walletState.signAndSendTransactionBytes).toHaveBeenCalledTimes(1)
  })

  it('missing quote: "Can\'t check right now" + Retry, no number, and no wallet approval', async () => {
    mocks.checkTradeGuard.mockRejectedValue(new Error('upstream down'))
    const screen = await renderSheet()

    await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => expect(screen.getByTestId('quote-unavailable')).toBeTruthy())

    const notice = screen.getByTestId('quote-unavailable')
    expect(notice.props.children).toBe(CANT_CHECK)
    expect(within(screen.getByTestId('run-trade-guard-button')).getByText('Retry')).toBeTruthy()
    expect(screen.queryByTestId('sell-confirmation-summary')).toBeNull()
    expect(screen.queryByTestId('sell-estimated-usd')).toBeNull()

    expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(true)
    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => expect(mocks.checkTradeGuard).toHaveBeenCalledTimes(2))
    expect(mocks.executeMainnetSafeSwap).not.toHaveBeenCalled()
    expect(mocks.walletState.signAndSendTransactionBytes).not.toHaveBeenCalled()
  })

  it('old quote: bare "Old data" chip, figures hidden, Sell stays openable, refresh shows card before signing', async () => {
    vi.useFakeTimers()
    try {
      mocks.checkTradeGuard.mockResolvedValueOnce(freshGuard())
      const screen = await renderSheet()
      await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      await vi.waitFor(() => expect(screen.getByTestId('sell-confirmation-summary')).toBeTruthy())
      expect(screen.queryByTestId('old-data-chip')).toBeNull()

      const { act } = await import('@testing-library/react-native')
      await act(async () => {
        vi.advanceTimersByTime(31_000)
      })

      const chip = screen.getByTestId('old-data-chip')
      expect(within(chip).getByText('Old data')).toBeTruthy()
      expect(within(chip).queryByText(/\d|ago|updated/i)).toBeNull()
      const card = screen.getByTestId('sell-confirmation-summary')
      expect(within(card).queryByText(/\$\d/)).toBeNull()
      expect(within(card).getAllByText(CANT_CHECK)).toHaveLength(4)
      expect(screen.getByTestId('execute-mainnet-swap-button').props.accessibilityState?.disabled).toBe(false)

      mocks.checkTradeGuard.mockResolvedValueOnce({
        ...freshGuard(),
        quote: { outAmount: '139000000', otherAmountThreshold: '138000000' },
      })
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      await act(async () => {
        await Promise.resolve()
      })
      expect(mocks.walletState.signAndSendTransactionBytes).not.toHaveBeenCalled()
      expect(screen.queryByTestId('old-data-chip')).toBeNull()
      expect(within(screen.getByTestId('sell-confirmation-summary')).getByText('$138.00')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('Auto-Sell create: card appears first and signing happens only after the tap', async () => {
    mocks.checkTradeGuard.mockResolvedValue(freshGuard())
    const screen = await renderSheet()
    await fireEvent.press(screen.getByTestId('tab-auto-tp'))
    const card = await waitFor(() => screen.getByTestId('sell-confirmation-summary'))
    expect(within(card).getByText('You give')).toBeTruthy()
    expect(within(card).getByText('Worst case')).toBeTruthy()
    expect(mocks.walletState.signAndSendTransactionBytes).not.toHaveBeenCalled()
  })
})

// --- structural: no signing call is reachable outside the gate -------------------------------

const MOBILE_ROOT = join(__dirname, '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'test' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(full)
  }
  return out
}

const sources = ['app', 'src', 'components', 'features', 'utils']
  .flatMap((d) => walk(join(MOBILE_ROOT, d)))
  .map((file) => ({ file: relative(MOBILE_ROOT, file), text: readFileSync(file, 'utf8') }))

describe('no signing call is reachable without the card', () => {
  it('raw wallet transaction-signing primitives live only in walletAdapter (all three transports)', () => {
    const offenders = sources
      .filter(({ text }) =>
        /\.(signAndSendTransactions|signTransactions)\s*\(/.test(text),
      )
      .map(({ file }) => file)
      .sort()
    // walletAdapter = Seeker Connect + MWA + legacy fallback; seeker-wallet-provider is the unreachable starter template.
    expect(offenders).toEqual(['components/seeker-wallet-provider.tsx', 'src/services/walletAdapter.ts'])
  })

  it('starter-template signing feature is not imported by any route or screen', () => {
    const importers = sources
      .filter(({ file }) => !file.startsWith('features/'))
      .filter(({ text }) => /features\/account|account-feature-sign-transaction/.test(text))
    expect(importers.map(({ file }) => file)).toEqual([])
    const providerUsers = sources
      .filter(({ file }) => !file.startsWith('features/') && file !== 'components/seeker-wallet-provider.tsx')
      .filter(({ text }) => /useSeekerWallet\(/.test(text))
    expect(providerUsers.map(({ file }) => file)).toEqual([])
  })

  it('every consumer of signAndSendTransactionBytes passes the card-gated signer', () => {
    const consumers = sources.filter(({ file, text }) =>
      file !== 'src/services/walletAdapter.ts' &&
      /wallet\.signAndSendTransactionBytes|signAndSendTransactionBytes\s*[:=]\s*wallet/.test(text),
    )
    expect(consumers.map(({ file }) => file)).toEqual(['src/components/PreTradeGuardSheet.tsx'])
    const sheet = consumers[0].text
    const raw = sheet.match(/wallet\.signAndSendTransactionBytes/g) ?? []
    // exactly one raw reference: the argument handed to createCardGatedSigner
    expect(raw).toHaveLength(1)
    expect(sheet).toMatch(/createCardGatedSigner\(\s*wallet\.signAndSendTransactionBytes/)
  })

  it('sendInstructions callers are memo-only (no value moves) and enumerated', () => {
    const callers = sources
      .filter(({ file }) => file !== 'src/services/walletAdapter.ts' && file !== 'src/services/solanaTx.ts')
      .filter(({ text }) => /wallet\.sendInstructions|sendInstructions:/.test(text))
      .map(({ file }) => file)
      .sort()
    expect(callers).toEqual([
      'src/components/WalletSeekerSheet.tsx',
      'src/screens/DailyChallengeScreen.tsx',
      'src/screens/MirrorScreen.tsx',
    ])
    for (const { file, text } of sources.filter(({ file: f }) => callers.includes(f))) {
      expect(text, file).toMatch(/getAddMemoInstruction|memo/i)
      expect(text, file).not.toMatch(/executeMainnetSafeSwap|buildTradeSwap/)
    }
  })
})

function buildDummyCompiledTxBytes(feePayer: string = MAKER_WALLET): Uint8Array {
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
            { programAddress: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' as Address },
          ),
        ],
        msg,
      ),
    compileTransaction,
  )
  return new Uint8Array(getTransactionEncoder().encode(compiled))
}

describe('trigger order pre-sign amount verification', () => {
  const txBase64 = Buffer.from(buildDummyCompiledTxBytes(MAKER_WALLET)).toString('base64')

  function makeCreateFetch(overrides: {
    makingAmountAtomic?: string
    takingAmountAtomic?: string
    targetPriceUsd?: number | null
  }): typeof fetch {
    return vi.fn(async () =>
      new Response(
        JSON.stringify({
          order: 'OrderPubkey1111111111111111111111111111111111',
          transactionBase64: txBase64,
          requestId: 'req-trigger-1',
          makingAmountAtomic: overrides.makingAmountAtomic ?? '1000000',
          takingAmountAtomic: overrides.takingAmountAtomic ?? '2000000',
          targetPriceUsd: overrides.targetPriceUsd === undefined ? 2.0 : overrides.targetPriceUsd,
          expiresAtIso: '2026-12-20T00:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }

  function makeConfirmedRpc() {
    return {
      simulateTransaction: vi.fn(() => ({ send: async () => ({ value: { err: null } }) })),
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 500n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 450n })),
    }
  }

  it('aborts before simulation and signing when server-returned makingAmountAtomic differs', async () => {
    const signAndSend = vi.fn(async () => SIG)
    const rpc = makeConfirmedRpc()

    let caught: unknown = null
    try {
      await createAndSignTriggerOrder({
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000',
        targetPriceUsd: 2.0,
        signAndSendTransactionBytes: signAndSend,
        fetchFn: makeCreateFetch({ makingAmountAtomic: '1500000', takingAmountAtomic: '2000000' }),
        rpc: rpc as never,
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).code).toBe('JUPITER_TRIGGER_AMOUNT_MISMATCH')
    expect((caught as ApiError).message).toMatch(/Order amounts changed/i)
    expect(rpc.simulateTransaction).not.toHaveBeenCalled()
    expect(signAndSend).not.toHaveBeenCalled()
  })

  it('aborts before simulation and signing when server-returned takingAmountAtomic is below approved worst-case amount', async () => {
    const signAndSend = vi.fn(async () => SIG)
    const rpc = makeConfirmedRpc()

    // 1) targetPriceUsd flow: 1 JUP @ $2.00 expects 2000000 USDC atomic; server returns 1800000
    let caughtTargetFlow: unknown = null
    try {
      await createAndSignTriggerOrder({
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000',
        targetPriceUsd: 2.0,
        signAndSendTransactionBytes: signAndSend,
        fetchFn: makeCreateFetch({ makingAmountAtomic: '1000000', takingAmountAtomic: '1800000' }),
        rpc: rpc as never,
      })
    } catch (err) {
      caughtTargetFlow = err
    }
    expect(caughtTargetFlow).toBeInstanceOf(ApiError)
    expect((caughtTargetFlow as ApiError).code).toBe('JUPITER_TRIGGER_AMOUNT_MISMATCH')
    expect((caughtTargetFlow as ApiError).message).toMatch(/Order amounts changed/i)

    // 2) explicit takingAmountAtomic flow: expects 2000000; server returns 1990000
    let caughtExplicitFlow: unknown = null
    try {
      await createAndSignTriggerOrder({
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000',
        takingAmountAtomic: '2000000',
        signAndSendTransactionBytes: signAndSend,
        fetchFn: makeCreateFetch({ makingAmountAtomic: '1000000', takingAmountAtomic: '1990000' }),
        rpc: rpc as never,
      })
    } catch (err) {
      caughtExplicitFlow = err
    }
    expect(caughtExplicitFlow).toBeInstanceOf(ApiError)
    expect((caughtExplicitFlow as ApiError).code).toBe('JUPITER_TRIGGER_AMOUNT_MISMATCH')
    expect(rpc.simulateTransaction).not.toHaveBeenCalled()
    expect(signAndSend).not.toHaveBeenCalled()
  })

  it('proceeds to signAndSendTransactionBytes when makingAmountAtomic matches and takingAmountAtomic matches or beats approved amount', async () => {
    const signAndSend = vi.fn(async () => SIG)
    const rpc = makeConfirmedRpc()

    const exactRes = await createAndSignTriggerOrder({
      maker: MAKER_WALLET,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      makingAmountAtomic: '1000000',
      targetPriceUsd: 2.0,
      signAndSendTransactionBytes: signAndSend,
      fetchFn: makeCreateFetch({ makingAmountAtomic: '1000000', takingAmountAtomic: '2000000' }),
      rpc: rpc as never,
      pollIntervalMs: 1,
      maxPolls: 2,
    })
    expect(exactRes.confirmationStatus).toBe('confirmed')
    expect(exactRes.signature).toBe(SIG)

    const betterRes = await createAndSignTriggerOrder({
      maker: MAKER_WALLET,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      makingAmountAtomic: '1000000',
      targetPriceUsd: 2.0,
      signAndSendTransactionBytes: signAndSend,
      fetchFn: makeCreateFetch({ makingAmountAtomic: '1000000', takingAmountAtomic: '2050000' }),
      rpc: rpc as never,
      pollIntervalMs: 1,
      maxPolls: 2,
    })
    expect(betterRes.confirmationStatus).toBe('confirmed')
    expect(signAndSend).toHaveBeenCalledTimes(2)
  })
})
