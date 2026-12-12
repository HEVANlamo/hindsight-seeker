import { AppConfig } from '@/constants/app-config'
import { ApiError, getDefaultProxyUrl } from '@/src/services/apiClient'
import {
  confirmSignature,
  decodeBase64TransactionBytes,
  getSolscanTxUrl,
  type SolanaTxRpc,
  verifyAndSimulateTransactionBytes,
} from '@/src/services/solanaTx'
import { createSolanaRpc } from '@solana/kit'
import { SAMPLE_MINTS, type SolanaCluster } from '@tapcheck/shared'

export type TriggerOrderExpiryPreset = '24h' | '7d' | '30d'

export interface CreateTriggerOrderPayload {
  maker: string
  payer?: string
  inputMint: string
  outputMint: string
  makingAmountAtomic: string
  targetPriceUsd?: number
  takingAmountAtomic?: string
  inputDecimals?: number
  currentPriceUsd?: number
  expiredAt?: number
}

export interface CreateTriggerOrderApiResponse {
  order: string | null
  transactionBase64: string
  requestId: string | null
  makingAmountAtomic: string
  takingAmountAtomic: string
  targetPriceUsd: number | null
  expiresAtIso: string
}

export interface ActiveTriggerOrder {
  orderKey: string
  maker: string
  inputMint: string
  outputMint: string
  makingAmountAtomic: string
  takingAmountAtomic: string
  remainingMakingAmountAtomic: string | null
  remainingTakingAmountAtomic: string | null
  status: string
  createdAt: string | null
  expiresAtIso: string | null
}

export interface TriggerOrdersListResponse {
  available: boolean
  orders: ActiveTriggerOrder[]
  reason: string | null
}

export interface CancelTriggerOrderApiResponse {
  order: string
  transactionBase64: string
  requestId: string | null
}

export interface TriggerExecutionResult {
  signature: string
  explorerUrl: string
  order: string | null
  targetPriceUsd: number | null
  expiresAtIso: string
  cluster: 'mainnet-beta'
  confirmationStatus: 'confirmed' | 'pending'
  statusMessage?: string
}

export interface CancelTriggerExecutionResult {
  signature: string
  explorerUrl: string
  order: string
  cluster: 'mainnet-beta'
  confirmationStatus: 'confirmed' | 'pending'
  statusMessage?: string
}

export interface TriggerServiceOptions {
  baseUrl?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

const DEFAULT_TIMEOUT_MS = 15_000
const SECONDS_PER_DAY = 86_400

const KNOWN_TRIGGER_TOKEN_DECIMALS: Record<string, number> = {
  [SAMPLE_MINTS.SOL]: 9,
  [SAMPLE_MINTS.BONK]: 5,
  [SAMPLE_MINTS.USDC]: 6,
  [SAMPLE_MINTS.USDT]: 6,
  [SAMPLE_MINTS.JUP]: 6,
  [SAMPLE_MINTS.LONG_TAIL_SAMPLE]: 6,
}

/**
 * Resolves token decimals with safe known-mint fallbacks (including BONK = 5).
 */
export function resolveTriggerTokenDecimals(mint: string, decimals?: number | null): number {
  if (typeof decimals === 'number' && Number.isFinite(decimals) && decimals >= 0) {
    return Math.min(18, Math.floor(decimals))
  }
  return KNOWN_TRIGGER_TOKEN_DECIMALS[mint] ?? 6
}

function humanizeTriggerError(code: string, rawMessage: string, status: number): string {
  if (/insufficient|lamports|rent|not enough sol|accountnotfound|0x1\b/i.test(rawMessage)) {
    return 'Not enough token balance or SOL for order rent & network fees.'
  }
  if (status === 429 || /rate.?limit|too many requests/i.test(rawMessage)) {
    return 'Jupiter is busy right now. Wait a moment and try again.'
  }
  if (code === 'JUPITER_TRIGGER_UNREACHABLE' || status === 503 || status === 504) {
    return 'Jupiter Limit Orders are temporarily unavailable. Please try again shortly.'
  }
  if (
    code === 'JUPITER_TRIGGER_CREATE_FAILED' ||
    code === 'JUPITER_TRIGGER_CANCEL_FAILED' ||
    code === 'JUPITER_TRIGGER_INVALID_RESPONSE'
  ) {
    if (/minimum|too small|dust|below min/i.test(rawMessage)) {
      return 'Order size is below Jupiter minimum limit order amount.'
    }
    if (/not found|already closed|already cancel|expired/i.test(rawMessage)) {
      return 'This limit order is already closed or expired.'
    }
    return 'Jupiter could not build this limit order right now. Check amount and target price, then retry.'
  }
  if (code === 'DECIMALS_UNAVAILABLE') {
    return 'Token metadata is still loading. Wait a moment and retry.'
  }
  if (code === 'OUTPUT_PRICE_UNAVAILABLE') {
    return 'Live quote price is temporarily unavailable. Please try again.'
  }
  return rawMessage || 'Limit order request failed. Please try again.'
}

export function computeTriggerExpiryUnixSec(
  preset: TriggerOrderExpiryPreset,
  nowMs = Date.now(),
): number {
  const nowSec = Math.floor(nowMs / 1000)
  if (preset === '24h') {
    return nowSec + SECONDS_PER_DAY
  }
  if (preset === '7d') {
    return nowSec + 7 * SECONDS_PER_DAY
  }
  return nowSec + 30 * SECONDS_PER_DAY - 60
}

export function formatAtomicAmountUi(atomic: string, decimals: number): string {
  const safeDecimals = Math.max(0, Math.min(18, Math.floor(decimals)))
  try {
    const val = BigInt(atomic)
    if (val <= 0n) return '0'
    if (safeDecimals === 0) return val.toString()
    const scale = 10n ** BigInt(safeDecimals)
    const whole = val / scale
    const frac = val % scale
    if (frac === 0n) return whole.toString()
    const fracStr = frac.toString().padStart(safeDecimals, '0')
    const maxPrecision = whole >= 100n ? 2 : whole >= 1n ? 4 : 6
    const trimmed = fracStr.slice(0, maxPrecision).replace(/0+$/, '')
    return trimmed.length > 0 ? `${whole.toString()}.${trimmed}` : whole.toString()
  } catch {
    return '0'
  }
}

async function requestTriggerJson<T>(
  path: string,
  init: RequestInit,
  opts: TriggerServiceOptions = {},
): Promise<T> {
  const baseUrl = (opts.baseUrl?.trim() || getDefaultProxyUrl()).replace(/\/+$/, '')
  const fetchFn: typeof fetch = opts.fetchFn ?? ((input, reqInit) => globalThis.fetch(input, reqInit))
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS

  if (opts.signal?.aborted) {
    throw new ApiError({
      kind: 'OFFLINE',
      code: 'REQUEST_CANCELLED',
      message: 'Limit order request was cancelled.',
    })
  }

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onExternalAbort = () => {
    controller.abort()
  }
  opts.signal?.addEventListener('abort', onExternalAbort, { once: true })

  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    })
  } catch (err) {
    const isExternalAbort = Boolean(opts.signal?.aborted) && !timedOut
    if (isExternalAbort) {
      throw new ApiError({
        kind: 'OFFLINE',
        code: 'REQUEST_CANCELLED',
        message: 'Limit order request was cancelled.',
        cause: err,
      })
    }
    const isTimeout = timedOut || (err instanceof Error && err.name === 'AbortError')
    throw new ApiError({
      kind: 'OFFLINE',
      code: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_OFFLINE',
      message: isTimeout
        ? 'Request timed out. Check your internet connection and retry.'
        : 'Unable to reach Hindsight server. Check your internet connection.',
      cause: err,
    })
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onExternalAbort)
  }

  const text = await response.text().catch(() => '')
  let body: Record<string, unknown> | null = null
  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (parsed !== null && typeof parsed === 'object') {
        body = parsed as Record<string, unknown>
      }
    } catch {
      body = null
    }
  }

  if (!response.ok) {
    const code = typeof body?.error === 'string' ? body.error : `HTTP_${response.status}`
    const rawMessage =
      typeof body?.message === 'string' && body.message.trim().length > 0
        ? body.message.trim()
        : ''
    const message = humanizeTriggerError(code, rawMessage, response.status)
    throw new ApiError({
      kind: response.status === 400 ? 'VALIDATION_ERROR' : 'HTTP_ERROR',
      code,
      status: response.status,
      message,
      details: body ?? undefined,
    })
  }

  return (body ?? {}) as T
}

export async function requestCreateTriggerOrder(
  payload: CreateTriggerOrderPayload,
  opts: TriggerServiceOptions = {},
): Promise<CreateTriggerOrderApiResponse> {
  return requestTriggerJson<CreateTriggerOrderApiResponse>(
    '/api/trade/trigger/create',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    opts,
  )
}

export async function fetchActiveTriggerOrders(
  wallet: string,
  opts: TriggerServiceOptions = {},
): Promise<TriggerOrdersListResponse> {
  try {
    const res = await requestTriggerJson<TriggerOrdersListResponse>(
      `/api/trade/trigger/orders?wallet=${encodeURIComponent(wallet.trim())}`,
      { method: 'GET' },
      opts,
    )
    if (!res.available && typeof res.reason === 'string' && /^Jupiter Trigger/i.test(res.reason.trim())) {
      return {
        ...res,
        reason: 'Open limit orders are temporarily unavailable.',
      }
    }
    return res
  } catch (err) {
    return {
      available: false,
      orders: [],
      reason: err instanceof Error ? err.message : 'Unable to load active orders',
    }
  }
}

export async function requestCancelTriggerOrder(
  payload: { maker: string; order: string },
  opts: TriggerServiceOptions = {},
): Promise<CancelTriggerOrderApiResponse> {
  return requestTriggerJson<CancelTriggerOrderApiResponse>(
    '/api/trade/trigger/cancel',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    opts,
  )
}

const DEFAULT_TRIGGER_POLL_INTERVAL_MS = 1000
const DEFAULT_TRIGGER_MAX_POLLS = 15

async function confirmTriggerOrderSignature(params: {
  signature: string
  rpc: SolanaTxRpc
  pollIntervalMs?: number
  maxPolls?: number
  onChainErrorMessage: string
}): Promise<{ confirmationStatus: 'confirmed' | 'pending'; statusMessage?: string }> {
  let lastValidBlockHeight = BigInt(Number.MAX_SAFE_INTEGER)
  try {
    const latest = await params.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
    if (latest?.value?.lastValidBlockHeight !== undefined) {
      lastValidBlockHeight = BigInt(latest.value.lastValidBlockHeight)
    }
  } catch {
    // Fall back to bounded poll count if getLatestBlockhash is transiently unavailable
  }

  try {
    await confirmSignature({
      signature: params.signature,
      lastValidBlockHeight,
      rpc: params.rpc,
      pollIntervalMs: params.pollIntervalMs ?? DEFAULT_TRIGGER_POLL_INTERVAL_MS,
      maxPolls: params.maxPolls ?? DEFAULT_TRIGGER_MAX_POLLS,
    })
    return { confirmationStatus: 'confirmed' }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '')
    if (/failed on chain/i.test(msg)) {
      throw new Error(params.onChainErrorMessage)
    }
    if (/timed out|not confirmed before/i.test(msg)) {
      return {
        confirmationStatus: 'pending',
        statusMessage: 'Submitted — verify on Solscan',
      }
    }
    throw err
  }
}

export interface CreateAndSignTriggerOrderParams extends CreateTriggerOrderPayload, TriggerServiceOptions {
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: SolanaCluster; minContextSlot?: bigint },
  ) => Promise<string>
  rpc?: SolanaTxRpc
  pollIntervalMs?: number
  maxPolls?: number
}

function parsePositiveAtomicBigInt(value: unknown): bigint | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^[0-9]+$/.test(trimmed)) return null
  try {
    const parsed = BigInt(trimmed)
    return parsed > 0n ? parsed : null
  } catch {
    return null
  }
}

function verifyCreatedTriggerAmounts(
  normalizedPayload: CreateTriggerOrderPayload,
  created: CreateTriggerOrderApiResponse,
): void {
  const mismatchError = () =>
    new ApiError({
      kind: 'VALIDATION_ERROR',
      code: 'JUPITER_TRIGGER_AMOUNT_MISMATCH',
      message: 'Order amounts changed from what you approved. Please review and try again.',
    })

  const expectedMaking = parsePositiveAtomicBigInt(normalizedPayload.makingAmountAtomic)
  const createdMaking = parsePositiveAtomicBigInt(created.makingAmountAtomic)
  const createdTaking = parsePositiveAtomicBigInt(created.takingAmountAtomic)

  if (expectedMaking === null || createdMaking === null || createdTaking === null) {
    throw mismatchError()
  }
  if (createdMaking !== expectedMaking) {
    throw mismatchError()
  }

  if (normalizedPayload.takingAmountAtomic !== undefined) {
    const expectedTaking = parsePositiveAtomicBigInt(normalizedPayload.takingAmountAtomic)
    if (expectedTaking === null || createdTaking < expectedTaking) {
      throw mismatchError()
    }
  } else if (
    typeof normalizedPayload.targetPriceUsd === 'number' &&
    Number.isFinite(normalizedPayload.targetPriceUsd) &&
    normalizedPayload.targetPriceUsd > 0
  ) {
    if (
      normalizedPayload.outputMint === SAMPLE_MINTS.USDC ||
      normalizedPayload.outputMint === SAMPLE_MINTS.USDT
    ) {
      const inputDecimals =
        normalizedPayload.inputDecimals ?? resolveTriggerTokenDecimals(normalizedPayload.inputMint)
      const outputDecimals = resolveTriggerTokenDecimals(normalizedPayload.outputMint)
      const makingUi = Number(expectedMaking) / 10 ** inputDecimals
      const expectedTakingFloat =
        makingUi * normalizedPayload.targetPriceUsd * 10 ** outputDecimals
      if (!Number.isFinite(expectedTakingFloat) || expectedTakingFloat <= 0) {
        throw mismatchError()
      }
      const expectedTaking = BigInt(Math.max(1, Math.floor(expectedTakingFloat)))
      const tolerance = expectedTaking / 1000n > 1n ? expectedTaking / 1000n : 1n
      const minAcceptableTaking = expectedTaking > tolerance ? expectedTaking - tolerance : 1n
      if (createdTaking < minAcceptableTaking) {
        throw mismatchError()
      }
    }
    if (
      typeof created.targetPriceUsd === 'number' &&
      Number.isFinite(created.targetPriceUsd) &&
      created.targetPriceUsd < normalizedPayload.targetPriceUsd * 0.999
    ) {
      throw mismatchError()
    }
  }
}

export async function createAndSignTriggerOrder({
  signAndSendTransactionBytes,
  rpc,
  pollIntervalMs,
  maxPolls,
  baseUrl,
  fetchFn,
  timeoutMs,
  signal,
  ...payload
}: CreateAndSignTriggerOrderParams): Promise<TriggerExecutionResult> {
  const normalizedPayload: CreateTriggerOrderPayload = {
    ...payload,
    inputDecimals: resolveTriggerTokenDecimals(payload.inputMint, payload.inputDecimals),
  }
  const created = await requestCreateTriggerOrder(normalizedPayload, {
    baseUrl,
    fetchFn,
    timeoutMs,
    signal,
  })
  if (typeof created.transactionBase64 !== 'string' || created.transactionBase64.trim().length === 0) {
    throw new ApiError({
      kind: 'HTTP_ERROR',
      code: 'JUPITER_TRIGGER_INVALID_RESPONSE',
      message: 'Jupiter could not build this limit order right now. Please retry.',
    })
  }
  verifyCreatedTriggerAmounts(normalizedPayload, created)
  const targetRpc = rpc ?? createSolanaRpc(AppConfig.getRpcUrl('mainnet-beta'))
  const txBytes = decodeBase64TransactionBytes(created.transactionBase64)
  await verifyAndSimulateTransactionBytes({
    txBytes,
    expectedFeePayer: payload.maker,
    rpc: targetRpc,
    txBase64: created.transactionBase64,
  })
  const signature = await signAndSendTransactionBytes(txBytes, {
    targetCluster: 'mainnet-beta',
  })
  const confirmation = await confirmTriggerOrderSignature({
    signature,
    rpc: targetRpc,
    pollIntervalMs,
    maxPolls,
    onChainErrorMessage: 'Limit order failed on chain. Check your balance and try again.',
  })

  return {
    signature,
    explorerUrl: getSolscanTxUrl(signature, 'mainnet-beta'),
    order: created.order,
    targetPriceUsd: created.targetPriceUsd,
    expiresAtIso: created.expiresAtIso,
    cluster: 'mainnet-beta',
    ...confirmation,
  }
}

export interface CancelAndSignTriggerOrderParams extends TriggerServiceOptions {
  maker: string
  order: string
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: SolanaCluster; minContextSlot?: bigint },
  ) => Promise<string>
  rpc?: SolanaTxRpc
  pollIntervalMs?: number
  maxPolls?: number
}

export async function cancelAndSignTriggerOrder({
  maker,
  order,
  signAndSendTransactionBytes,
  rpc,
  pollIntervalMs,
  maxPolls,
  baseUrl,
  fetchFn,
  timeoutMs,
  signal,
}: CancelAndSignTriggerOrderParams): Promise<CancelTriggerExecutionResult> {
  const cancelled = await requestCancelTriggerOrder(
    { maker, order },
    { baseUrl, fetchFn, timeoutMs, signal },
  )
  if (typeof cancelled.transactionBase64 !== 'string' || cancelled.transactionBase64.trim().length === 0) {
    throw new ApiError({
      kind: 'HTTP_ERROR',
      code: 'JUPITER_TRIGGER_INVALID_RESPONSE',
      message: 'Jupiter could not build the cancel transaction right now. Please retry.',
    })
  }
  const targetRpc = rpc ?? createSolanaRpc(AppConfig.getRpcUrl('mainnet-beta'))
  const txBytes = decodeBase64TransactionBytes(cancelled.transactionBase64)
  await verifyAndSimulateTransactionBytes({
    txBytes,
    expectedFeePayer: maker,
    rpc: targetRpc,
    txBase64: cancelled.transactionBase64,
  })
  const signature = await signAndSendTransactionBytes(txBytes, {
    targetCluster: 'mainnet-beta',
  })
  const confirmation = await confirmTriggerOrderSignature({
    signature,
    rpc: targetRpc,
    pollIntervalMs,
    maxPolls,
    onChainErrorMessage: 'Cancel transaction failed on chain. Check Solscan and try again.',
  })

  return {
    signature,
    explorerUrl: getSolscanTxUrl(signature, 'mainnet-beta'),
    order: cancelled.order,
    cluster: 'mainnet-beta',
    ...confirmation,
  }
}
