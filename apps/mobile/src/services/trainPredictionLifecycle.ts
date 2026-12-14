import { isApiError } from '@/src/services/apiClient'
import type {
  TrainDataStatus,
  TrainDirection,
  TrainInputMethod,
  TrainPredictResponse,
  TrainSessionStatusResponse,
} from '@/src/services/trainTypes'

export type TrainLifecyclePhase =
  | 'IDLE'
  | 'READY'
  | 'SUBMITTING'
  | 'PENDING_RESOLUTION'
  | 'RESULT_RECEIVED'
  | 'NEXT_STEP_READY'

export type TrainPredictionSource = 'buttons' | 'swipe' | 'tilt' | 'keyboard'

export type TrainErrorCategory =
  | 'none'
  | 'idempotent_replay'
  | 'duplicate_step'
  | 'invalid_or_expired_token'
  | 'idempotency_conflict'
  | 'network_timeout'
  | 'network_offline'
  | 'session_expired'
  | 'auth_error'
  | 'server_error'
  | 'validation_error'
  | 'rate_limited'
  | 'unknown_error'

export type TrainTokenState =
  | 'none'
  | 'ready'
  | 'in_flight'
  | 'pending_resolution'
  | 'consumed'
  | 'rotated'
  | 'invalid'

export interface PendingPredictionRecord {
  predictionRequestId: string
  sessionId: string
  stepId: string
  stepSequence: number
  stepToken: string
  direction: TrainDirection
  source: TrainPredictionSource
  createdAtMs: number
  attempts: number
}

export interface TrainLifecycleLogEvent {
  sessionId: string | null
  stepId: string | null
  predictionRequestId: string | null
  tokenState: TrainTokenState
  outcome: string
  errorCategory: TrainErrorCategory
  phase: TrainLifecyclePhase
  source?: TrainPredictionSource
}

export interface TrainLifecycleSnapshot {
  phase: TrainLifecyclePhase
  sessionId: string | null
  stepId: string | null
  stepSequence: number
  currentStepToken: string | null
  pending: PendingPredictionRecord | null
  lastErrorCategory: TrainErrorCategory
}

export interface ClassifiedTrainPredictionError {
  category: TrainErrorCategory
  isAmbiguous: boolean
  isTokenConflict: boolean
  isSessionExpired: boolean
  isAuthError: boolean
}

let requestIdSeq = 0

/**
 * Generates a unique client-side predictionRequestId (idempotency key).
 * Never generates step tokens.
 */
export function generatePredictionRequestId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (typeof cryptoObj?.randomUUID === 'function') {
    return `pred_${cryptoObj.randomUUID()}`
  }
  requestIdSeq = (requestIdSeq + 1) % 1_000_000
  const rand = Math.floor(Math.random() * 0xffff_ffff)
    .toString(16)
    .padStart(8, '0')
  return `pred_${Date.now().toString(36)}_${requestIdSeq.toString(36)}_${rand}`
}

/**
 * Enforces exclusive input mode at the submission gate.
 * Keyboard shortcuts are permitted only when Button mode is active.
 */
export function isSourceAllowedForInputMethod(
  source: TrainPredictionSource,
  activeInputMethod: TrainInputMethod,
): boolean {
  switch (activeInputMethod) {
    case 'swipe':
      return source === 'swipe'
    case 'tilt':
      return source === 'tilt'
    case 'buttons':
      return source === 'buttons' || source === 'keyboard'
    default:
      return false
  }
}

/**
 * Differentiates prediction failure modes so timeout/network ambiguities
 * resolve idempotently without surfacing spurious duplicate-prediction errors.
 */
export function classifyTrainPredictionError(err: unknown): ClassifiedTrainPredictionError {
  if (!isApiError(err)) {
    return {
      category: 'unknown_error',
      isAmbiguous: false,
      isTokenConflict: false,
      isSessionExpired: false,
      isAuthError: false,
    }
  }

  switch (err.kind) {
    case 'OFFLINE':
      return {
        category: err.code === 'REQUEST_TIMEOUT' ? 'network_timeout' : 'network_offline',
        isAmbiguous: true,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'SERVER_ERROR':
    case 'UPSTREAM_API_ERROR':
      return {
        category: 'server_error',
        isAmbiguous: true,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'INVALID_STEP_TOKEN':
      return {
        category: 'invalid_or_expired_token',
        isAmbiguous: false,
        isTokenConflict: true,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'IDEMPOTENCY_CONFLICT':
      return {
        category: 'idempotency_conflict',
        isAmbiguous: false,
        isTokenConflict: true,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'DUPLICATE_PREDICTION':
      return {
        category: 'duplicate_step',
        isAmbiguous: false,
        isTokenConflict: true,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'SESSION_EXPIRED':
      return {
        category: 'session_expired',
        isAmbiguous: false,
        isTokenConflict: false,
        isSessionExpired: true,
        isAuthError: false,
      }
    case 'UNAUTHORIZED':
    case 'FORBIDDEN':
      return {
        category: 'auth_error',
        isAmbiguous: false,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: true,
      }
    case 'RATE_LIMITED':
      return {
        category: 'rate_limited',
        isAmbiguous: false,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: false,
      }
    case 'VALIDATION_ERROR':
      return {
        category: 'validation_error',
        isAmbiguous: false,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: false,
      }
    default:
      return {
        category: 'unknown_error',
        isAmbiguous: false,
        isTokenConflict: false,
        isSessionExpired: false,
        isAuthError: false,
      }
  }
}

/**
 * Structured lifecycle logger. Never logs alertToken, auth secrets, or raw step tokens.
 */
export function logTrainLifecycleEvent(event: TrainLifecycleLogEvent): void {
  console.info('[train:lifecycle]', {
    sessionId: event.sessionId,
    stepId: event.stepId,
    predictionRequestId: event.predictionRequestId,
    tokenState: event.tokenState,
    outcome: event.outcome,
    errorCategory: event.errorCategory,
    phase: event.phase,
    ...(event.source ? { source: event.source } : {}),
  })
}

export type BeginSubmissionFailureReason =
  | 'INPUT_MODE_MISMATCH'
  | 'NOT_READY'
  | 'SESSION_MISMATCH'
  | 'TOKEN_MISSING'
  | 'TOKEN_ALREADY_CONSUMED'

export type BeginSubmissionResult =
  | { ok: true; pending: PendingPredictionRecord }
  | { ok: false; reason: BeginSubmissionFailureReason }

/**
 * Deterministic synchronous state machine for Train predictions:
 *   IDLE / READY -> SUBMITTING -> RESULT_RECEIVED -> NEXT_STEP_READY -> READY
 *   (and SUBMITTING -> PENDING_RESOLUTION -> SUBMITTING/RESULT_RECEIVED on timeouts/offline).
 */
export class TrainPredictionLifecycleMachine {
  private phase: TrainLifecyclePhase = 'IDLE'
  private sessionId: string | null = null
  private stepId: string | null = null
  private stepSequence = 0
  private currentStepToken: string | null = null
  private consumedTokens = new Set<string>()
  private pending: PendingPredictionRecord | null = null
  private lastErrorCategory: TrainErrorCategory = 'none'
  private readonly onLog: (event: TrainLifecycleLogEvent) => void

  constructor(opts?: { onLog?: (event: TrainLifecycleLogEvent) => void }) {
    this.onLog = opts?.onLog ?? logTrainLifecycleEvent
  }

  public getSnapshot(): TrainLifecycleSnapshot {
    return {
      phase: this.phase,
      sessionId: this.sessionId,
      stepId: this.stepId,
      stepSequence: this.stepSequence,
      currentStepToken: this.currentStepToken,
      pending: this.pending ? { ...this.pending } : null,
      lastErrorCategory: this.lastErrorCategory,
    }
  }

  public isBusy(): boolean {
    return (
      this.phase === 'SUBMITTING' ||
      this.phase === 'PENDING_RESOLUTION' ||
      this.phase === 'RESULT_RECEIVED'
    )
  }

  public reset(): void {
    this.phase = 'IDLE'
    this.sessionId = null
    this.stepId = null
    this.stepSequence = 0
    this.currentStepToken = null
    this.consumedTokens.clear()
    this.pending = null
    this.lastErrorCategory = 'none'
  }

  public bindSession(params: {
    sessionId: string
    stepToken: string | null | undefined
    stepId?: string
    stepSequence?: number
    dataStatus: TrainDataStatus
    ended?: boolean
  }): void {
    if (this.sessionId !== params.sessionId) {
      this.consumedTokens.clear()
      this.pending = null
    }
    this.sessionId = params.sessionId
    this.stepSequence =
      typeof params.stepSequence === 'number' && Number.isFinite(params.stepSequence)
        ? params.stepSequence
        : 0
    this.stepId = params.stepId ?? `step-${this.stepSequence}`
    this.lastErrorCategory = 'none'

    const token = typeof params.stepToken === 'string' ? params.stepToken.trim() : ''
    if (
      params.dataStatus === 'ready' &&
      !params.ended &&
      token.length > 0 &&
      !this.consumedTokens.has(token)
    ) {
      this.currentStepToken = token
      this.phase = 'READY'
      this.emitLog('ready', 'session_bound', 'none')
    } else {
      this.currentStepToken = null
      this.phase = 'IDLE'
      this.emitLog('none', 'session_locked', 'none')
    }
  }

  public beginSubmission(params: {
    sessionId: string
    direction: TrainDirection
    source: TrainPredictionSource
    activeInputMethod: TrainInputMethod
  }): BeginSubmissionResult {
    if (!isSourceAllowedForInputMethod(params.source, params.activeInputMethod)) {
      return { ok: false, reason: 'INPUT_MODE_MISMATCH' }
    }
    if (this.phase !== 'READY') {
      return { ok: false, reason: 'NOT_READY' }
    }
    if (!this.sessionId || params.sessionId !== this.sessionId) {
      return { ok: false, reason: 'SESSION_MISMATCH' }
    }
    const token = this.currentStepToken?.trim() ?? ''
    if (!token) {
      return { ok: false, reason: 'TOKEN_MISSING' }
    }
    if (this.consumedTokens.has(token)) {
      return { ok: false, reason: 'TOKEN_ALREADY_CONSUMED' }
    }

    const record: PendingPredictionRecord = {
      predictionRequestId: generatePredictionRequestId(),
      sessionId: this.sessionId,
      stepId: this.stepId ?? `step-${this.stepSequence}`,
      stepSequence: this.stepSequence,
      stepToken: token,
      direction: params.direction,
      source: params.source,
      createdAtMs: Date.now(),
      attempts: 1,
    }
    this.pending = record
    this.phase = 'SUBMITTING'
    this.lastErrorCategory = 'none'
    this.emitLog('in_flight', 'submission_started', 'none', params.source)
    return { ok: true, pending: { ...record } }
  }

  public markPendingResolution(category: TrainErrorCategory): PendingPredictionRecord | null {
    if (!this.pending) {
      return null
    }
    this.phase = 'PENDING_RESOLUTION'
    this.lastErrorCategory = category
    this.emitLog('pending_resolution', 'awaiting_status_resolution', category, this.pending.source)
    return { ...this.pending }
  }

  public beginPendingRetry(expectedRequestId?: string): PendingPredictionRecord | null {
    if (this.phase !== 'PENDING_RESOLUTION' || !this.pending) {
      return null
    }
    if (expectedRequestId && this.pending.predictionRequestId !== expectedRequestId) {
      return null
    }
    this.pending = {
      ...this.pending,
      attempts: this.pending.attempts + 1,
    }
    this.phase = 'SUBMITTING'
    this.emitLog('in_flight', 'idempotent_retry_started', this.lastErrorCategory, this.pending.source)
    return { ...this.pending }
  }

  public completeWithResult(res: TrainPredictResponse): {
    applied: boolean
    unlocked: boolean
    nextStepToken: string | null
  } {
    if (!this.sessionId || res.sessionId !== this.sessionId) {
      return { applied: false, unlocked: false, nextStepToken: null }
    }

    const consumedToken = this.pending?.stepToken ?? this.currentStepToken
    const completedReqId = res.predictionRequestId ?? this.pending?.predictionRequestId ?? null
    const completedSource = this.pending?.source
    const currentStepId = this.stepId

    if (consumedToken) {
      this.consumedTokens.add(consumedToken)
    }

    this.phase = 'RESULT_RECEIVED'
    this.pending = null
    const isReplay = Boolean(res.idempotentReplay)
    this.lastErrorCategory = isReplay ? 'idempotent_replay' : 'none'
    this.onLog({
      sessionId: this.sessionId,
      stepId: res.stepId ?? currentStepId,
      predictionRequestId: completedReqId,
      tokenState: 'consumed',
      outcome: isReplay ? 'idempotent_replay_applied' : 'result_received',
      errorCategory: this.lastErrorCategory,
      phase: 'RESULT_RECEIVED',
      ...(completedSource ? { source: completedSource } : {}),
    })

    const nextSeq =
      typeof res.stepSequence === 'number' && Number.isFinite(res.stepSequence)
        ? res.stepSequence
        : this.stepSequence + 1
    this.stepSequence = nextSeq
    this.stepId = res.stepId ?? `step-${nextSeq}`

    const candidateNext = (res.nextStepToken ?? res.stepToken ?? '').trim()
    const validNext =
      res.dataStatus === 'ready' &&
      candidateNext.length > 0 &&
      !this.consumedTokens.has(candidateNext)

    if (validNext) {
      this.currentStepToken = candidateNext
      this.phase = 'NEXT_STEP_READY'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: completedReqId,
        tokenState: 'rotated',
        outcome: 'next_step_ready',
        errorCategory: 'none',
        phase: 'NEXT_STEP_READY',
      })
      this.phase = 'READY'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: completedReqId,
        tokenState: 'ready',
        outcome: 'unlocked_ready',
        errorCategory: 'none',
        phase: 'READY',
      })
      return { applied: true, unlocked: true, nextStepToken: candidateNext }
    }

    this.currentStepToken = null
    this.phase = 'IDLE'
    this.onLog({
      sessionId: this.sessionId,
      stepId: this.stepId,
      predictionRequestId: completedReqId,
      tokenState: 'none',
      outcome: 'locked_awaiting_ready',
      errorCategory: 'none',
      phase: 'IDLE',
    })
    return { applied: true, unlocked: false, nextStepToken: null }
  }

  public syncFromServerStatus(status: TrainSessionStatusResponse): {
    recovered: boolean
    ended: boolean
    nextStepToken: string | null
  } {
    if (!this.sessionId || status.sessionId !== this.sessionId) {
      return { recovered: false, ended: Boolean(status.ended), nextStepToken: null }
    }

    const reqId = this.pending?.predictionRequestId ?? null
    const serverToken = typeof status.stepToken === 'string' ? status.stepToken.trim() : ''

    if (this.pending?.stepToken && this.pending.stepToken !== serverToken) {
      this.consumedTokens.add(this.pending.stepToken)
    }
    if (this.currentStepToken && this.currentStepToken !== serverToken) {
      this.consumedTokens.add(this.currentStepToken)
    }

    this.pending = null
    this.stepId = status.stepId
    this.stepSequence = status.stepSequence

    const ended = Boolean(status.ended || !status.active)
    if (
      !ended &&
      status.dataStatus === 'ready' &&
      serverToken.length > 0 &&
      !this.consumedTokens.has(serverToken)
    ) {
      this.currentStepToken = serverToken
      this.phase = 'NEXT_STEP_READY'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: reqId,
        tokenState: 'rotated',
        outcome: 'status_synchronized',
        errorCategory: 'none',
        phase: 'NEXT_STEP_READY',
      })
      this.phase = 'READY'
      return { recovered: true, ended: false, nextStepToken: serverToken }
    }

    this.currentStepToken = null
    this.phase = 'IDLE'
    this.onLog({
      sessionId: this.sessionId,
      stepId: this.stepId,
      predictionRequestId: reqId,
      tokenState: 'invalid',
      outcome: ended ? 'session_ended_on_server' : 'status_not_ready',
      errorCategory: ended ? 'session_expired' : this.lastErrorCategory,
      phase: 'IDLE',
    })
    return { recovered: false, ended, nextStepToken: null }
  }

  public failDefinitive(
    category: TrainErrorCategory,
    opts?: { consumeToken?: boolean; lockSession?: boolean },
  ): void {
    const reqId = this.pending?.predictionRequestId ?? null
    const src = this.pending?.source
    const pendingToken = this.pending?.stepToken ?? this.currentStepToken
    if (opts?.consumeToken && pendingToken) {
      this.consumedTokens.add(pendingToken)
    }
    this.pending = null
    this.lastErrorCategory = category

    if (opts?.lockSession) {
      this.currentStepToken = null
      this.phase = 'IDLE'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: reqId,
        tokenState: opts?.consumeToken ? 'consumed' : 'invalid',
        outcome: 'failed_locked',
        errorCategory: category,
        phase: 'IDLE',
        ...(src ? { source: src } : {}),
      })
      return
    }

    const token = this.currentStepToken?.trim() ?? ''
    if (token.length > 0 && !this.consumedTokens.has(token)) {
      this.phase = 'READY'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: reqId,
        tokenState: 'ready',
        outcome: 'failed_token_preserved',
        errorCategory: category,
        phase: 'READY',
        ...(src ? { source: src } : {}),
      })
    } else {
      this.currentStepToken = null
      this.phase = 'IDLE'
      this.onLog({
        sessionId: this.sessionId,
        stepId: this.stepId,
        predictionRequestId: reqId,
        tokenState: 'consumed',
        outcome: 'failed_no_valid_token',
        errorCategory: category,
        phase: 'IDLE',
        ...(src ? { source: src } : {}),
      })
    }
  }

  private emitLog(
    tokenState: TrainTokenState,
    outcome: string,
    errorCategory: TrainErrorCategory,
    source?: TrainPredictionSource,
  ): void {
    this.onLog({
      sessionId: this.sessionId,
      stepId: this.stepId,
      predictionRequestId: this.pending?.predictionRequestId ?? null,
      tokenState,
      outcome,
      errorCategory,
      phase: this.phase,
      ...(source ? { source } : {}),
    })
  }
}
