import { AppConfig } from '@/constants/app-config'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { MEMO_PROGRAM_ADDRESS, getAddMemoInstruction } from '@solana-program/memo'
import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getAddressDecoder,
  getBase58Encoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'
import * as Haptics from 'expo-haptics'
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
import * as Sharing from 'expo-sharing'
import jpeg from 'jpeg-js'
import jsQR from 'jsqr'
import { PNG } from 'pngjs/browser'
import React, { type PropsWithChildren } from 'react'
import { Share } from 'react-native'
import { captureRef } from 'react-native-view-shot'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient, getDefaultProxyUrl, isApiError } from './apiClient'
import {
  getCachedTokenAudit,
  getGlassShelf,
  getLastAuditedMint,
  GLASS_SHELF_STORAGE_KEY,
  LAST_AUDITED_MINT_KEY,
  MAX_GLASS_SHELF_ITEMS,
  removeGlassShelfItem,
  saveCachedTokenAudit,
  TOKEN_AUDIT_KEY_PREFIX,
  upsertGlassShelfItem,
} from './auditCache'
import { triggerRiskHaptic } from './haptics'
import {
  extractDeepLinkRouteFromData,
  extractDeepLinkRouteFromNotificationResponse,
  getAndRegisterExpoPushToken,
} from './notifications'
import { decodeQrFromImageBytes, decodeQrFromImageUri, QR_MAX_DIMENSION_PX } from './qrDecoder'
import {
  buildRiskShareSummaryText,
  renderFallbackRiskReceiptPng,
  shareRiskCardPng,
} from './riskCardShare'
import { extractMintFromShareIntent } from './shareIntent'
import {
  buildPredictionLockMemoText,
  buildRiskAttestationMemoText,
  confirmSignature,
  decodeSimulationError,
  executeMainnetSafeSwap,
  QuoteWorsenedError,
  sendDevnetRiskAttestationMemo,
  verifyAndSimulateTransactionBytes,
} from './solanaTx'
import {
  cancelAndSignTriggerOrder,
  createAndSignTriggerOrder,
} from './triggerOrders'
import {
  isSignTransactionsUnsupportedError,
  isWalletCancelledError,
  normalizeSignInResult,
  TapCheckWalletProvider,
  useCluster,
  useTapCheckWallet,
} from './walletAdapter'

const seekerMocks = vi.hoisted(() => ({
  configure: vi.fn(async () => undefined),
  walletAvailability: vi.fn<() => Promise<'certified' | 'other' | 'none'>>(async () => 'certified'),
  restore: vi.fn(async () => null),
  connect: vi.fn(async () => ({
    accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
    authToken: 'auth-token',
    chain: 'solana:devnet',
    capabilities: {
      supportedTransactionVersions: ['legacy', 0],
      features: [],
      supportsSignAndSendTransactions: true,
    },
  })),
  disconnect: vi.fn(async () => undefined),
  signIn: vi.fn(),
  signMessages: vi.fn(),
  signTransactions: vi.fn(),
  signAndSendTransactions: vi.fn(),
}))

const mwaMocks = vi.hoisted(() => ({
  account: undefined as { address: Address; addressBase64: string; label?: string } | undefined,
  connect: vi.fn(),
  disconnect: vi.fn(async () => undefined),
  signIn: vi.fn(),
  signMessages: vi.fn(),
  signTransactions: vi.fn(),
  signAndSendTransactions: vi.fn(),
  sendTransactions: vi.fn(),
  transact: vi.fn(),
}))

vi.mock('@solana-mobile/seeker-connect-react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@solana-mobile/seeker-connect-react-native')>()
  return {
    ...actual,
    SeekerConnect: seekerMocks,
  }
})

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-kit', () => ({
  transact: mwaMocks.transact,
}))

vi.mock('@wallet-ui/react-native-kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wallet-ui/react-native-kit')>()
  return {
    ...actual,
    MobileWalletProvider: ({ children }: PropsWithChildren) =>
      React.createElement(React.Fragment, null, children),
    useMobileWallet: () => ({
      account: mwaMocks.account,
      accounts: mwaMocks.account ? [mwaMocks.account] : null,
      connect: mwaMocks.connect,
      disconnect: mwaMocks.disconnect,
      signIn: mwaMocks.signIn,
      signMessages: mwaMocks.signMessages,
      signTransactions: mwaMocks.signTransactions,
      signAndSendTransactions: mwaMocks.signAndSendTransactions,
      sendTransactions: mwaMocks.sendTransactions,
    }),
  }
})

vi.mock('expo-share-intent', () => ({
  useShareIntent: vi.fn(() => ({
    isReady: true,
    hasShareIntent: false,
    shareIntent: { text: null, webUrl: null, files: null, meta: null },
    resetShareIntent: vi.fn(),
    error: null,
  })),
}))

vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Heavy: 'heavy', Medium: 'medium', Light: 'light' },
  notificationAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
}))

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  scheduleNotificationAsync: vi.fn(async () => 'notif-id-1'),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: 'ExponentPushToken[mock-token]' })),
}))

vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
  manipulateAsync: vi.fn(),
}))

vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: vi.fn(async () => ({ canceled: true, assets: null })),
}))

vi.mock('jsqr', () => ({
  default: vi.fn(),
}))

const fsWriteMock = vi.hoisted(() => vi.fn(async () => undefined))
const fsCreateMock = vi.hoisted(() => vi.fn())

vi.mock('expo-file-system', () => {
  class MockFile {
    uri: string
    constructor(...uris: string[]) {
      this.uri = `file:///mock-cache/${uris[uris.length - 1] ?? 'receipt.png'}`
    }
    create = fsCreateMock
    write = fsWriteMock
  }
  return {
    File: MockFile,
    Paths: { cache: 'file:///mock-cache' },
  }
})

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}))

vi.mock('react-native-view-shot', () => ({
  captureRef: vi.fn(),
}))

describe('apiClient', () => {
  it('uses the deployed default proxy URL when EXPO_PUBLIC_PROXY_URL is unset', () => {
    const prev = process.env.EXPO_PUBLIC_PROXY_URL
    delete process.env.EXPO_PUBLIC_PROXY_URL
    expect(getDefaultProxyUrl()).toBe('https://tapcheck-proxy.tapcheck-proxy.workers.dev')
    if (prev !== undefined) {
      process.env.EXPO_PUBLIC_PROXY_URL = prev
    }
  })

  it('classifies offline network failures cleanly', async () => {
    const client = createApiClient({
      baseUrl: 'https://example.workers.dev',
      fetchFn: vi.fn(async () => {
        throw new TypeError('Network request failed')
      }),
    })

    await expect(client.getHealth()).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'OFFLINE',
      code: 'NETWORK_OFFLINE',
    })
  })

  it('classifies 429 rate-limit, 404 unknown mint, 409 warn-confirm, 422 guard-blocked, and 503 rpc-unavailable', async () => {
    const scenarios: {
      status: number
      body: Record<string, unknown>
      call: (c: ReturnType<typeof createApiClient>) => Promise<unknown>
      expectedKind: ApiError['kind']
      extraCheck?: (err: ApiError) => void
    }[] = [
      {
        status: 429,
        body: { error: 'RATE_LIMITED', message: 'Slow down', retryAfterSeconds: 12 },
        call: (c) => c.getTokenAudit(SAMPLE_MINTS.SOL),
        expectedKind: 'RATE_LIMITED',
        extraCheck: (err) => expect(err.retryAfterSeconds).toBe(12),
      },
      {
        status: 404,
        body: { error: 'TOKEN_NOT_FOUND', message: 'Mint not found', mint: SAMPLE_MINTS.JUP },
        call: (c) => c.getTokenAudit(SAMPLE_MINTS.JUP),
        expectedKind: 'UNKNOWN_MINT',
      },
      {
        status: 409,
        body: {
          error: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED',
          message: 'Moderate spread',
          guard: { available: true, allowed: true, severity: 'WARN', deviationBps: 150 },
        },
        call: (c) =>
          c.buildTradeSwap({
            userPublicKey: SAMPLE_MINTS.SOL,
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.JUP,
            amountAtomic: '1000000',
          }),
        expectedKind: 'WARN_CONFIRM_REQUIRED',
        extraCheck: (err) => expect(err.guard?.severity).toBe('WARN'),
      },
      {
        status: 422,
        body: {
          error: 'TRADE_GUARD_BLOCKED',
          message: 'Blocked',
          guard: { available: true, allowed: false, severity: 'BLOCK', deviationBps: 450 },
        },
        call: (c) =>
          c.buildTradeSwap({
            userPublicKey: SAMPLE_MINTS.SOL,
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.JUP,
            amountAtomic: '1000000',
          }),
        expectedKind: 'GUARD_BLOCKED',
        extraCheck: (err) => expect(err.guard?.deviationBps).toBe(450),
      },
      {
        status: 503,
        body: { error: 'RPC_UNAVAILABLE', message: 'Mainnet RPC down' },
        call: (c) =>
          c.verifySeekerWallet({
            address: SAMPLE_MINTS.SOL,
            nonce: '0123456789abcdef0123456789abcdef',
            signature: new Array(64).fill(1),
            signedMessage: [1, 2, 3],
          }),
        expectedKind: 'RPC_UNAVAILABLE',
      },
    ]

    for (const s of scenarios) {
      const client = createApiClient({
        baseUrl: 'https://example.workers.dev',
        fetchFn: vi.fn(
          async () =>
            new Response(JSON.stringify(s.body), {
              status: s.status,
              headers: { 'Content-Type': 'application/json' },
            }),
        ),
      })

      let caught: unknown
      try {
        await s.call(client)
      } catch (err) {
        caught = err
      }
      expect(isApiError(caught)).toBe(true)
      const apiErr = caught as ApiError
      expect(apiErr.kind).toBe(s.expectedKind)
      expect(apiErr.status).toBe(s.status)
      s.extraCheck?.(apiErr)
    }
  })

  it('threads AbortSignal through checkTradeGuard, distinguishes caller cancel from timeout, and cleans up listeners', async () => {
    const preAborted = new AbortController()
    preAborted.abort()
    const fetchSpy = vi.fn()
    const client = createApiClient({
      baseUrl: 'https://example.workers.dev',
      fetchFn: fetchSpy as never,
    })

    await expect(
      client.checkTradeGuard(
        {
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '1000000',
        },
        { signal: preAborted.signal },
      ),
    ).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'OFFLINE',
      code: 'REQUEST_CANCELLED',
    })
    expect(fetchSpy).not.toHaveBeenCalled()

    const inFlightController = new AbortController()
    const removeListenerSpy = vi.spyOn(inFlightController.signal, 'removeEventListener')
    const clientAbortable = createApiClient({
      baseUrl: 'https://example.workers.dev',
      timeoutMs: 10_000,
      fetchFn: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const abortErr = new Error('The operation was aborted')
              abortErr.name = 'AbortError'
              reject(abortErr)
            },
            { once: true },
          )
        })) as never,
    })

    const promise = clientAbortable.checkTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '1000000',
      },
      { signal: inFlightController.signal },
    )
    inFlightController.abort()

    await expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'OFFLINE',
      code: 'REQUEST_CANCELLED',
    })
    expect(removeListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function))
  })
})

describe('shareIntent', () => {
  it('extracts Solana mint from shared DexScreener, Solana Pay, or raw text', () => {
    expect(
      extractMintFromShareIntent({
        webUrl: `https://dexscreener.com/solana/${SAMPLE_MINTS.JUP}`,
        text: null,
        meta: undefined,
      }),
    ).toBe(SAMPLE_MINTS.JUP)

    expect(
      extractMintFromShareIntent({
        webUrl: null,
        text: `Check this token solana:GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1?spl-token=${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`,
        meta: undefined,
      }),
    ).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE)

    expect(extractMintFromShareIntent({ webUrl: null, text: 'not a mint', meta: undefined })).toBeNull()
  })
})

describe('qrDecoder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('decodes JPEG and PNG byte payloads via jpeg-js / pngjs + jsQR', () => {
    const rgba = Buffer.alloc(16 * 16 * 4, 255)
    const encodedJpeg = jpeg.encode({ data: rgba, width: 16, height: 16 }, 90)

    const png = new PNG({ width: 16, height: 16, fill: true })
    const encodedPng = PNG.sync.write(png)

    vi.mocked(jsQR).mockReturnValueOnce({
      data: `https://pump.fun/coin/${SAMPLE_MINTS.JUP}`,
    } as never)
    expect(decodeQrFromImageBytes(encodedJpeg.data)).toBe(`https://pump.fun/coin/${SAMPLE_MINTS.JUP}`)

    vi.mocked(jsQR).mockReturnValueOnce({
      data: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
    } as never)
    expect(decodeQrFromImageBytes(encodedPng)).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE)
  })

  it('normalizes gallery image with expo-image-manipulator and extracts Solana mint', async () => {
    const rgba = Buffer.alloc(16 * 16 * 4, 255)
    const encodedJpeg = jpeg.encode({ data: rgba, width: 16, height: 16 }, 90)

    vi.mocked(manipulateAsync).mockResolvedValueOnce({
      uri: 'file:///resized.jpg',
      width: 16,
      height: 16,
      base64: Buffer.from(encodedJpeg.data).toString('base64'),
    })
    vi.mocked(jsQR).mockReturnValueOnce({
      data: `solana:GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1?spl-token=${SAMPLE_MINTS.JUP}`,
    } as never)

    const result = await decodeQrFromImageUri('file:///picked.png', { width: 2000, height: 1500 })

    expect(manipulateAsync).toHaveBeenCalledWith(
      'file:///picked.png',
      [{ resize: { width: QR_MAX_DIMENSION_PX } }],
      { compress: 0.9, format: SaveFormat.JPEG, base64: true },
    )
    expect(result.mint).toBe(SAMPLE_MINTS.JUP)
  })
})

describe('AppConfig RPC routing', () => {
  it('routes devnetCluster and mainnetCluster URLs through the TapCheck proxy RPC relay', () => {
    expect(AppConfig.devnetRpcUrl).toBe(`${AppConfig.proxyUrl}/api/rpc/devnet`)
    expect(AppConfig.mainnetRpcUrl).toBe(`${AppConfig.proxyUrl}/api/rpc/mainnet`)
    expect(AppConfig.devnetCluster.url).toBe(`${AppConfig.proxyUrl}/api/rpc/devnet`)
    expect(AppConfig.mainnetCluster.url).toBe(`${AppConfig.proxyUrl}/api/rpc/mainnet`)
    expect(AppConfig.getRpcUrl('devnet')).toBe(`${AppConfig.proxyUrl}/api/rpc/devnet`)
    expect(AppConfig.getRpcUrl('mainnet-beta')).toBe(`${AppConfig.proxyUrl}/api/rpc/mainnet`)
    expect(AppConfig.getClusterConfig('devnet')).toBe(AppConfig.devnetCluster)
    expect(AppConfig.getClusterConfig('mainnet-beta')).toBe(AppConfig.mainnetCluster)
  })
})

function buildDummyCompiledTxBytes(feePayer: string = SAMPLE_MINTS.SOL): Uint8Array {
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
            { memo: 'Hindsight|test' },
            { programAddress: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' as Address },
          ),
        ],
        msg,
      ),
    compileTransaction,
  )
  return new Uint8Array(getTransactionEncoder().encode(compiled))
}

describe('walletAdapter', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mwaMocks.account = undefined
    seekerMocks.restore.mockResolvedValue(null)
    fetchSpy = vi.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  it('normalizes both Seeker Connect and MWA signIn payloads', () => {
    const seekerOut = normalizeSignInResult({
      address: SAMPLE_MINTS.SOL,
      publicKey: new Uint8Array([1, 2, 3]),
      signedMessage: new Uint8Array([10, 20]),
      signature: new Uint8Array(64).fill(7),
    })
    expect(seekerOut).toEqual({
      address: SAMPLE_MINTS.SOL,
      signedMessage: [10, 20],
      signature: new Array(64).fill(7),
    })

    const mwaOut = normalizeSignInResult({
      account: {
        address: SAMPLE_MINTS.JUP as Address,
        addressBase64: 'AAAA' as never,
      },
      signedMessage: new Uint8Array([30, 40]),
      signature: new Uint8Array(64).fill(9),
    })
    expect(mwaOut).toEqual({
      address: SAMPLE_MINTS.JUP,
      signedMessage: [30, 40],
      signature: new Array(64).fill(9),
    })
  })

  it('detects cancelled errors silently across Seeker Connect and MWA and distinguishes unsupported signTransactions errors', () => {
    expect(isWalletCancelledError(new SeekerConnectError('cancelled', 'User dismissed'))).toBe(true)
    expect(isWalletCancelledError({ code: 'ERROR_ASSOCIATION_CANCELLED', message: 'Cancelled' })).toBe(true)
    expect(
      isWalletCancelledError(new Error('java.util.concurrent.CancellationException: Cancelled')),
    ).toBe(true)
    expect(isWalletCancelledError(new Error('Local association cancelled by user'))).toBe(true)

    expect(isWalletCancelledError(new SeekerConnectError('request-declined', 'Declined'))).toBe(false)
    expect(isWalletCancelledError(new Error('RPC timeout'))).toBe(false)

    // Unsupported-method errors return true
    expect(isSignTransactionsUnsupportedError(new Error('Method not supported (-32601)'))).toBe(true)
    expect(isSignTransactionsUnsupportedError({ code: 'METHOD_NOT_SUPPORTED', message: 'Unsupported' })).toBe(true)
    // User cancellation & Seeker declines NEVER return true
    expect(isSignTransactionsUnsupportedError(new SeekerConnectError('cancelled', 'Cancelled'))).toBe(false)
    expect(
      isSignTransactionsUnsupportedError(new SeekerConnectError('request-declined', 'Declined')),
    ).toBe(false)
    expect(
      isSignTransactionsUnsupportedError(
        new SeekerConnectError('authorization-declined', 'Auth declined'),
      ),
    ).toBe(false)
    expect(
      isSignTransactionsUnsupportedError(new Error('Local association cancelled by user')),
    ).toBe(false)
  })

  it('switches cluster reactively between devnet and mainnet-beta without dropping connected wallet state', async () => {
    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(
      () => ({
        cluster: useCluster(),
        wallet: useTapCheckWallet(),
      }),
      { wrapper },
    )

    await waitFor(() => {
      expect(seekerMocks.configure).toHaveBeenCalledWith({
        chain: 'solana:devnet',
        identity: { name: 'Hindsight', uri: 'https://hindsight.tapcheck-proxy.workers.dev' },
      })
    })
    expect(result.current.cluster.chainId).toBe('solana:devnet')

    await act(async () => {
      await result.current.wallet.connectWithSeeker()
    })

    expect(result.current.wallet.connected).toBe(true)
    expect(result.current.wallet.account?.address).toBe(SAMPLE_MINTS.SOL)

    // Simulate SeekerConnect.restore() returning null or devnet-only auth when switching to mainnet-beta
    seekerMocks.restore.mockResolvedValueOnce(null)

    await act(async () => {
      result.current.cluster.setCluster('mainnet-beta')
    })

    await waitFor(() => {
      expect(result.current.wallet.chainId).toBe('solana:mainnet')
      expect(seekerMocks.configure).toHaveBeenCalledWith({
        chain: 'solana:mainnet',
        identity: { name: 'Hindsight', uri: 'https://hindsight.tapcheck-proxy.workers.dev' },
      })
    })

    // Connected account must remain intact across cluster switch
    expect(result.current.wallet.connected).toBe(true)
    expect(result.current.wallet.account?.address).toBe(SAMPLE_MINTS.SOL)
    expect(result.current.wallet.activeTransport).toBe('seeker')

    // Explicit disconnect still clears connected state cleanly
    await act(async () => {
      await result.current.wallet.disconnect()
    })
    expect(result.current.wallet.connected).toBe(false)
    expect(result.current.wallet.account).toBeUndefined()
  })

  it('prefers Seeker signTransactions + proxy sendTransaction on sendInstructions and signAndSendTransactionBytes, falling back only on unsupported errors', async () => {
    const expectedSig = '5'.repeat(88)
    const fallbackSig = '4'.repeat(88)
    const fallbackSigBytes = new Uint8Array(getBase58Encoder().encode(fallbackSig))

    fetchSpy.mockImplementation(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
      if (body.method === 'getLatestBlockhash') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              context: { slot: 12345 },
              value: {
                blockhash: '11111111111111111111111111111111',
                lastValidBlockHeight: 900,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: expectedSig }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    seekerMocks.restore.mockResolvedValue({
      accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
      authToken: 'auth-token',
      chain: 'solana:devnet',
      capabilities: {
        supportedTransactionVersions: ['legacy', 0],
        features: [],
        supportsSignAndSendTransactions: true,
      },
    } as never)
    seekerMocks.signTransactions.mockImplementation(async (txs: Uint8Array[]) => txs)

    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(() => useTapCheckWallet(), { wrapper })
    await waitFor(() => expect(result.current.connected).toBe(true))

    // 1. Primary path: sendInstructions -> proxy getLatestBlockhash -> Seeker signTransactions -> proxy sendTransaction
    let sig = ''
    await act(async () => {
      sig = await result.current.sendInstructions(
        [getAddMemoInstruction({ memo: 'TapCheck|seeker' })],
        { targetCluster: 'devnet' },
      )
    })
    expect(sig).toBe(expectedSig)
    expect(seekerMocks.signTransactions).toHaveBeenCalledOnce()
    expect(seekerMocks.signAndSendTransactions).not.toHaveBeenCalled()
    expect(fetchSpy).toHaveBeenCalledWith(
      AppConfig.devnetRpcUrl,
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"method":"sendTransaction"'),
      }),
    )

    // 2. Fallback path: unsupported error falls back to SeekerConnect.signAndSendTransactions
    const txBytes = buildDummyCompiledTxBytes()
    seekerMocks.signTransactions.mockRejectedValueOnce(
      new Error('Method signTransactions is not supported (-32601)'),
    )
    seekerMocks.signAndSendTransactions.mockResolvedValueOnce([fallbackSigBytes])

    let fallbackResult = ''
    await act(async () => {
      fallbackResult = await result.current.signAndSendTransactionBytes(txBytes, {
        targetCluster: 'devnet',
      })
    })
    expect(fallbackResult).toBe(fallbackSig)
    expect(seekerMocks.signAndSendTransactions).toHaveBeenCalledOnce()

    // 3. Cancellation and Seeker request-declined / authorization-declined NEVER fall back to signAndSendTransactions
    seekerMocks.signAndSendTransactions.mockClear()
    for (const declineErr of [
      new SeekerConnectError('cancelled', 'Cancelled by user'),
      new SeekerConnectError('request-declined', 'User declined transaction'),
      new SeekerConnectError('authorization-declined', 'User declined authorization'),
    ]) {
      seekerMocks.signTransactions.mockRejectedValueOnce(declineErr)
      await expect(
        result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
      ).rejects.toThrow()
      expect(seekerMocks.signAndSendTransactions).not.toHaveBeenCalled()
    }
  })

  it('prefers MWA signTransactions + proxy sendTransaction for same-cluster and cross-cluster without short-circuiting sendInstructions', async () => {
    const devnetSig = '6'.repeat(88)
    const mainnetSig = '7'.repeat(88)
    const fallbackSig = '8'.repeat(88)
    const fallbackSigBytes = new Uint8Array(getBase58Encoder().encode(fallbackSig))
    const callOrder: string[] = []

    fetchSpy.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
      callOrder.push(`fetch:${String(url)}:${body.method ?? 'unknown'}`)
      if (body.method === 'getLatestBlockhash') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              context: { slot: 54321 },
              value: {
                blockhash: '11111111111111111111111111111111',
                lastValidBlockHeight: 999,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      const sig = String(url).includes('/mainnet') ? mainnetSig : devnetSig
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: sig }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    mwaMocks.connect.mockImplementation(async () => {
      const acc = {
        address: SAMPLE_MINTS.SOL as Address,
        addressBase64: 'AAAA',
        label: 'MWA Wallet',
      }
      mwaMocks.account = acc
      return acc
    })
    mwaMocks.signTransactions.mockImplementation(async (tx: unknown) => tx)

    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(() => useTapCheckWallet(), { wrapper })
    await act(async () => {
      await result.current.connectWithMwa()
    })
    expect(result.current.activeTransport).toBe('mwa')

    // 1. Same-cluster sendInstructions MUST NOT short-circuit to mwa.sendTransactions
    let sameClusterSig = ''
    await act(async () => {
      sameClusterSig = await result.current.sendInstructions(
        [getAddMemoInstruction({ memo: 'TapCheck|mwa' })],
        { targetCluster: 'devnet' },
      )
    })
    expect(sameClusterSig).toBe(devnetSig)
    expect(mwaMocks.sendTransactions).not.toHaveBeenCalled()
    expect(mwaMocks.signTransactions).toHaveBeenCalledOnce()
    expect(mwaMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // 2. Same-cluster MWA cancellation MUST NOT fall back to mwa.signAndSendTransactions
    const txBytes = buildDummyCompiledTxBytes()
    mwaMocks.signTransactions.mockRejectedValueOnce(
      new Error('java.util.concurrent.CancellationException: Cancelled'),
    )
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow(/CancellationException/)
    expect(mwaMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // 3. Same-cluster MWA unsupported error falls back to mwa.signAndSendTransactions
    mwaMocks.signTransactions.mockRejectedValueOnce(new Error('Method unsupported (-32601)'))
    mwaMocks.signAndSendTransactions.mockResolvedValueOnce(fallbackSigBytes)
    let mwaFallback = ''
    await act(async () => {
      mwaFallback = await result.current.signAndSendTransactionBytes(txBytes, {
        targetCluster: 'devnet',
        minContextSlot: 55n,
      })
    })
    expect(mwaFallback).toBe(fallbackSig)
    expect(mwaMocks.signAndSendTransactions).toHaveBeenCalledOnce()

    // 4. Cross-cluster (devnet -> mainnet-beta): mwaTransact closes BEFORE proxy broadcast
    callOrder.length = 0
    const walletAuthorize = vi.fn(async () => ({ accounts: [], auth_token: 't' }))
    const walletSignTxs = vi.fn(async ({ transactions }: { transactions: unknown[] }) => {
      callOrder.push('mwa:wallet.signTransactions')
      return transactions
    })
    const walletSignAndSendTxs = vi.fn()
    mwaMocks.transact.mockImplementationOnce(async (cb: (w: unknown) => Promise<unknown>) => {
      const out = await cb({
        authorize: walletAuthorize,
        signTransactions: walletSignTxs,
        signAndSendTransactions: walletSignAndSendTxs,
      })
      callOrder.push('mwa:transact:closed')
      return out
    })

    let crossSig = ''
    await act(async () => {
      crossSig = await result.current.signAndSendTransactionBytes(txBytes, {
        targetCluster: 'mainnet-beta',
      })
    })
    expect(crossSig).toBe(mainnetSig)
    expect(walletAuthorize).toHaveBeenCalledWith({
      chain: 'solana:mainnet',
      identity: AppConfig.identity,
    })
    expect(walletSignTxs).toHaveBeenCalledOnce()
    expect(walletSignAndSendTxs).not.toHaveBeenCalled()
    expect(callOrder).toEqual([
      'mwa:wallet.signTransactions',
      'mwa:transact:closed',
      `fetch:${AppConfig.mainnetRpcUrl}:sendTransaction`,
    ])

    // 5. Cross-cluster unsupported falls back inside mwaTransact; cancellation does NOT
    mwaMocks.transact.mockImplementationOnce(async (cb: (w: unknown) => Promise<unknown>) =>
      cb({
        authorize: walletAuthorize,
        signTransactions: vi.fn().mockRejectedValueOnce(new Error('Method not supported')),
        signAndSendTransactions: walletSignAndSendTxs.mockResolvedValueOnce([fallbackSigBytes]),
      }),
    )
    let crossFallback = ''
    await act(async () => {
      crossFallback = await result.current.signAndSendTransactionBytes(txBytes, {
        targetCluster: 'mainnet-beta',
      })
    })
    expect(crossFallback).toBe(fallbackSig)
    expect(walletSignAndSendTxs).toHaveBeenCalledOnce()

    walletSignAndSendTxs.mockClear()
    mwaMocks.transact.mockImplementationOnce(async (cb: (w: unknown) => Promise<unknown>) =>
      cb({
        authorize: walletAuthorize,
        signTransactions: vi
          .fn()
          .mockRejectedValueOnce(new Error('Local association cancelled by user')),
        signAndSendTransactions: walletSignAndSendTxs,
      }),
    )
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'mainnet-beta' }),
    ).rejects.toThrow(/cancelled by user/)
    expect(walletSignAndSendTxs).not.toHaveBeenCalled()
  })

  it('throws "Wallet did not return a signed transaction" when signTransactions resolves empty/undefined and never falls back when broadcast fails with -32601', async () => {
    const txBytes = buildDummyCompiledTxBytes()

    // A. Seeker: signTransactions resolves [] or undefined -> explicit Error, no fallback
    seekerMocks.restore.mockResolvedValue({
      accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
      authToken: 'auth-token',
      chain: 'solana:devnet',
      capabilities: {
        supportedTransactionVersions: ['legacy', 0],
        features: [],
        supportsSignAndSendTransactions: true,
      },
    } as never)

    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(() => useTapCheckWallet(), { wrapper })
    await waitFor(() => expect(result.current.connected).toBe(true))

    seekerMocks.signTransactions.mockResolvedValueOnce([])
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow('Wallet did not return a signed transaction')
    expect(seekerMocks.signAndSendTransactions).not.toHaveBeenCalled()

    seekerMocks.signTransactions.mockResolvedValueOnce(undefined as never)
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow('Wallet did not return a signed transaction')
    expect(seekerMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // B. Seeker: signTransactions succeeds, proxy sendTransaction fails with -32601 -> no fallback prompt
    seekerMocks.signTransactions.mockResolvedValueOnce([txBytes])
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32601, message: 'Method not supported' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow()
    expect(seekerMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // C. Switch to MWA transport
    mwaMocks.connect.mockImplementationOnce(async () => {
      const acc = {
        address: SAMPLE_MINTS.SOL as Address,
        addressBase64: 'AAAA',
        label: 'MWA Wallet',
      }
      mwaMocks.account = acc
      return acc
    })
    await act(async () => {
      await result.current.connectWithMwa()
    })
    expect(result.current.activeTransport).toBe('mwa')

    // D. MWA same-cluster: signTransactions resolves undefined -> explicit Error, no fallback
    mwaMocks.signTransactions.mockResolvedValueOnce(undefined as never)
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow('Wallet did not return a signed transaction')
    expect(mwaMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // E. MWA same-cluster: signTransactions succeeds, proxy sendTransaction fails with -32601 -> no fallback
    mwaMocks.signTransactions.mockImplementationOnce(async (tx: unknown) => tx)
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32601, message: 'Method not supported' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'devnet' }),
    ).rejects.toThrow()
    expect(mwaMocks.signAndSendTransactions).not.toHaveBeenCalled()

    // F. MWA cross-cluster: wallet.signTransactions resolves [] -> explicit Error, no fallback
    const walletSignAndSendTxs = vi.fn()
    mwaMocks.transact.mockImplementationOnce(async (cb: (w: unknown) => Promise<unknown>) =>
      cb({
        authorize: vi.fn(async () => ({ accounts: [], auth_token: 't' })),
        signTransactions: vi.fn(async () => []),
        signAndSendTransactions: walletSignAndSendTxs,
      }),
    )
    await expect(
      result.current.signAndSendTransactionBytes(txBytes, { targetCluster: 'mainnet-beta' }),
    ).rejects.toThrow('Wallet did not return a signed transaction')
    expect(walletSignAndSendTxs).not.toHaveBeenCalled()
  })

  it('routes signIn through ONE mwaTransact authorize session when walletAvailability is "other" (even with preferred="seeker" or activeTransport="seeker") and never calls SeekerConnect.signIn', async () => {
    seekerMocks.walletAvailability.mockResolvedValue('other')
    seekerMocks.restore.mockResolvedValue({
      accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
      authToken: 'auth-token',
      chain: 'solana:devnet',
      capabilities: {
        supportedTransactionVersions: ['legacy', 0],
        features: [],
        supportsSignAndSendTransactions: true,
      },
    } as never)

    const addrBase64 = Buffer.from(getBase58Encoder().encode(SAMPLE_MINTS.SOL)).toString('base64')
    const msgBytes = new Uint8Array([11, 22, 33, 44])
    const sigBytes = new Uint8Array(64).fill(5)

    const walletAuthorize = vi.fn(async () => ({
      accounts: [{ address: addrBase64, label: 'Fake Wallet' }],
      auth_token: 'mwa-token',
      sign_in_result: {
        address: addrBase64,
        signed_message: Buffer.from(msgBytes).toString('base64'),
        signature: Buffer.from(sigBytes).toString('base64'),
      },
    }))

    mwaMocks.transact.mockImplementationOnce(async (cb: (w: unknown) => Promise<unknown>) =>
      cb({ authorize: walletAuthorize }),
    )

    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(() => useTapCheckWallet(), { wrapper })
    await waitFor(() => {
      expect(result.current.walletAvailability).toBe('other')
      expect(result.current.activeTransport).toBe('seeker')
    })

    const siwsPayload = {
      domain: 'tapcheck.app',
      uri: 'https://tapcheck.app',
      statement: 'Sign in to TapCheck',
      version: '1',
      chainId: 'solana:mainnet' as const,
      nonce: '0123456789abcdef0123456789abcdef',
      issuedAt: '2026-12-06T09:00:00.000Z',
      expirationTime: '2026-12-06T09:05:00.000Z',
      address: SAMPLE_MINTS.SOL,
    }

    let signedOut: Awaited<ReturnType<typeof result.current.signIn>> | undefined
    await act(async () => {
      signedOut = await result.current.signIn(siwsPayload, 'seeker')
    })

    expect(seekerMocks.signIn).not.toHaveBeenCalled()
    expect(mwaMocks.transact).toHaveBeenCalledOnce()
    expect(walletAuthorize).toHaveBeenCalledOnce()
    expect(walletAuthorize).toHaveBeenCalledWith({
      chain: 'solana:mainnet',
      identity: AppConfig.identity,
      sign_in_payload: siwsPayload,
    })
    expect(signedOut).toEqual({
      address: SAMPLE_MINTS.SOL,
      signedMessage: Array.from(msgBytes),
      signature: Array.from(sigBytes),
    })
  })

  it('uses SeekerConnect.signIn when walletAvailability is "certified" and restores cluster config afterward', async () => {
    seekerMocks.walletAvailability.mockResolvedValue('certified')
    seekerMocks.signIn.mockResolvedValueOnce({
      address: SAMPLE_MINTS.SOL,
      publicKey: new Uint8Array(32),
      signedMessage: new Uint8Array([9, 8, 7]),
      signature: new Uint8Array(64).fill(3),
    })
    seekerMocks.restore.mockResolvedValueOnce(null).mockResolvedValueOnce({
      accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
      authToken: 'seeker-auth',
      chain: 'solana:mainnet',
      capabilities: {
        supportedTransactionVersions: ['legacy', 0],
        features: [],
        supportsSignAndSendTransactions: true,
      },
    } as never)

    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(TapCheckWalletProvider, { initialCluster: 'devnet' }, children)

    const { result } = await renderHook(() => useTapCheckWallet(), { wrapper })
    await waitFor(() => {
      expect(result.current.walletAvailability).toBe('certified')
    })

    const siwsPayload = {
      domain: 'tapcheck.app',
      uri: 'https://tapcheck.app',
      statement: 'Sign in to TapCheck',
      version: '1',
      chainId: 'solana:mainnet' as const,
      nonce: 'fedcba9876543210fedcba9876543210',
      issuedAt: '2026-12-06T09:00:00.000Z',
      expirationTime: '2026-12-06T09:05:00.000Z',
      address: SAMPLE_MINTS.SOL,
    }

    let signedOut: Awaited<ReturnType<typeof result.current.signIn>> | undefined
    await act(async () => {
      signedOut = await result.current.signIn(siwsPayload, 'seeker')
    })

    expect(seekerMocks.signIn).toHaveBeenCalledOnce()
    expect(seekerMocks.signIn).toHaveBeenCalledWith(siwsPayload)
    expect(mwaMocks.transact).not.toHaveBeenCalled()
    expect(seekerMocks.configure).toHaveBeenCalledWith({
      chain: 'solana:mainnet',
      identity: AppConfig.identity,
    })
    expect(seekerMocks.configure).toHaveBeenLastCalledWith({
      chain: 'solana:devnet',
      identity: AppConfig.identity,
    })
    expect(signedOut).toEqual({
      address: SAMPLE_MINTS.SOL,
      signedMessage: [9, 8, 7],
      signature: new Array(64).fill(3),
    })
  })
})

describe('solanaTx', () => {
  it('checks status.err before confirmationStatus in confirmSignature', async () => {
    const sig = '5'.repeat(88)
    const rpc = {
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({
          value: [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' }],
        }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 100n })),
    }

    await expect(
      confirmSignature({
        signature: sig,
        lastValidBlockHeight: 200n,
        rpc: rpc as never,
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(/failed on chain/)
  })

  it('latches blockHeightSupported = false after the first getBlockHeight 403/error while still polling getSignatureStatuses', async () => {
    const sig = '5'.repeat(88)
    let pollCount = 0
    const getSignatureStatuses = vi.fn(() => ({
      send: async () => {
        pollCount += 1
        return {
          value: [
            pollCount >= 4
              ? { err: null, confirmationStatus: 'confirmed' }
              : { err: null, confirmationStatus: 'processed' },
          ],
        }
      },
    }))
    const getBlockHeight = vi.fn(() => ({
      send: async () => {
        throw new Error('HTTP 403 Forbidden: RPC method "getBlockHeight" is not allowlisted')
      },
    }))

    const confirmed = await confirmSignature({
      signature: sig,
      lastValidBlockHeight: 200n,
      rpc: { getSignatureStatuses, getBlockHeight } as never,
      pollIntervalMs: 1,
      maxPolls: 10,
    })

    expect(confirmed).toBe(sig)
    expect(getSignatureStatuses).toHaveBeenCalledTimes(4)
    expect(getBlockHeight).toHaveBeenCalledTimes(1)
  })

  it('still detects expired blockhashes when mocked getBlockHeight succeeds above lastValidBlockHeight', async () => {
    const sig = '5'.repeat(88)
    const rpc = {
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({
          value: [{ err: null, confirmationStatus: 'processed' }],
        }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 205n })),
    }

    await expect(
      confirmSignature({
        signature: sig,
        lastValidBlockHeight: 200n,
        rpc: rpc as never,
        pollIntervalMs: 1,
        maxPolls: 5,
      }),
    ).rejects.toThrow(/blockhash expired/)
  })

  it('builds and confirms a Devnet Risk Attestation Memo', async () => {
    const sig = '4'.repeat(88)
    const rpc = {
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 500n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 450n })),
    }
    const sendInstructions = vi.fn(async () => sig)

    const res = await sendDevnetRiskAttestationMemo({
      mint: SAMPLE_MINTS.JUP,
      score: 86.4,
      timestampSec: 1700000000,
      sendInstructions,
      rpc: rpc as never,
      pollIntervalMs: 1,
    })

    expect(res.memo).toBe(`Hindsight|mint:${SAMPLE_MINTS.JUP}|score:86|ts:1700000000`)
    expect(buildRiskAttestationMemoText(SAMPLE_MINTS.JUP, 86.4, 1700000000)).toBe(res.memo)
    expect(
      buildPredictionLockMemoText(
        SAMPLE_MINTS.JUP,
        'TAKE_PROFIT',
        64.6,
        'abcdef0123456789fedcba9876543210',
        1700000000,
      ),
    ).toBe(
      `Hindsight|v5|mint:${SAMPLE_MINTS.JUP}|act:TAKE_PROFIT|drop24:65|sha:abcdef0123456789|ts:1700000000`,
    )
    expect(sendInstructions).toHaveBeenCalledOnce()
    const [ixs, opts] = sendInstructions.mock.calls[0] as unknown as [
      { programAddress: string; data: Uint8Array }[],
      { targetCluster: string },
    ]
    expect(ixs[0].programAddress).toBe(MEMO_PROGRAM_ADDRESS)
    expect(new TextDecoder().decode(ixs[0].data)).toBe(res.memo)
    expect(opts.targetCluster).toBe('devnet')
    expect(res.explorerUrl).toContain('?cluster=devnet')
  })

  it('executes Mainnet Safe Swap directly through buildTradeSwap -> verifyAndSimulate -> signAndSend -> confirmSignature (without redundant checkTradeGuard)', async () => {
    const sig = '3'.repeat(88)
    const txBytes = buildDummyCompiledTxBytes(SAMPLE_MINTS.SOL)
    const validTxB64 = Buffer.from(txBytes).toString('base64')
    const guardPayload = {
      available: true,
      allowed: true,
      severity: 'SAFE' as const,
      deviationBps: 18,
      thresholdBps: 300 as const,
      priceImpactPct: 0.12,
      coingeckoPriceUsd: 1.0,
      jupiterImpliedPriceUsd: 1.0018,
      quote: {},
      reasons: ['Within 18 bps'],
      checkedAt: new Date().toISOString(),
    }

    const mockApi = {
      checkTradeGuard: vi.fn(async () => guardPayload),
      buildTradeSwap: vi.fn(async () => ({
        swapTransactionBase64: validTxB64,
        lastValidBlockHeight: 900,
        guard: guardPayload,
      })),
    }

    const signAndSendTransactionBytes = vi.fn(async () => sig)
    const simulateTransaction = vi.fn(() => ({
      send: async () => ({ value: { err: null } }),
    }))
    const rpc = {
      simulateTransaction,
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 900n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 850n })),
    }

    const result = await executeMainnetSafeSwap({
      userPublicKey: SAMPLE_MINTS.SOL,
      inputMint: SAMPLE_MINTS.SOL,
      outputMint: SAMPLE_MINTS.JUP,
      amountAtomic: '1000000',
      inputSymbol: 'SOL',
      signAndSendTransactionBytes,
      api: mockApi as never,
      rpc: rpc as never,
      pollIntervalMs: 1,
    })

    expect(mockApi.checkTradeGuard).not.toHaveBeenCalled()
    expect(mockApi.buildTradeSwap).toHaveBeenCalledOnce()
    expect(simulateTransaction).toHaveBeenCalledWith(validTxB64, {
      encoding: 'base64',
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    expect(signAndSendTransactionBytes).toHaveBeenCalledWith(txBytes, {
      targetCluster: 'mainnet-beta',
    })
    expect(result.signature).toBe(sig)
    expect(result.cluster).toBe('mainnet-beta')
  })

  it('verifyAndSimulateTransactionBytes and executeMainnetSafeSwap fail closed on fee-payer mismatch, malformed tx, or simulation failure', async () => {
    const sig = '3'.repeat(88)
    const wrongPayerTxBytes = buildDummyCompiledTxBytes(SAMPLE_MINTS.JUP)
    const wrongPayerTxB64 = Buffer.from(wrongPayerTxBytes).toString('base64')
    const validTxBytes = buildDummyCompiledTxBytes(SAMPLE_MINTS.SOL)
    const validTxB64 = Buffer.from(validTxBytes).toString('base64')

    const guardPayload = {
      available: true,
      allowed: true,
      severity: 'SAFE' as const,
      deviationBps: 10,
      thresholdBps: 300 as const,
      priceImpactPct: 0.1,
      coingeckoPriceUsd: 1.0,
      jupiterImpliedPriceUsd: 1.001,
      quote: {},
      reasons: [],
      checkedAt: new Date().toISOString(),
    }

    // 1. Direct verifyAndSimulateTransactionBytes rejects malformed bytes
    await expect(
      verifyAndSimulateTransactionBytes({
        txBytes: new Uint8Array([1, 2, 3]),
        expectedFeePayer: SAMPLE_MINTS.SOL,
        rpc: { simulateTransaction: vi.fn() } as never,
      }),
    ).rejects.toThrow(/Transaction safety check failed/i)

    // 2. executeMainnetSafeSwap blocks signing on fee-payer mismatch
    const signAndSend = vi.fn(async () => sig)
    const simFn = vi.fn(() => ({ send: async () => ({ value: { err: null } }) }))
    await expect(
      executeMainnetSafeSwap({
        userPublicKey: SAMPLE_MINTS.SOL,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000',
        signAndSendTransactionBytes: signAndSend,
        api: {
          checkTradeGuard: vi.fn(async () => guardPayload),
          buildTradeSwap: vi.fn(async () => ({
            swapTransactionBase64: wrongPayerTxB64,
            lastValidBlockHeight: 900,
            guard: guardPayload,
          })),
        } as never,
        rpc: { simulateTransaction: simFn } as never,
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(/unexpected fee payer/i)
    expect(signAndSend).not.toHaveBeenCalled()
    expect(simFn).not.toHaveBeenCalled()

    // 3. executeMainnetSafeSwap blocks signing when simulateTransaction returns value.err
    await expect(
      executeMainnetSafeSwap({
        userPublicKey: SAMPLE_MINTS.SOL,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000',
        signAndSendTransactionBytes: signAndSend,
        api: {
          checkTradeGuard: vi.fn(async () => guardPayload),
          buildTradeSwap: vi.fn(async () => ({
            swapTransactionBase64: validTxB64,
            lastValidBlockHeight: 900,
            guard: guardPayload,
          })),
        } as never,
        rpc: {
          simulateTransaction: vi.fn(() => ({
            send: async () => ({ value: { err: { InstructionError: [0, 'Custom'] } } }),
          })),
        } as never,
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(/Transaction simulation failed/i)
    expect(signAndSend).not.toHaveBeenCalled()

    // 4. executeMainnetSafeSwap decodes transient RPC 503/429 failures instead of generic "protect your funds" copy
    await expect(
      executeMainnetSafeSwap({
        userPublicKey: SAMPLE_MINTS.SOL,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000',
        signAndSendTransactionBytes: signAndSend,
        api: {
          checkTradeGuard: vi.fn(async () => guardPayload),
          buildTradeSwap: vi.fn(async () => ({
            swapTransactionBase64: validTxB64,
            lastValidBlockHeight: 900,
            guard: guardPayload,
          })),
        } as never,
        rpc: {
          simulateTransaction: vi.fn(() => ({
            send: async () => {
              throw new Error('RPC 503 unavailable')
            },
          })),
        } as never,
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(/Solana network busy — tap Retry or open in Jupiter/i)
    expect(signAndSend).not.toHaveBeenCalled()
  })

  it('decodeSimulationError maps fee, token balance, Jupiter slippage (6001/0x1771), and RPC 429/timeout into plain English', () => {
    expect(
      decodeSimulationError(
        { InstructionError: [0, 'AccountNotFound'] },
        ['Transfer: insufficient lamports 1000, need 2039280'],
        'JUP',
      ),
    ).toBe('Need ~0.003 SOL in your wallet for network fees')

    expect(
      decodeSimulationError(
        { InstructionError: [1, { Custom: 1 }] },
        ['Program log: Error: insufficient funds'],
        'BONK',
      ),
    ).toBe('Wallet holds 0 (or not enough) BONK')

    expect(
      decodeSimulationError(
        { InstructionError: [2, { Custom: 6001 }] },
        ['Program log: AnchorError occurred. Error Code: SlippageToleranceExceeded. Error Number: 6001'],
        'JUP',
      ),
    ).toBe('Price moved fast — tap Retry with wider price buffer (2%)')

    expect(
      decodeSimulationError(
        'custom program error: 0x1771',
        null,
        'JUP',
      ),
    ).toBe('Price moved fast — tap Retry with wider price buffer (2%)')

    expect(
      decodeSimulationError(new Error('HTTP 429 Too Many Requests: rate limit exceeded'), null, 'JUP'),
    ).toBe('Solana network busy — tap Retry or open in Jupiter')
  })

  it('verifyAndSimulateTransactionBytes enforces top-level program allowlist on decoded v0 & legacy fixtures and blocks unknown/malformed/permission-changing instructions', async () => {
    const buildTxWithInstructions = (
      version: 'legacy' | 0,
      ixs: { programAddress: Address; data?: Uint8Array }[],
      feePayer: string = SAMPLE_MINTS.SOL,
    ): Uint8Array => {
      const compiled = pipe(
        createTransactionMessage({ version }),
        (msg) => setTransactionMessageFeePayer(feePayer as Address, msg),
        (msg) =>
          setTransactionMessageLifetimeUsingBlockhash(
            {
              blockhash: '11111111111111111111111111111111' as never,
              lastValidBlockHeight: 500n,
            },
            msg,
          ),
        (msg) => appendTransactionMessageInstructions(ixs as never, msg),
        compileTransaction,
      )
      return new Uint8Array(getTransactionEncoder().encode(compiled))
    }

    const simOk = vi.fn(() => ({ send: async () => ({ value: { err: null } }) }))

    // 1. v0 Jupiter v6 Swap + Lighthouse fixture passes (ComputeBudget + JUP6 + Lighthouse + ATA + SPL Token Transfer opcode 3)
    const v0JupSwapTx = buildTxWithInstructions(0, [
      {
        programAddress: 'ComputeBudget111111111111111111111111111111' as Address,
        data: new Uint8Array([2, 0, 1, 0, 0]),
      },
      {
        programAddress: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as Address,
        data: new Uint8Array([0]),
      },
      {
        programAddress: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' as Address,
        data: new Uint8Array([229, 23, 203, 151, 122, 227, 173, 42]),
      },
      {
        programAddress: 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95' as Address,
        data: new Uint8Array([1, 2, 3, 4]),
      },
      {
        programAddress: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as Address,
        data: new Uint8Array([3, 1, 0, 0, 0, 0, 0, 0, 0]), // Transfer (opcode 3)
      },
    ])
    await verifyAndSimulateTransactionBytes({
      txBytes: v0JupSwapTx,
      expectedFeePayer: SAMPLE_MINTS.SOL,
      rpc: { simulateTransaction: simOk } as never,
    })
    expect(simOk).toHaveBeenCalledTimes(1)

    // 2. Legacy Jupiter Trigger fixture passes (ComputeBudget + j1o2 + SystemProgram)
    const legacyTriggerTx = buildTxWithInstructions('legacy', [
      {
        programAddress: 'ComputeBudget111111111111111111111111111111' as Address,
        data: new Uint8Array([3, 1, 0, 0, 0]),
      },
      {
        programAddress: '11111111111111111111111111111111' as Address,
        data: new Uint8Array([2, 0, 0, 0]),
      },
      {
        programAddress: 'j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X' as Address,
        data: new Uint8Array([42, 1, 2, 3]),
      },
    ])
    await verifyAndSimulateTransactionBytes({
      txBytes: legacyTriggerTx,
      expectedFeePayer: SAMPLE_MINTS.SOL,
      rpc: { simulateTransaction: simOk } as never,
    })
    expect(simOk).toHaveBeenCalledTimes(2)

    // 3. Rejects out-of-bounds programAddressIndex before simulation
    simOk.mockClear()
    const singleIxV0 = buildTxWithInstructions(0, [
      {
        programAddress: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' as Address,
        data: new Uint8Array([1, 2, 3]),
      },
    ])
    const patchedOob = new Uint8Array(singleIxV0)
    // Offset in compiled v0 tx: 65 (sig) + 1 (0x80) + 3 (header) + 1 (acct len) + 64 (2 accts) + 32 (blockhash) + 1 (ix len) = 167
    patchedOob[167] = 9
    await expect(
      verifyAndSimulateTransactionBytes({
        txBytes: patchedOob,
        expectedFeePayer: SAMPLE_MINTS.SOL,
        rpc: { simulateTransaction: simOk } as never,
      }),
    ).rejects.toThrow(/invalid program reference/i)
    expect(simOk).not.toHaveBeenCalled()

    // 4. Rejects unknown top-level program ID before simulation and includes offending program ID
    const unknownProgramTx = buildTxWithInstructions(0, [
      {
        programAddress: SAMPLE_MINTS.BONK as Address,
        data: new Uint8Array([1, 2, 3]),
      },
    ])
    await expect(
      verifyAndSimulateTransactionBytes({
        txBytes: unknownProgramTx,
        expectedFeePayer: SAMPLE_MINTS.SOL,
        rpc: { simulateTransaction: simOk } as never,
      }),
    ).rejects.toThrow(new RegExp(`unexpected program \\(${SAMPLE_MINTS.BONK}\\)`, 'i'))
    expect(simOk).not.toHaveBeenCalled()

    // 5. Rejects top-level SPL Token / Token-2022 Approve (4), SetAuthority (6), ApproveChecked (13)
    for (const [tokenProgram, opcode] of [
      ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 4],
      ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 6],
      ['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 13],
    ] as const) {
      const dangerousTx = buildTxWithInstructions(0, [
        {
          programAddress: tokenProgram as Address,
          data: new Uint8Array([opcode, 1, 2, 3]),
        },
      ])
      await expect(
        verifyAndSimulateTransactionBytes({
          txBytes: dangerousTx,
          expectedFeePayer: SAMPLE_MINTS.SOL,
          rpc: { simulateTransaction: simOk } as never,
        }),
      ).rejects.toThrow(/unexpected token permission change/i)
      expect(simOk).not.toHaveBeenCalled()
    }
  })

  it('executeMainnetSafeSwap compares fresh quote outAmount >= pinnedMinOutAmountAtomic (fixing 0-bps tolerance bug)', async () => {
    const sig = '3'.repeat(88)
    const txBytes = buildDummyCompiledTxBytes(SAMPLE_MINTS.SOL)
    const validTxB64 = Buffer.from(txBytes).toString('base64')
    const makeGuard = (outAtomic: string, minOutAtomic: string = outAtomic) => ({
      available: true,
      allowed: true,
      severity: 'SAFE' as const,
      deviationBps: 12,
      thresholdBps: 300 as const,
      priceImpactPct: 0.2,
      coingeckoPriceUsd: 1.5,
      jupiterImpliedPriceUsd: 1.501,
      quote: { outAmount: outAtomic, otherAmountThreshold: minOutAtomic },
      reasons: [],
      checkedAt: new Date().toISOString(),
    })

    const signAndSend = vi.fn(async () => sig)
    const rpc = {
      simulateTransaction: vi.fn(() => ({ send: async () => ({ value: { err: null } }) })),
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 900n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 850n })),
    }

    // 1. Fresh outAmount worsens below pinnedMinOut on buildTradeSwap -> aborts before sign
    const checkTradeGuardSpy = vi.fn()
    await expect(
      executeMainnetSafeSwap({
        userPublicKey: SAMPLE_MINTS.SOL,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '100000000',
        pinnedMinOutAmountAtomic: '145000000',
        signAndSendTransactionBytes: signAndSend,
        api: {
          checkTradeGuard: checkTradeGuardSpy,
          buildTradeSwap: vi.fn(async () => ({
            swapTransactionBase64: validTxB64,
            lastValidBlockHeight: 900,
            guard: makeGuard('142000000', '140580000'),
          })),
        } as never,
        rpc: rpc as never,
        pollIntervalMs: 1,
      }),
    ).rejects.toBeInstanceOf(QuoteWorsenedError)
    expect(checkTradeGuardSpy).not.toHaveBeenCalled()
    expect(signAndSend).not.toHaveBeenCalled()

    // 2. Fresh outAmount >= pinnedMinOut proceeds even when fresh otherAmountThreshold < pinnedMinOut
    const okRes = await executeMainnetSafeSwap({
      userPublicKey: SAMPLE_MINTS.SOL,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      amountAtomic: '100000000',
      pinnedMinOutAmountAtomic: '145000000',
      signAndSendTransactionBytes: signAndSend,
      api: {
        checkTradeGuard: checkTradeGuardSpy,
        buildTradeSwap: vi.fn(async () => ({
          swapTransactionBase64: validTxB64,
          lastValidBlockHeight: 900,
          guard: makeGuard('145500000', '144045000'),
        })),
      } as never,
      rpc: rpc as never,
      pollIntervalMs: 1,
    })
    expect(checkTradeGuardSpy).not.toHaveBeenCalled()
    expect(okRes.signature).toBe(sig)
    expect(signAndSend).toHaveBeenCalledTimes(1)
  })

  it('createAndSignTriggerOrder and cancelAndSignTriggerOrder enforce pre-sign verification, simulation, and bounded confirmSignature', async () => {
    const maker = SAMPLE_MINTS.SOL
    const sig = '6'.repeat(88)
    const validTxB64 = Buffer.from(buildDummyCompiledTxBytes(maker)).toString('base64')
    const wrongPayerTxB64 = Buffer.from(buildDummyCompiledTxBytes(SAMPLE_MINTS.JUP)).toString(
      'base64',
    )

    const createFetch = (txBase64: string): typeof fetch =>
      vi.fn(async (input) => {
        const url = String(input)
        if (url.includes('/api/trade/trigger/create')) {
          return new Response(
            JSON.stringify({
              order: 'OrderPubkey1111111111111111111111111111111111',
              transactionBase64: txBase64,
              requestId: 'req-1',
              makingAmountAtomic: '1000000',
              takingAmountAtomic: '2000000',
              targetPriceUsd: 2.0,
              expiresAtIso: '2026-12-20T00:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            order: 'OrderPubkey1111111111111111111111111111111111',
            transactionBase64: txBase64,
            requestId: 'req-cancel-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      })

    const signAndSend = vi.fn(async () => sig)

    // 1. Pre-sign guard blocks create & cancel on fee-payer mismatch
    await expect(
      createAndSignTriggerOrder({
        maker,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000',
        targetPriceUsd: 2.0,
        signAndSendTransactionBytes: signAndSend,
        fetchFn: createFetch(wrongPayerTxB64),
        rpc: { simulateTransaction: vi.fn() } as never,
      }),
    ).rejects.toThrow(/unexpected fee payer/i)
    await expect(
      cancelAndSignTriggerOrder({
        maker,
        order: 'OrderPubkey1111111111111111111111111111111111',
        signAndSendTransactionBytes: signAndSend,
        fetchFn: createFetch(wrongPayerTxB64),
        rpc: { simulateTransaction: vi.fn() } as never,
      }),
    ).rejects.toThrow(/unexpected fee payer/i)
    expect(signAndSend).not.toHaveBeenCalled()

    // 2. Confirmed create & cancel
    const confirmedRpc = {
      simulateTransaction: vi.fn(() => ({ send: async () => ({ value: { err: null } }) })),
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 500n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 450n })),
    }

    const createdRes = await createAndSignTriggerOrder({
      maker,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      makingAmountAtomic: '1000000',
      targetPriceUsd: 2.0,
      signAndSendTransactionBytes: signAndSend,
      fetchFn: createFetch(validTxB64),
      rpc: confirmedRpc as never,
      pollIntervalMs: 1,
      maxPolls: 3,
    })
    expect(createdRes.confirmationStatus).toBe('confirmed')
    expect(createdRes.signature).toBe(sig)

    const cancelledRes = await cancelAndSignTriggerOrder({
      maker,
      order: 'OrderPubkey1111111111111111111111111111111111',
      signAndSendTransactionBytes: signAndSend,
      fetchFn: createFetch(validTxB64),
      rpc: confirmedRpc as never,
      pollIntervalMs: 1,
      maxPolls: 3,
    })
    expect(cancelledRes.confirmationStatus).toBe('confirmed')

    // 3. Timeout returns confirmationStatus: 'pending' and honest statusMessage
    const pendingRpc = {
      simulateTransaction: vi.fn(() => ({ send: async () => ({ value: { err: null } }) })),
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 500n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: 'processed' }] }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 450n })),
    }

    const pendingCreate = await createAndSignTriggerOrder({
      maker,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      makingAmountAtomic: '1000000',
      targetPriceUsd: 2.0,
      signAndSendTransactionBytes: signAndSend,
      fetchFn: createFetch(validTxB64),
      rpc: pendingRpc as never,
      pollIntervalMs: 1,
      maxPolls: 2,
    })
    expect(pendingCreate.confirmationStatus).toBe('pending')
    expect(pendingCreate.statusMessage).toBe('Submitted — verify on Solscan')
    expect(pendingCreate.signature).toBe(sig)

    const pendingCancel = await cancelAndSignTriggerOrder({
      maker,
      order: 'OrderPubkey1111111111111111111111111111111111',
      signAndSendTransactionBytes: signAndSend,
      fetchFn: createFetch(validTxB64),
      rpc: pendingRpc as never,
      pollIntervalMs: 1,
      maxPolls: 2,
    })
    expect(pendingCancel.confirmationStatus).toBe('pending')
    expect(pendingCancel.statusMessage).toBe('Submitted — verify on Solscan')

    // 4. On-chain execution error throws plain-English error
    const failedRpc = {
      simulateTransaction: vi.fn(() => ({ send: async () => ({ value: { err: null } }) })),
      getLatestBlockhash: vi.fn(() => ({
        send: async () => ({ value: { blockhash: '1'.repeat(44), lastValidBlockHeight: 500n } }),
      })),
      getSignatureStatuses: vi.fn(() => ({
        send: async () => ({
          value: [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' }],
        }),
      })),
      getBlockHeight: vi.fn(() => ({ send: async () => 450n })),
    }

    await expect(
      createAndSignTriggerOrder({
        maker,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000',
        targetPriceUsd: 2.0,
        signAndSendTransactionBytes: signAndSend,
        fetchFn: createFetch(validTxB64),
        rpc: failedRpc as never,
        pollIntervalMs: 1,
        maxPolls: 2,
      }),
    ).rejects.toThrow(/Limit order failed on chain/i)
  })
})

describe('notifications and haptics', () => {
  it('extracts /xray?mint=<mint> deep-link routes from notification payloads', () => {
    expect(extractDeepLinkRouteFromData({ mint: SAMPLE_MINTS.JUP })).toBe(
      `/xray?mint=${SAMPLE_MINTS.JUP}`,
    )
    expect(
      extractDeepLinkRouteFromNotificationResponse({
        notification: {
          request: {
            content: {
              data: { route: `/xray?mint=${SAMPLE_MINTS.LONG_TAIL_SAMPLE}` },
            },
          },
        },
      } as never),
    ).toBe(`/xray?mint=${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`)
    expect(extractDeepLinkRouteFromData({ mint: 'invalid-mint' })).toBeNull()
  })

  it('retrieves and registers Expo push token and handles invalid wallet gracefully', async () => {
    const registerPushToken = vi.fn(async () => ({ ok: true as const, walletAddress: SAMPLE_MINTS.SOL }))
    const token = await getAndRegisterExpoPushToken(SAMPLE_MINTS.SOL, { registerPushToken })
    expect(token).toBe('ExponentPushToken[mock-token]')
    expect(registerPushToken).toHaveBeenCalledWith({
      walletAddress: SAMPLE_MINTS.SOL,
      expoPushToken: 'ExponentPushToken[mock-token]',
    })

    const invalid = await getAndRegisterExpoPushToken('not-a-wallet', { registerPushToken })
    expect(invalid).toBeNull()
  })

  it('triggers tiered haptics for SAFE, WARN, and DANGER', async () => {
    vi.clearAllMocks()
    await triggerRiskHaptic('SAFE')
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success')

    await triggerRiskHaptic('WARN')
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('warning')

    await triggerRiskHaptic('DANGER')
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('error')
    expect(Haptics.impactAsync).toHaveBeenCalledWith('heavy')
  })
})

function buildSampleAuditForShare(
  overrides: Partial<TokenAuditResponse> = {},
): TokenAuditResponse {
  return {
    mint: SAMPLE_MINTS.JUP,
    found: true,
    pooled: true,
    token: {
      name: 'Jupiter',
      symbol: 'JUP',
      decimals: 6,
      imageUrl: null,
      priceUsd: 1.24,
      fdvUsd: 1_240_000_000,
      marketCapUsd: 900_000_000,
      volume24hUsd: 25_000_000,
      priceChange24hPct: 3.4,
      coingeckoCoinId: 'jupiter-exchange-solana',
    },
    primaryPool: {
      address: 'Pool111111111111111111111111111111111111111',
      name: 'JUP / USDC',
      dexId: 'raydium',
      reserveUsd: 12_500_000,
      volume24hUsd: 8_000_000,
      priceUsd: 1.24,
      priceChange24hPct: 3.4,
      createdAt: '2024-01-01T00:00:00.000Z',
      poolAgeHours: 7000,
      h1Buys: 320,
      h1Sells: 290,
      baseTokenAddress: SAMPLE_MINTS.JUP,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: false, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 90 },
    jupiterSpread: { available: true, deviationBps: 12, jupiterImpliedPriceUsd: 1.241 },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 992,
      exitSlippagePct: -0.8,
      exitLossUsd: 8,
      priceImpactPct: 0.4,
    },
    riskScore: {
      totalScore: 88,
      overallStatus: 'SAFE',
      isPartial: false,
      availableMaxScore: 100,
      rawScore: 88,
      factors: [
        {
          id: 'liquidity_depth',
          label: 'Liquidity',
          score: 25,
          maxScore: 25,
          available: true,
          status: 'SAFE',
          rawMetric: '$12.5M',
          explanation: 'Deep liquidity',
        },
        {
          id: 'holder_concentration',
          label: 'Holders',
          score: 20,
          maxScore: 25,
          available: true,
          status: 'SAFE',
          rawMetric: '22%',
          explanation: 'Distributed',
        },
        {
          id: 'token_security',
          label: 'Security',
          score: 20,
          maxScore: 20,
          available: true,
          status: 'SAFE',
          rawMetric: 'Revoked',
          explanation: 'Mint/freeze revoked',
        },
        {
          id: 'pool_age_sell_pressure',
          label: 'Age & Flow',
          score: 12,
          maxScore: 15,
          available: true,
          status: 'SAFE',
          rawMetric: '7000h',
          explanation: 'Healthy flow',
        },
        {
          id: 'market_integrity',
          label: 'Market Integrity',
          score: 11,
          maxScore: 15,
          available: true,
          status: 'SAFE',
          rawMetric: '12 bps',
          explanation: 'Tight spread',
        },
      ],
    },
    dataSource: 'geckoterminal_public',
    cached: false,
    fetchedAt: '2026-12-06T12:00:00.000Z',
    warnings: [],
    ...overrides,
  }
}

describe('riskCardShare', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds accessible summary text with $1k Exit and CoinGecko attribution', () => {
    const audit = buildSampleAuditForShare()
    const summary = buildRiskShareSummaryText(audit)
    expect(summary).toContain('$JUP (88/100 SAFE)')
    expect(summary).toContain('$1k Exit: $992 (-0.8%)')
    expect(summary).toContain('Data powered by CoinGecko')

    const noExit = buildRiskShareSummaryText(
      buildSampleAuditForShare({
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
        },
      }),
    )
    expect(noExit).toContain('$1k Exit: N/A')
  })

  it('generates a valid 1080x1350 OLED PNG in pure JS via pngjs/browser', () => {
    const bytes = renderFallbackRiskReceiptPng(buildSampleAuditForShare())
    const decoded = PNG.sync.read(Buffer.from(bytes))
    expect(decoded.width).toBe(1080)
    expect(decoded.height).toBe(1350)
  })

  it('uses captureRef + expo-sharing on primary path', async () => {
    vi.mocked(captureRef).mockResolvedValueOnce('file:///tmp/viewshot-risk.png')
    vi.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(true)

    const result = await shareRiskCardPng({
      viewRef: { current: { mockView: true } },
      audit: buildSampleAuditForShare(),
    })

    expect(captureRef).toHaveBeenCalledWith(
      { current: { mockView: true } },
      { format: 'png', quality: 1, result: 'tmpfile' },
    )
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///tmp/viewshot-risk.png', {
      mimeType: 'image/png',
      dialogTitle: 'Share JUP Risk Receipt',
      UTI: 'public.png',
    })
    expect(result.method).toBe('expo-sharing')
    expect(result.source).toBe('view-shot')
  })

  it('falls back to pngjs + FileSystem when captureRef throws, and to RN Share when Sharing is unavailable', async () => {
    vi.mocked(captureRef).mockRejectedValueOnce(new Error('View not mounted'))
    vi.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false)
    const rnShareSpy = vi.spyOn(Share, 'share').mockResolvedValueOnce({
      action: Share.sharedAction,
      activityType: undefined,
    })

    const result = await shareRiskCardPng({
      viewRef: { current: { mockView: true } },
      audit: buildSampleAuditForShare(),
    })

    expect(fsCreateMock).toHaveBeenCalledOnce()
    expect(fsWriteMock).toHaveBeenCalledOnce()
    expect(Sharing.shareAsync).not.toHaveBeenCalled()
    expect(rnShareSpy).toHaveBeenCalledWith({
      message: expect.stringContaining('Hindsight Safety Receipt: $JUP'),
      title: 'Hindsight JUP Safety Receipt',
    })
    expect(result.method).toBe('rn-share')
    expect(result.source).toBe('pngjs-fallback')
    expect(result.uri).toMatch(/^file:\/\/\/mock-cache\/tapcheck-risk-/)
    rnShareSpy.mockRestore()
  })
})

describe('auditCache', () => {
  beforeEach(async () => {
    await AsyncStorage.clear()
  })

  it('roundtrips saveCachedTokenAudit, getCachedTokenAudit, and getLastAuditedMint', async () => {
    const sampleAudit = buildSampleAuditForShare()
    await saveCachedTokenAudit(sampleAudit)

    const lastMint = await getLastAuditedMint()
    expect(lastMint).toBe(sampleAudit.mint)

    const cached = await getCachedTokenAudit(sampleAudit.mint)
    expect(cached).not.toBeNull()
    expect(cached?.audit).toEqual(sampleAudit)
    expect(typeof cached?.cachedAt).toBe('number')
  })

  it('rejects malformed cache JSON, schema-invalid payloads, and invalid mints', async () => {
    expect(await getCachedTokenAudit('not-a-valid-mint')).toBeNull()

    await AsyncStorage.setItem(`${TOKEN_AUDIT_KEY_PREFIX}${SAMPLE_MINTS.JUP}`, '{invalid-json')
    expect(await getCachedTokenAudit(SAMPLE_MINTS.JUP)).toBeNull()

    await AsyncStorage.setItem(
      `${TOKEN_AUDIT_KEY_PREFIX}${SAMPLE_MINTS.JUP}`,
      JSON.stringify({ audit: { mint: SAMPLE_MINTS.JUP, broken: true }, cachedAt: 12345 }),
    )
    expect(await getCachedTokenAudit(SAMPLE_MINTS.JUP)).toBeNull()

    await AsyncStorage.setItem(LAST_AUDITED_MINT_KEY, 'not-a-solana-address')
    expect(await getLastAuditedMint()).toBeNull()
  })

  it('persists Glass Shelf items, dedupes by mint, caps at 8, and removes cleanly', async () => {
    expect(await getGlassShelf()).toEqual([])

    const addrDecoder = getAddressDecoder()
    const makeSyntheticMint = (idx: number) => {
      const bytes = new Uint8Array(32)
      bytes[0] = 10 + idx
      bytes[31] = 20 + idx
      return String(addrDecoder.decode(bytes))
    }

    const dateSpy = vi.spyOn(Date, 'now')
    let nowMs = 1_700_000_000_000
    dateSpy.mockImplementation(() => {
      nowMs += 1000
      return nowMs
    })

    try {
      const mints = Array.from({ length: 10 }, (_, idx) => makeSyntheticMint(idx))
      for (let i = 0; i < mints.length; i += 1) {
        const audit = buildSampleAuditForShare({
          mint: mints[i],
          token: {
            name: `Token ${i}`,
            symbol: `TK${i}`,
            decimals: 6,
            imageUrl: null,
            priceUsd: 1 + i,
            fdvUsd: 1_000_000,
            marketCapUsd: 900_000,
            volume24hUsd: 100_000,
            priceChange24hPct: i - 5,
            coingeckoCoinId: null,
          },
        })
        await upsertGlassShelfItem(audit)
      }

      const shelf = await getGlassShelf()
      expect(MAX_GLASS_SHELF_ITEMS).toBe(8)
      expect(shelf).toHaveLength(8)
      // Most recent 8 mints (indices 9 down to 2)
      expect(shelf.map((s) => s.mint)).toEqual(mints.slice(2).reverse())
      expect(shelf[0]).toMatchObject({
        mint: mints[9],
        symbol: 'TK9',
        name: 'Token 9',
        status: 'SAFE',
        score: 88,
      })

      // Re-upserting an existing mint (mints[3]) moves it to the front without creating a duplicate
      await upsertGlassShelfItem(
        buildSampleAuditForShare({
          mint: mints[3],
          token: {
            name: 'Token 3 Updated',
            symbol: 'TK3',
            decimals: 6,
            imageUrl: null,
            priceUsd: 99.5,
            fdvUsd: 1_000_000,
            marketCapUsd: 900_000,
            volume24hUsd: 100_000,
            priceChange24hPct: 12.3,
            coingeckoCoinId: null,
          },
        }),
      )
      const updatedShelf = await getGlassShelf()
      expect(updatedShelf).toHaveLength(8)
      expect(updatedShelf[0]?.mint).toBe(mints[3])
      expect(updatedShelf[0]?.priceUsd).toBe(99.5)

      // Remove one item
      const afterRemove = await removeGlassShelfItem(mints[3])
      expect(afterRemove).toHaveLength(7)
      expect(afterRemove.some((item) => item.mint === mints[3])).toBe(false)
      expect(await getGlassShelf()).toEqual(afterRemove)

      // Malformed storage payload returns [] gracefully
      await AsyncStorage.setItem(GLASS_SHELF_STORAGE_KEY, '{broken-json')
      expect(await getGlassShelf()).toEqual([])
    } finally {
      dateSpy.mockRestore()
    }
  })
})
