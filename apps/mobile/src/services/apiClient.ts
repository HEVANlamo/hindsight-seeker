import type {
  AlertRule,
  AlertsListResponse,
  CreateAlertRequest,
  DailyChallengeResponse,
  EndlessDeckResponse,
  HealthResponse,
  PredictionLedgerEntry,
  RadarResponse,
  RecordPredictionRequest,
  RegisterPushTokenRequest,
  SeekerNonceResponse,
  SeekerVerifyRequest,
  SeekerVerifyResponse,
  TokenAuditResponse,
  TokenSearchResponse,
  TrackRecordResponse,
  TradeGuardRequest,
  TradeGuardResponse,
  TradeSwapRequest,
  TradeSwapResponse,
  WalletMirrorResponse,
  WalletShieldResponse,
} from '@tapcheck/shared'
import type { OpportunitiesResponse } from '@/src/services/tradingIntelligenceAdapter'
import type {
  TrainEndRequest,
  TrainEndResponse,
  TrainPredictRequest,
  TrainPredictResponse,
  TrainSessionIndicatorsRequest,
  TrainSessionIndicatorsResponse,
  TrainSessionStatusRequest,
  TrainSessionStatusResponse,
  TrainStartRequest,
  TrainStartResponse,
  TrainStatsResponse,
  WidgetPinDeleteResponse,
  WidgetPinsListResponse,
  WidgetPinUpsertRequest,
  WidgetPinUpsertResponse,
} from '@/src/services/trainTypes'

export type ApiErrorKind =
  | 'OFFLINE'
  | 'RATE_LIMITED'
  | 'UNKNOWN_MINT'
  | 'WARN_CONFIRM_REQUIRED'
  | 'GUARD_BLOCKED'
  | 'RPC_UNAVAILABLE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ALERT_LIMIT_REACHED'
  | 'VALIDATION_ERROR'
  | 'ROUTE_NOT_FOUND'
  | 'SESSION_EXPIRED'
  | 'INVALID_STEP_TOKEN'
  | 'IDEMPOTENCY_CONFLICT'
  | 'DUPLICATE_PREDICTION'
  | 'NO_ELIGIBLE_DATA'
  | 'UPSTREAM_API_ERROR'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR'

export interface ApiErrorOptions {
  kind: ApiErrorKind
  message: string
  code: string
  status?: number
  retryAfterSeconds?: number
  guard?: TradeGuardResponse
  details?: Record<string, unknown>
  cause?: unknown
}

export class ApiError extends Error {
  public readonly kind: ApiErrorKind
  public readonly code: string
  public readonly status?: number
  public readonly retryAfterSeconds?: number
  public readonly guard?: TradeGuardResponse
  public readonly details?: Record<string, unknown>

  constructor(opts: ApiErrorOptions) {
    super(opts.message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = 'ApiError'
    this.kind = opts.kind
    this.code = opts.code
    this.status = opts.status
    this.retryAfterSeconds = opts.retryAfterSeconds
    this.guard = opts.guard
    this.details = opts.details
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

export interface ApiClientOptions {
  baseUrl?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
}

export interface AlertAuthOptions {
  alertToken?: string
}

export interface TrainRequestOptions extends AlertAuthOptions {
  signal?: AbortSignal
}

function buildAlertHeaders(opts?: AlertAuthOptions): Record<string, string> | undefined {
  const token = opts?.alertToken?.trim()
  return token ? { 'X-Alert-Token': token } : undefined
}

export interface DeleteAlertResponse {
  deleted: boolean
  id: string
  walletAddress: string
}

export interface CreateAlertResponse {
  rule: AlertRule
  list: AlertsListResponse
}

export function getDefaultProxyUrl(): string {
  const configured = process.env.EXPO_PUBLIC_PROXY_URL?.trim()
  const url = configured && configured.length > 0 ? configured : 'https://tapcheck-proxy.tapcheck-proxy.workers.dev'
  return url.replace(/\/+$/, '')
}

function parseRetryAfterSeconds(res: Response, body: Record<string, unknown> | null): number {
  if (body && typeof body.retryAfterSeconds === 'number' && Number.isFinite(body.retryAfterSeconds)) {
    return Math.max(1, Math.ceil(body.retryAfterSeconds))
  }
  const headerVal = res.headers.get('Retry-After')
  if (headerVal) {
    const parsed = Number(headerVal)
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(1, Math.ceil(parsed))
    }
  }
  return 5
}

function sanitizeEndpointForLog(baseUrl: string, path: string): string {
  const raw = `${baseUrl}${path}`
  try {
    const parsed = new URL(raw)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return raw.split('?')[0] ?? raw
  }
}

function extractRequestId(res?: Response): string | null {
  if (!res) return null
  for (const headerName of ['cf-ray', 'x-request-id', 'x-correlation-id']) {
    const val = res.headers.get(headerName)?.trim()
    if (val) return val
  }
  return null
}

function logApiErrorDiagnostic(params: {
  method: string
  baseUrl: string
  path: string
  error: ApiError
  response?: Response
}): void {
  if (params.error.code === 'REQUEST_CANCELLED') {
    return
  }
  console.warn('[apiClient] request failed', {
    method: params.method.toUpperCase(),
    endpoint: sanitizeEndpointForLog(params.baseUrl, params.path),
    status: params.error.status ?? null,
    code: params.error.code,
    kind: params.error.kind,
    requestId: extractRequestId(params.response),
  })
}

function classifyHttpError(
  status: number,
  path: string,
  res: Response,
  body: Record<string, unknown> | null,
  rawText?: string,
): ApiError {
  const code = typeof body?.error === 'string' ? body.error : `HTTP_${status}`
  const trimmedRaw = typeof rawText === 'string' ? rawText.trim() : ''
  const plainMessage =
    trimmedRaw.length > 0 && trimmedRaw.length <= 300 && !trimmedRaw.startsWith('<')
      ? trimmedRaw
      : ''
  const message =
    typeof body?.message === 'string' && body.message.trim().length > 0
      ? body.message
      : plainMessage.length > 0
        ? plainMessage
        : `Request failed with HTTP ${status}`

  if (status === 429 || code === 'RATE_LIMITED') {
    return new ApiError({
      kind: 'RATE_LIMITED',
      code,
      status,
      message,
      retryAfterSeconds: parseRetryAfterSeconds(res, body),
      details: body ?? undefined,
    })
  }

  if (code === 'NO_ELIGIBLE_DATA') {
    return new ApiError({
      kind: 'NO_ELIGIBLE_DATA',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (
    status === 410 ||
    code === 'TRAIN_SESSION_EXPIRED' ||
    code === 'TRAIN_SESSION_NOT_FOUND'
  ) {
    return new ApiError({
      kind: 'SESSION_EXPIRED',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 404 && (code === 'TOKEN_NOT_FOUND' || path.startsWith('/api/token/'))) {
    return new ApiError({
      kind: 'UNKNOWN_MINT',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (
    status === 404 &&
    (code === 'NOT_FOUND' || /Route .+ not found/i.test(message) || path.startsWith('/api/train/'))
  ) {
    return new ApiError({
      kind: 'ROUTE_NOT_FOUND',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (code === 'INVALID_STEP_TOKEN' || code === 'STEP_TOKEN_UNAVAILABLE') {
    return new ApiError({
      kind: 'INVALID_STEP_TOKEN',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (code === 'IDEMPOTENCY_CONFLICT') {
    return new ApiError({
      kind: 'IDEMPOTENCY_CONFLICT',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (code === 'DUPLICATE_PREDICTION' || code === 'TRAIN_SESSION_ENDED') {
    return new ApiError({
      kind: 'DUPLICATE_PREDICTION',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 409 || code === 'TRADE_GUARD_WARN_CONFIRM_REQUIRED') {
    return new ApiError({
      kind: 'WARN_CONFIRM_REQUIRED',
      code,
      status,
      message,
      guard: (body?.guard as TradeGuardResponse | undefined) ?? undefined,
      details: body ?? undefined,
    })
  }

  if (code === 'TRADE_GUARD_BLOCKED' || (status === 422 && body?.guard !== undefined)) {
    return new ApiError({
      kind: 'GUARD_BLOCKED',
      code,
      status,
      message,
      guard: (body?.guard as TradeGuardResponse | undefined) ?? undefined,
      details: body ?? undefined,
    })
  }

  if (
    code === 'COINGECKO_UPSTREAM_ERROR' ||
    code === 'UPSTREAM_UNAVAILABLE' ||
    status === 502 ||
    status === 504
  ) {
    return new ApiError({
      kind: 'UPSTREAM_API_ERROR',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (code === 'RPC_UNAVAILABLE' || (status === 503 && !path.startsWith('/api/train/'))) {
    return new ApiError({
      kind: 'RPC_UNAVAILABLE',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 503) {
    return new ApiError({
      kind: 'UPSTREAM_API_ERROR',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 500 || code === 'INTERNAL_ERROR') {
    return new ApiError({
      kind: 'SERVER_ERROR',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 401 || code === 'UNAUTHORIZED') {
    return new ApiError({
      kind: 'UNAUTHORIZED',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 403 && code === 'ALERT_LIMIT_REACHED') {
    return new ApiError({
      kind: 'ALERT_LIMIT_REACHED',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (status === 403 || code === 'FORBIDDEN') {
    return new ApiError({
      kind: 'FORBIDDEN',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  if (
    status === 400 ||
    status === 422 ||
    code === 'VALIDATION_ERROR' ||
    code === 'INVALID_TIMEFRAME' ||
    code === 'INVALID_ASSET' ||
    code === 'INVALID_OWNER_ID' ||
    code === 'INVALID_JSON'
  ) {
    return new ApiError({
      kind: 'VALIDATION_ERROR',
      code,
      status,
      message,
      details: body ?? undefined,
    })
  }

  return new ApiError({
    kind: 'HTTP_ERROR',
    code,
    status,
    message,
    details: body ?? undefined,
  })
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl?.trim() || getDefaultProxyUrl()).replace(/\/+$/, '')
  const fetchFn: typeof fetch = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init))
  const timeoutMs = options.timeoutMs ?? 15_000

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase()
    const externalSignal = init.signal ?? undefined
    if (externalSignal?.aborted) {
      throw new ApiError({
        kind: 'OFFLINE',
        code: 'REQUEST_CANCELLED',
        message: 'Request was cancelled.',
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
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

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
      const isExternalAbort = Boolean(externalSignal?.aborted) && !timedOut
      if (isExternalAbort) {
        throw new ApiError({
          kind: 'OFFLINE',
          code: 'REQUEST_CANCELLED',
          message: 'Request was cancelled.',
          cause: err,
        })
      }
      const isTimeout = timedOut || (err instanceof Error && err.name === 'AbortError')
      const apiErr = new ApiError({
        kind: 'OFFLINE',
        code: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_OFFLINE',
        message: isTimeout
          ? 'Request timed out. Check your internet connection and retry.'
          : 'Unable to reach Hindsight server. Check your internet connection.',
        cause: err,
      })
      logApiErrorDiagnostic({ method, baseUrl, path, error: apiErr })
      throw apiErr
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }

    let body: unknown = null
    const text = await response.text().catch(() => '')
    if (text.length > 0) {
      try {
        body = JSON.parse(text) as unknown
      } catch {
        body = null
      }
    }

    if (!response.ok) {
      const record = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : null
      const apiErr = classifyHttpError(
        response.status,
        path,
        response,
        record,
        body === null ? text : undefined,
      )
      logApiErrorDiagnostic({ method, baseUrl, path, error: apiErr, response })
      throw apiErr
    }

    return body as T
  }

  return {
    baseUrl,
    getHealth(): Promise<HealthResponse> {
      return request<HealthResponse>('/health', { method: 'GET' })
    },
    getTokenAudit(mint: string): Promise<TokenAuditResponse> {
      return request<TokenAuditResponse>(`/api/token/${encodeURIComponent(mint.trim())}/audit`, {
        method: 'GET',
      })
    },
    searchTokens(query: string): Promise<TokenSearchResponse> {
      return request<TokenSearchResponse>(`/api/tokens/search?q=${encodeURIComponent(query.trim())}`, {
        method: 'GET',
      })
    },
    getSolanaRadar(): Promise<RadarResponse> {
      return request<RadarResponse>('/api/radar/solana', { method: 'GET' })
    },
    getOpportunities(): Promise<OpportunitiesResponse> {
      return request<OpportunitiesResponse>('/api/opportunities', { method: 'GET' })
    },
    getWalletShield(address: string): Promise<WalletShieldResponse> {
      return request<WalletShieldResponse>(`/api/wallet/${encodeURIComponent(address.trim())}/shield`, {
        method: 'GET',
      })
    },
    getHindsightMirror(wallet: string): Promise<WalletMirrorResponse> {
      return request<WalletMirrorResponse>(`/api/hindsight/mirror/${encodeURIComponent(wallet.trim())}`, {
        method: 'GET',
      })
    },
    getHindsightDaily(): Promise<DailyChallengeResponse> {
      return request<DailyChallengeResponse>('/api/hindsight/daily', { method: 'GET' })
    },
    getHindsightEndless(cursor = 0, limit = 10): Promise<EndlessDeckResponse> {
      return request<EndlessDeckResponse>(
        `/api/hindsight/endless?cursor=${encodeURIComponent(String(Math.max(0, Math.floor(cursor))))}&limit=${encodeURIComponent(String(limit))}`,
        { method: 'GET' },
      )
    },
    checkTradeGuard(
      payload: TradeGuardRequest,
      opts?: { signal?: AbortSignal },
    ): Promise<TradeGuardResponse> {
      return request<TradeGuardResponse>('/api/trade/guard', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    buildTradeSwap(payload: TradeSwapRequest): Promise<TradeSwapResponse> {
      return request<TradeSwapResponse>('/api/trade/swap', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    requestSeekerNonce(): Promise<SeekerNonceResponse> {
      return request<SeekerNonceResponse>('/api/seeker/nonce', {
        method: 'POST',
      })
    },
    verifySeekerWallet(payload: SeekerVerifyRequest): Promise<SeekerVerifyResponse> {
      return request<SeekerVerifyResponse>('/api/seeker/verify', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    listAlerts(walletAddress: string, opts?: AlertAuthOptions): Promise<AlertsListResponse> {
      return request<AlertsListResponse>(`/api/alerts?wallet=${encodeURIComponent(walletAddress.trim())}`, {
        method: 'GET',
        headers: buildAlertHeaders(opts),
      })
    },
    createAlert(payload: CreateAlertRequest, opts?: AlertAuthOptions): Promise<CreateAlertResponse> {
      return request<CreateAlertResponse>('/api/alerts', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
      })
    },
    deleteAlert(id: string, walletAddress?: string, opts?: AlertAuthOptions): Promise<DeleteAlertResponse> {
      const query = walletAddress ? `?wallet=${encodeURIComponent(walletAddress.trim())}` : ''
      return request<DeleteAlertResponse>(`/api/alerts/${encodeURIComponent(id.trim())}${query}`, {
        method: 'DELETE',
        headers: buildAlertHeaders(opts),
      })
    },
    getTrackRecord(): Promise<TrackRecordResponse> {
      return request<TrackRecordResponse>('/api/predictions/track-record', { method: 'GET' })
    },
    recordPrediction(
      payload: RecordPredictionRequest & { entryId?: string },
    ): Promise<{ entry: PredictionLedgerEntry; trackRecord: TrackRecordResponse }> {
      return request<{ entry: PredictionLedgerEntry; trackRecord: TrackRecordResponse }>(
        '/api/predictions/record',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      )
    },
    registerPushToken(
      payload: RegisterPushTokenRequest,
      opts?: AlertAuthOptions,
    ): Promise<{ ok: true; walletAddress: string }> {
      return request<{ ok: true; walletAddress: string }>('/api/alerts/push-token', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
      })
    },
    startTrainSession(
      payload: TrainStartRequest = {},
      opts?: TrainRequestOptions,
    ): Promise<TrainStartResponse> {
      return request<TrainStartResponse>('/api/train/session/start', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    submitTrainPrediction(
      payload: TrainPredictRequest,
      opts?: TrainRequestOptions,
    ): Promise<TrainPredictResponse> {
      const headers: Record<string, string> = {
        ...(buildAlertHeaders(opts) ?? {}),
      }
      const reqId = payload.predictionRequestId?.trim()
      if (reqId) {
        headers['Idempotency-Key'] = reqId
      }
      return request<TrainPredictResponse>('/api/train/session/predict', {
        method: 'POST',
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    getTrainSessionStatus(
      payload: TrainSessionStatusRequest,
      opts?: TrainRequestOptions,
    ): Promise<TrainSessionStatusResponse> {
      return request<TrainSessionStatusResponse>('/api/train/session/status', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    fetchTrainSessionIndicators(
      payload: TrainSessionIndicatorsRequest,
      opts?: TrainRequestOptions,
    ): Promise<TrainSessionIndicatorsResponse> {
      return request<TrainSessionIndicatorsResponse>('/api/train/session/indicators', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    endTrainSession(
      payload: TrainEndRequest,
      opts?: TrainRequestOptions,
    ): Promise<TrainEndResponse> {
      return request<TrainEndResponse>('/api/train/session/end', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
        signal: opts?.signal,
      })
    },
    getTrainStats(ownerId: string, opts?: TrainRequestOptions): Promise<TrainStatsResponse> {
      return request<TrainStatsResponse>(
        `/api/train/stats?ownerId=${encodeURIComponent(ownerId.trim())}`,
        {
          method: 'GET',
          headers: buildAlertHeaders(opts),
          signal: opts?.signal,
        },
      )
    },
    listWidgetPins(
      walletAddress: string,
      opts?: AlertAuthOptions,
    ): Promise<WidgetPinsListResponse> {
      return request<WidgetPinsListResponse>(
        `/api/widget/pins?wallet=${encodeURIComponent(walletAddress.trim())}`,
        {
          method: 'GET',
          headers: buildAlertHeaders(opts),
        },
      )
    },
    pinCoinToWidgetApi(
      payload: WidgetPinUpsertRequest,
      opts?: AlertAuthOptions,
    ): Promise<WidgetPinUpsertResponse> {
      return request<WidgetPinUpsertResponse>('/api/widget/pins', {
        method: 'POST',
        headers: buildAlertHeaders(opts),
        body: JSON.stringify(payload),
      })
    },
    unpinCoinFromWidgetApi(
      mint: string,
      walletAddress: string,
      opts?: AlertAuthOptions,
    ): Promise<WidgetPinDeleteResponse> {
      return request<WidgetPinDeleteResponse>(
        `/api/widget/pins/${encodeURIComponent(mint.trim())}?wallet=${encodeURIComponent(walletAddress.trim())}`,
        {
          method: 'DELETE',
          headers: buildAlertHeaders(opts),
        },
      )
    },
  }
}

export const apiClient = createApiClient()
