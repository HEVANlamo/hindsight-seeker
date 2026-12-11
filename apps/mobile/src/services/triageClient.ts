import { getDefaultProxyUrl } from '@/src/services/apiClient'

export type TriageUrgency = 'EXIT_NOW' | 'TRIM_PROFIT' | 'WATCH_RISK' | 'HOLD'

export interface TriageHolding {
  mint: string
  symbol: string
  name: string | null
  imageUrl: string | null
  amount: number
  priceUsd: number | null
  valueUsd: number | null
  estimatedNetExitUsd: number | null
  exitSlippagePct: number | null
  urgency: TriageUrgency
  urgencyScore: number
  suggestedSellPct: number
  action: string | null
  actionLabel: string
  dropProb4hPct: number | null
  dropProb24hPct: number | null
  upsideProb24hPct: number | null
  safetyCapApplied: boolean
  riskScore: number | null
  tp1Usd: number | null
  slUsd: number | null
  reason: string
  auditAvailable: boolean
  blinkUrl: string
}

export interface WalletTriageResult {
  walletAddress: string
  resolvedFromSkr: string | null
  totalValueUsd: number
  atRiskValueUsd: number
  estimatedTotalNetExitUsd: number
  urgentCount: number
  headline: string
  holdings: TriageHolding[]
  warnings: string[]
  updatedAt: string
  cached: boolean
}

export interface FetchWalletTriageOptions {
  baseUrl?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * Typed error raised by portfolio triage requests with HTTP status and timeout metadata.
 */
export class TriageApiError extends Error {
  status?: number
  code?: string
  isTimeout?: boolean

  constructor(
    message: string,
    opts: { status?: number; code?: string; isTimeout?: boolean; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = 'TriageApiError'
    this.status = opts.status
    this.code = opts.code
    this.isTimeout = opts.isTimeout
  }
}

/**
 * Returns true when an error represents an intentional AbortController cancellation.
 */
export function isTriageAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/**
 * Maps triage API or network errors to concise, user-friendly copy.
 */
export function formatTriageErrorMessage(err: unknown, targetInput?: string): string {
  const rawMsg = err instanceof Error ? err.message : ''
  const isSkrTarget = Boolean(targetInput?.trim().toLowerCase().endsWith('.skr'))

  if (
    isSkrTarget &&
    ((err instanceof TriageApiError &&
      (err.status === 404 || err.code === 'SKR_DOMAIN_NOT_FOUND')) ||
      /unregistered|not found|unable to resolve.*\.skr|\b404\b/i.test(rawMsg))
  ) {
    return 'Domain not found — check spelling or paste a Solana wallet address.'
  }

  if (err instanceof TriageApiError && err.status === 400) {
    return 'Enter a valid Solana wallet address or .skr domain.'
  }

  if (err instanceof TriageApiError && err.status === 429) {
    return 'Portfolio scanner is busy right now. Try again in a moment.'
  }

  if (err instanceof TriageApiError && err.isTimeout) {
    return 'Portfolio scan timed out. Please retry.'
  }

  return rawMsg || 'Unable to scan wallet holdings.'
}

const URGENCY_RANK: Record<TriageUrgency, number> = {
  EXIT_NOW: 3,
  TRIM_PROFIT: 2,
  WATCH_RISK: 1,
  HOLD: 0,
}

const BASE58_WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const SKR_DOMAIN_RE = /^[a-z0-9][a-z0-9-_]{0,62}\.skr$/i

/**
 * Checks whether user input looks like a valid Solana Base58 address or `.skr` domain.
 */
export function looksLikeWalletOrSkrInput(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  return SKR_DOMAIN_RE.test(trimmed) || BASE58_WALLET_RE.test(trimmed)
}

/**
 * Maps an ensemble action or triage urgency bucket to a crisp trader-facing badge label.
 */
export function mapTriageActionLabel(
  action: string | null | undefined,
  urgency: TriageUrgency,
): string {
  switch (action) {
    case 'STOP_LOSS_RISK':
      return 'Exit Risk'
    case 'TAKE_PROFIT':
      return 'Take Profit'
    case 'SCALE_OUT':
      return 'Trim'
    case 'HOLD':
      return 'Hold'
    case 'WAIT_NO_EDGE':
      return 'Wait'
    default:
      break
  }

  switch (urgency) {
    case 'EXIT_NOW':
      return 'Exit Risk'
    case 'TRIM_PROFIT':
      return 'Trim'
    case 'WATCH_RISK':
      return 'Watch'
    case 'HOLD':
    default:
      return 'Hold'
  }
}

function toFiniteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null
}

function toNonNegativeFinite(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : null
}

function normalizeUrgency(rawUrgency: unknown, rawBucket: unknown): TriageUrgency {
  const candidate = typeof rawUrgency === 'string' ? rawUrgency : rawBucket
  if (
    candidate === 'EXIT_NOW' ||
    candidate === 'TRIM_PROFIT' ||
    candidate === 'WATCH_RISK' ||
    candidate === 'HOLD'
  ) {
    return candidate
  }
  return 'HOLD'
}

function normalizeHolding(raw: unknown): TriageHolding | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const mint = typeof r.mint === 'string' ? r.mint.trim() : ''
  if (!mint) return null

  const urgency = normalizeUrgency(r.urgency, r.triageBucket)
  const action = typeof r.action === 'string' && r.action.trim().length > 0 ? r.action.trim() : null
  const rawActionLabel =
    typeof r.actionLabel === 'string' && r.actionLabel.trim().length > 0
      ? r.actionLabel.trim()
      : null
  const actionLabel = rawActionLabel ?? mapTriageActionLabel(action, urgency)

  const symbol =
    typeof r.symbol === 'string' && r.symbol.trim().length > 0
      ? r.symbol.trim()
      : mint.slice(0, 6)
  const amount = toNonNegativeFinite(r.amount) ?? toNonNegativeFinite(r.balanceUi) ?? 0
  const priceUsd = toNonNegativeFinite(r.priceUsd)
  const valueUsd =
    toNonNegativeFinite(r.valueUsd) ??
    (priceUsd !== null && priceUsd > 0 ? Number((amount * priceUsd).toFixed(2)) : null)
  const exitSlippagePct =
    toFiniteNumber(r.exitSlippagePct) ?? toFiniteNumber(r.estimatedSlippagePct)
  const estimatedNetExitUsd = toNonNegativeFinite(r.estimatedNetExitUsd) ?? valueUsd

  const urgencyScoreRaw = toFiniteNumber(r.urgencyScore)
  const urgencyScore =
    urgencyScoreRaw !== null
      ? Math.max(0, Math.min(100, Math.round(urgencyScoreRaw)))
      : URGENCY_RANK[urgency] * 25

  const suggestedSellRaw = toNonNegativeFinite(r.suggestedSellPct)
  const suggestedSellPct =
    suggestedSellRaw !== null
      ? Math.min(100, Math.round(suggestedSellRaw))
      : urgency === 'EXIT_NOW'
        ? 100
        : urgency === 'TRIM_PROFIT'
          ? 50
          : 0

  return {
    mint,
    symbol,
    name: typeof r.name === 'string' && r.name.trim().length > 0 ? r.name.trim() : null,
    imageUrl:
      typeof r.imageUrl === 'string' && r.imageUrl.trim().length > 0 ? r.imageUrl.trim() : null,
    amount,
    priceUsd,
    valueUsd,
    estimatedNetExitUsd,
    exitSlippagePct,
    urgency,
    urgencyScore,
    suggestedSellPct,
    action,
    actionLabel,
    dropProb4hPct: toFiniteNumber(r.dropProb4hPct),
    dropProb24hPct: toFiniteNumber(r.dropProb24hPct),
    upsideProb24hPct: toFiniteNumber(r.upsideProb24hPct),
    safetyCapApplied: Boolean(r.safetyCapApplied),
    riskScore: toFiniteNumber(r.riskScore),
    tp1Usd: toNonNegativeFinite(r.tp1Usd),
    slUsd: toNonNegativeFinite(r.slUsd),
    reason:
      typeof r.reason === 'string' && r.reason.trim().length > 0
        ? r.reason.trim()
        : 'Review live exit quote before trading.',
    auditAvailable: typeof r.auditAvailable === 'boolean' ? r.auditAvailable : true,
    blinkUrl:
      typeof r.blinkUrl === 'string' && r.blinkUrl.trim().length > 0
        ? r.blinkUrl.trim()
        : `/api/actions/sell/${mint}`,
  }
}

/**
 * Normalizes proxy or shared triage payloads into a sorted `WalletTriageResult`.
 */
export function normalizeTriageResponse(
  raw: unknown,
  fallbackInput: string,
): WalletTriageResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawList = Array.isArray(obj.holdings)
    ? obj.holdings
    : Array.isArray(obj.items)
      ? obj.items
      : []

  const holdings = rawList
    .map(normalizeHolding)
    .filter((item): item is TriageHolding => item !== null)
    .sort((a, b) => {
      const rankDiff = URGENCY_RANK[b.urgency] - URGENCY_RANK[a.urgency]
      if (rankDiff !== 0) return rankDiff
      if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore
      const dropDiff = (b.dropProb24hPct ?? -1) - (a.dropProb24hPct ?? -1)
      if (dropDiff !== 0) return dropDiff
      return (b.valueUsd ?? 0) - (a.valueUsd ?? 0)
    })

  const computedTotal = Number(
    holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0).toFixed(2),
  )
  const urgentHoldings = holdings.filter(
    (h) => h.urgency === 'EXIT_NOW' || h.urgency === 'TRIM_PROFIT',
  )
  const computedAtRisk = Number(
    urgentHoldings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0).toFixed(2),
  )
  const computedNetExit = Number(
    holdings.reduce((sum, h) => sum + (h.estimatedNetExitUsd ?? h.valueUsd ?? 0), 0).toFixed(2),
  )

  const totalValueUsd = toNonNegativeFinite(obj.totalValueUsd) ?? computedTotal
  const atRiskValueUsd = toNonNegativeFinite(obj.atRiskValueUsd) ?? computedAtRisk
  const estimatedTotalNetExitUsd =
    toNonNegativeFinite(obj.estimatedTotalNetExitUsd) ?? computedNetExit
  const urgentCount = toNonNegativeFinite(obj.urgentCount) ?? urgentHoldings.length

  const walletAddress =
    typeof obj.walletAddress === 'string' && obj.walletAddress.trim().length > 0
      ? obj.walletAddress.trim()
      : fallbackInput.trim()

  const resolvedFromSkr =
    typeof obj.resolvedFromSkr === 'string' && obj.resolvedFromSkr.trim().length > 0
      ? obj.resolvedFromSkr.trim()
      : SKR_DOMAIN_RE.test(fallbackInput.trim())
        ? fallbackInput.trim()
        : null

  const headline =
    typeof obj.headline === 'string' && obj.headline.trim().length > 0
      ? obj.headline.trim()
      : urgentCount > 0
        ? `${urgentCount} position${urgentCount === 1 ? '' : 's'} flagged for exit or trim.`
        : holdings.length > 0
          ? `${holdings.length} position${holdings.length === 1 ? '' : 's'} scanned.`
          : 'No token bags above $5 found in this wallet.'

  const warnings = Array.isArray(obj.warnings)
    ? obj.warnings.filter((w): w is string => typeof w === 'string')
    : []

  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim().length > 0
      ? obj.updatedAt
      : typeof obj.evaluatedAt === 'string' && obj.evaluatedAt.trim().length > 0
        ? obj.evaluatedAt
        : new Date().toISOString()

  return {
    walletAddress,
    resolvedFromSkr,
    totalValueUsd,
    atRiskValueUsd,
    estimatedTotalNetExitUsd,
    urgentCount: Math.floor(urgentCount),
    headline,
    holdings,
    warnings,
    updatedAt,
    cached: Boolean(obj.cached),
  }
}

/**
 * Fetches portfolio exit triage for a Solana wallet address or `.skr` domain.
 */
export async function fetchWalletTriage(
  walletOrSkr: string,
  options: FetchWalletTriageOptions = {},
): Promise<WalletTriageResult> {
  const trimmed = walletOrSkr.trim()
  if (!trimmed) {
    throw new TriageApiError('Enter a Solana wallet address or .skr domain.', {
      status: 400,
      code: 'INVALID_WALLET',
    })
  }

  if (options.signal?.aborted) {
    throw Object.assign(new Error('Portfolio scan cancelled.'), { name: 'AbortError' })
  }

  const baseUrl = (options.baseUrl?.trim() || getDefaultProxyUrl()).replace(/\/+$/, '')
  const fetchFn: typeof fetch = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init))
  const timeoutMs =
    typeof options.timeoutMs === 'number' &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? options.timeoutMs
      : 15_000

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onExternalAbort = () => {
    controller.abort()
  }
  options.signal?.addEventListener('abort', onExternalAbort, { once: true })

  let response: Response
  try {
    response = await fetchFn(
      `${baseUrl}/api/wallet/${encodeURIComponent(trimmed)}/triage`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      },
    )
  } catch (err) {
    if (options.signal?.aborted && !timedOut) {
      throw Object.assign(new Error('Portfolio scan cancelled.'), {
        name: 'AbortError',
        cause: err,
      })
    }
    const isTimeout = timedOut || (err instanceof Error && err.name === 'AbortError')
    throw new TriageApiError(
      isTimeout
        ? 'Portfolio scan timed out. Please retry.'
        : 'Unable to reach Hindsight server for portfolio scan.',
      {
        code: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_OFFLINE',
        isTimeout,
        cause: err,
      },
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }

  const text = await response.text().catch(() => '')
  let parsed: unknown = null
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      parsed = null
    }
  }

  if (!response.ok) {
    const record =
      parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    const code = typeof record?.error === 'string' ? record.error : undefined
    const serverMsg =
      typeof record?.message === 'string' && record.message.trim().length > 0
        ? record.message.trim()
        : `Portfolio triage failed (HTTP ${response.status})`
    throw new TriageApiError(serverMsg, { status: response.status, code })
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new TriageApiError('Invalid portfolio triage response.')
  }

  return normalizeTriageResponse(parsed, trimmed)
}
