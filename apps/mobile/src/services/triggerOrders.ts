import { ApiError, getDefaultProxyUrl } from '@/src/services/apiClient'
import { decodeBase64TransactionBytes, getSolscanTxUrl } from '@/src/services/solanaTx'
import type { SolanaCluster } from '@tapcheck/shared'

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
}

export interface CancelTriggerExecutionResult {
  signature: string
  explorerUrl: string
  order: string
  cluster: 'mainnet-beta'
}

export interface TriggerServiceOptions {
  baseUrl?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 15_000
const SECONDS_PER_DAY = 86_400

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
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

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
    const isTimeout = err instanceof Error && err.name === 'AbortError'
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
    const message =
      typeof body?.message === 'string' && body.message.trim().length > 0
        ? body.message
        : `Request failed with HTTP ${response.status}`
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
    return await requestTriggerJson<TriggerOrdersListResponse>(
      `/api/trade/trigger/orders?wallet=${encodeURIComponent(wallet.trim())}`,
      { method: 'GET' },
      opts,
    )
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

export interface CreateAndSignTriggerOrderParams extends CreateTriggerOrderPayload, TriggerServiceOptions {
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: SolanaCluster; minContextSlot?: bigint },
  ) => Promise<string>
}

export async function createAndSignTriggerOrder({
  signAndSendTransactionBytes,
  baseUrl,
  fetchFn,
  timeoutMs,
  ...payload
}: CreateAndSignTriggerOrderParams): Promise<TriggerExecutionResult> {
  const created = await requestCreateTriggerOrder(payload, { baseUrl, fetchFn, timeoutMs })
  const txBytes = decodeBase64TransactionBytes(created.transactionBase64)
  const signature = await signAndSendTransactionBytes(txBytes, {
    targetCluster: 'mainnet-beta',
  })

  return {
    signature,
    explorerUrl: getSolscanTxUrl(signature, 'mainnet-beta'),
    order: created.order,
    targetPriceUsd: created.targetPriceUsd,
    expiresAtIso: created.expiresAtIso,
    cluster: 'mainnet-beta',
  }
}

export interface CancelAndSignTriggerOrderParams extends TriggerServiceOptions {
  maker: string
  order: string
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: SolanaCluster; minContextSlot?: bigint },
  ) => Promise<string>
}

export async function cancelAndSignTriggerOrder({
  maker,
  order,
  signAndSendTransactionBytes,
  baseUrl,
  fetchFn,
  timeoutMs,
}: CancelAndSignTriggerOrderParams): Promise<CancelTriggerExecutionResult> {
  const cancelled = await requestCancelTriggerOrder({ maker, order }, { baseUrl, fetchFn, timeoutMs })
  const txBytes = decodeBase64TransactionBytes(cancelled.transactionBase64)
  const signature = await signAndSendTransactionBytes(txBytes, {
    targetCluster: 'mainnet-beta',
  })

  return {
    signature,
    explorerUrl: getSolscanTxUrl(signature, 'mainnet-beta'),
    order: cancelled.order,
    cluster: 'mainnet-beta',
  }
}
