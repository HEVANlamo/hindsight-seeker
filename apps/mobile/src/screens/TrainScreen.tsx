import { Ionicons } from '@expo/vector-icons'
import type { DailyCandleOutcome } from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppState,
  type AppStateStatus,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { ErrorStateCard, type ErrorStateKind } from '@/src/components/ErrorStateCard'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { SpringPressable } from '@/src/components/SpringPressable'
import { TrainAdvancedDrawer } from '@/src/components/TrainAdvancedDrawer'
import {
  TrainCandlestickChart,
  type TrainPredictionFeedback,
} from '@/src/components/TrainCandlestickChart'
import { type TrainRequestOptions, apiClient, isApiError } from '@/src/services/apiClient'
import { getOrCreateGuestAlertCredentials } from '@/src/services/guestIdentity'
import {
  triggerRiskHaptic,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '@/src/services/haptics'
import { useTiltPredict } from '@/src/services/tiltSensor'
import {
  hasCustomIndicatorParams,
  resolveTrainIndicatorSnapshot,
} from '@/src/services/trainIndicators'
import {
  classifyTrainPredictionError,
  type PendingPredictionRecord,
  type TrainLifecyclePhase,
  TrainPredictionLifecycleMachine,
  type TrainPredictionSource,
} from '@/src/services/trainPredictionLifecycle'
import {
  DEFAULT_TRAIN_INDICATOR_CONFIG,
  DEFAULT_TRAIN_SETTINGS,
  loadLocalTrainBest,
  loadRecentTrainSegments,
  loadTrainIndicatorConfig,
  loadTrainSettings,
  saveLocalTrainBest,
  saveRecentTrainSegments,
  saveTrainIndicatorConfig,
  saveTrainSettings,
} from '@/src/services/trainStorage'
import type {
  TrainCustomIndicatorOverrides,
  TrainDirection,
  TrainEndResponse,
  TrainIndicatorConfig,
  TrainInputMethod,
  TrainMilestone,
  TrainPredictRequest,
  TrainPredictResponse,
  TrainSessionIndicatorsResponse,
  TrainSessionStatusResponse,
  TrainSettings,
  TrainStartResponse,
  TrainTimeframe,
} from '@/src/services/trainTypes'
import { useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface TrainScreenProps {
  isActive?: boolean
}

export type { TrainPredictionSource }

const TRAIN_TIMEFRAMES: readonly TrainTimeframe[] = ['5m', '15m', '1h', '1d']
const DEFAULT_MAX_PREDICTIONS_PER_ROUND = 6
const MAX_CUSTOM_INDICATOR_CACHE = 32

const INPUT_METHODS: readonly { id: TrainInputMethod; label: string; hint: string }[] = [
  { id: 'swipe', label: 'Swipe', hint: 'Swipe right for UP · Swipe left for DOWN' },
  { id: 'tilt', label: 'Tilt', hint: 'Tilt right for UP · Tilt left for DOWN' },
  { id: 'buttons', label: 'Button', hint: 'Tap UP or DOWN buttons' },
]

function getControlHintForMode(mode: TrainInputMethod): string {
  switch (mode) {
    case 'swipe':
      return 'Swipe right or left to predict.'
    case 'tilt':
      return 'Tilt right or left to predict.'
    case 'buttons':
      return 'Tap UP or DOWN to predict.'
  }
}

const TILT_SENSITIVITY_PRESETS: readonly { label: string; value: number }[] = [
  { label: 'High', value: 0.36 },
  { label: 'Normal', value: 0.48 },
  { label: 'Low', value: 0.6 },
]

const TILT_DEADZONE_PRESETS: readonly { label: string; value: number }[] = [
  { label: 'Tight', value: 0.1 },
  { label: 'Normal', value: 0.14 },
  { label: 'Wide', value: 0.2 },
]

const SKELETON_CANDLE_BARS: readonly { wickTop: number; wickH: number; bodyTop: number; bodyH: number; bull: boolean }[] = [
  { wickTop: 62, wickH: 42, bodyTop: 72, bodyH: 22, bull: true },
  { wickTop: 52, wickH: 46, bodyTop: 60, bodyH: 26, bull: true },
  { wickTop: 58, wickH: 38, bodyTop: 66, bodyH: 18, bull: false },
  { wickTop: 68, wickH: 44, bodyTop: 76, bodyH: 24, bull: false },
  { wickTop: 60, wickH: 40, bodyTop: 68, bodyH: 20, bull: true },
  { wickTop: 46, wickH: 48, bodyTop: 54, bodyH: 28, bull: true },
  { wickTop: 40, wickH: 42, bodyTop: 48, bodyH: 22, bull: true },
  { wickTop: 44, wickH: 36, bodyTop: 52, bodyH: 16, bull: false },
  { wickTop: 50, wickH: 44, bodyTop: 58, bodyH: 24, bull: true },
  { wickTop: 36, wickH: 46, bodyTop: 44, bodyH: 26, bull: true },
  { wickTop: 42, wickH: 40, bodyTop: 50, bodyH: 18, bull: false },
  { wickTop: 34, wickH: 48, bodyTop: 42, bodyH: 26, bull: true },
]

interface MappedTrainError {
  kind: ErrorStateKind
  title?: string
  message: string
  retryAfterSeconds?: number
}

interface MidSessionRecoveryState {
  type: 'expired' | 'duplicate' | 'offline' | 'error'
  message: string
  retryDirection?: TrainDirection
  pendingRequestId?: string
}

interface CustomOverridesEntry {
  key: string
  overrides: TrainCustomIndicatorOverrides
}

function mapApiErrorToTrainError(err: unknown, fallbackMessage: string): MappedTrainError {
  const message =
    err instanceof Error && err.message.trim().length > 0 ? err.message : fallbackMessage

  if (!isApiError(err)) {
    return { kind: 'server_error', message }
  }

  switch (err.kind) {
    case 'OFFLINE':
      return { kind: 'offline', message }
    case 'RATE_LIMITED':
      return { kind: 'rate_limited', message, retryAfterSeconds: err.retryAfterSeconds }
    case 'ROUTE_NOT_FOUND':
      return { kind: 'route_not_found', message }
    case 'UNAUTHORIZED':
      return { kind: 'unauthorized', title: 'Authentication required', message }
    case 'FORBIDDEN':
      return { kind: 'unauthorized', title: 'Authorization failed', message }
    case 'VALIDATION_ERROR':
      return { kind: 'validation_error', message }
    case 'NO_ELIGIBLE_DATA':
      return { kind: 'no_data', message }
    case 'UPSTREAM_API_ERROR':
      return err.code === 'COINGECKO_UPSTREAM_ERROR'
        ? { kind: 'upstream_error', message }
        : { kind: 'upstream_error', title: 'Service temporarily unavailable', message }
    case 'SERVER_ERROR':
      return { kind: 'server_error', message }
    case 'SESSION_EXPIRED':
      return { kind: 'session_expired', message }
    case 'RPC_UNAVAILABLE':
      return { kind: 'rpc_unavailable', message }
    default:
      return { kind: 'server_error', message }
  }
}

function buildMilestoneLabel(milestone: TrainMilestone): string {
  switch (milestone) {
    case 10:
      return '10 predictions — warm-up locked in!'
    case 25:
      return '25 predictions — sharp chart rhythm!'
    case 50:
      return '50 predictions — half-century streak!'
    case 100:
    default:
      return '100 predictions — relentless market focus!'
  }
}

function extractCustomOverrides(
  res: TrainSessionIndicatorsResponse | null | undefined,
): TrainCustomIndicatorOverrides | null {
  if (!res || typeof res !== 'object') return null
  if (res.customIndicators) return res.customIndicators
  const out: TrainCustomIndicatorOverrides = {}
  if (res.sma) out.sma = res.sma
  if (res.rsi) out.rsi = res.rsi
  if (res.atr) out.atr = res.atr
  if (res.bollinger) out.bollinger = res.bollinger
  if (res.volumeMa) out.volumeMa = res.volumeMa
  return Object.keys(out).length > 0 ? out : null
}

function buildCustomParamSignature(config: TrainIndicatorConfig): string {
  return [
    config.smaEnabled ? `sma:${config.smaPeriod}` : '',
    config.rsiEnabled ? `rsi:${config.rsiPeriod}` : '',
    config.atrEnabled ? `atr:${config.atrPeriod}` : '',
    config.bollingerEnabled
      ? `bb:${config.bollingerPeriod}:${config.bollingerStdDev}`
      : '',
    config.volumeMaEnabled ? `vma:${config.volumeMaPeriod}` : '',
    config.emaPeriods.length > 0 ? `ema:${config.emaPeriods.join(',')}` : '',
  ]
    .filter(Boolean)
    .join('|')
}

interface TrainSwipeSurfaceProps {
  enabled: boolean
  swipeTranslateX: SharedValue<number>
  onSwipe: (direction: TrainDirection) => void
  children: React.ReactNode
}

const TrainSwipeSurface = React.memo(function TrainSwipeSurface({
  enabled,
  swipeTranslateX,
  onSwipe,
  children,
}: TrainSwipeSurfaceProps) {
  const outerSwipeRef = useOuterSwipeRef()

  const chartSwipeGesture = useMemo(() => {
    let pan = Gesture.Pan()
      .enabled(enabled)
      .activeOffsetX([-14, 14])
      .failOffsetY([-22, 22])
      .onUpdate((event) => {
        'worklet'
        swipeTranslateX.set(Math.max(-90, Math.min(90, event.translationX * 0.45)))
      })
      .onEnd((event) => {
        'worklet'
        const swipedRight =
          event.translationX > 52 || (event.velocityX > 420 && event.translationX > 24)
        const swipedLeft =
          event.translationX < -52 || (event.velocityX < -420 && event.translationX < -24)
        swipeTranslateX.set(withSpring(0, { damping: 28, stiffness: 360, overshootClamping: true }))
        if (swipedRight) {
          scheduleOnRN(onSwipe, 'UP')
        } else if (swipedLeft) {
          scheduleOnRN(onSwipe, 'DOWN')
        }
      })

    if (outerSwipeRef) {
      pan = pan.blocksExternalGesture(outerSwipeRef)
    }
    return pan
  }, [enabled, onSwipe, outerSwipeRef, swipeTranslateX])

  const chartPanStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeTranslateX.get() }],
  }))

  return (
    <GestureDetector gesture={chartSwipeGesture}>
      <Animated.View style={chartPanStyle}>{children}</Animated.View>
    </GestureDetector>
  )
})

export function TrainScreen({ isActive = true }: TrainScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()

  const [ownerId, setOwnerId] = useState<string | null>(null)
  const [alertToken, setAlertToken] = useState<string | null>(null)
  const [settings, setSettings] = useState<TrainSettings>(DEFAULT_TRAIN_SETTINGS)
  const [indicatorConfig, setIndicatorConfig] = useState<TrainIndicatorConfig>(
    DEFAULT_TRAIN_INDICATOR_CONFIG,
  )
  const [prefsLoaded, setPrefsLoaded] = useState(false)

  const [session, setSession] = useState<TrainStartResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [errorTitle, setErrorTitle] = useState<string | undefined>(undefined)
  const [errorKind, setErrorKind] = useState<ErrorStateKind>('server_error')
  const [errorRetryAfterSeconds, setErrorRetryAfterSeconds] = useState<number | undefined>(
    undefined,
  )
  const [midSessionRecovery, setMidSessionRecovery] = useState<MidSessionRecoveryState | null>(null)
  const [lifecyclePhase, setLifecyclePhase] = useState<TrainLifecyclePhase>('IDLE')
  const [pendingPrediction, setPendingPrediction] = useState<PendingPredictionRecord | null>(null)
  const [activeInputMethod, setActiveInputMethod] = useState<TrainInputMethod>(
    DEFAULT_TRAIN_SETTINGS.inputMethod,
  )
  const [pendingInputMethod, setPendingInputMethod] = useState<TrainInputMethod | null>(null)
  const [appStateActive, setAppStateActive] = useState<boolean>(() =>
    AppState?.currentState ? AppState.currentState === 'active' : true,
  )

  const [feedback, setFeedback] = useState<TrainPredictionFeedback | null>(null)
  const [revealedTimestamp, setRevealedTimestamp] = useState<number | null>(null)
  const [milestoneBanner, setMilestoneBanner] = useState<string | null>(null)
  const [segmentBanner, setSegmentBanner] = useState<string | null>(null)

  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [summaryData, setSummaryData] = useState<TrainEndResponse | null>(null)
  const [localBest, setLocalBest] = useState({ personalBestScore: 0, personalBestCombo: 0 })
  const [customOverridesEntry, setCustomOverridesEntry] = useState<CustomOverridesEntry | null>(
    null,
  )

  const lifecycleRef = useRef<TrainPredictionLifecycleMachine>(new TrainPredictionLifecycleMachine())
  const resolvingRef = useRef(false)
  const sessionRef = useRef<TrainStartResponse | null>(null)
  const ownerIdRef = useRef<string | null>(ownerId)
  ownerIdRef.current = ownerId
  const settingsRef = useRef<TrainSettings>(settings)
  settingsRef.current = settings
  const localBestRef = useRef(localBest)
  localBestRef.current = localBest
  const midSessionRecoveryRef = useRef<MidSessionRecoveryState | null>(midSessionRecovery)
  midSessionRecoveryRef.current = midSessionRecovery
  const activeInputMethodRef = useRef<TrainInputMethod>(activeInputMethod)
  activeInputMethodRef.current = activeInputMethod
  const pendingInputMethodRef = useRef<TrainInputMethod | null>(pendingInputMethod)
  pendingInputMethodRef.current = pendingInputMethod
  const recentSegmentsRef = useRef<string[]>([])
  const feedbackSeqRef = useRef(0)
  const startSeqRef = useRef(0)
  const hasAttemptedAutoStartRef = useRef(false)
  const startAbortRef = useRef<AbortController | null>(null)
  const indicatorAbortRef = useRef<AbortController | null>(null)
  const customIndicatorCacheRef = useRef<Map<string, TrainCustomIndicatorOverrides>>(new Map())
  const swipeTranslateX = useSharedValue(0)
  const milestoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const segmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const syncLifecycleUi = useCallback(() => {
    const snap = lifecycleRef.current.getSnapshot()
    setLifecyclePhase(snap.phase)
    setPendingPrediction(snap.pending)
  }, [])

  const flushPendingInputMethod = useCallback(() => {
    const queued = pendingInputMethodRef.current
    if (queued && !lifecycleRef.current.isBusy()) {
      pendingInputMethodRef.current = null
      setPendingInputMethod(null)
      activeInputMethodRef.current = queued
      setActiveInputMethod(queued)
    }
  }, [])

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(() => {
    if (typeof AppState?.addEventListener !== 'function') {
      return
    }
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setAppStateActive(nextState === 'active')
    })
    return () => {
      sub?.remove?.()
    }
  }, [])

  // Resolve active user identity (connected wallet or guest ownerId)
  useEffect(() => {
    let cancelled = false
    const resolveIdentity = async () => {
      let resolvedId: string
      let resolvedAlertToken: string | null = null
      if (wallet.connected && wallet.account?.address) {
        resolvedId = String(wallet.account.address)
      } else {
        const creds = await getOrCreateGuestAlertCredentials()
        resolvedId = creds.ownerId
        resolvedAlertToken = creds.alertToken
      }
      if (cancelled) return
      const [loadedSettings, loadedIndicators, loadedBest, loadedRecentSegments] = await Promise.all(
        [
          loadTrainSettings(resolvedId),
          loadTrainIndicatorConfig(resolvedId),
          loadLocalTrainBest(resolvedId),
          loadRecentTrainSegments(resolvedId),
        ],
      )
      if (cancelled) return
      recentSegmentsRef.current = loadedRecentSegments
      hasAttemptedAutoStartRef.current = false
      lifecycleRef.current.reset()
      syncLifecycleUi()
      pendingInputMethodRef.current = null
      setPendingInputMethod(null)
      activeInputMethodRef.current = loadedSettings.inputMethod
      setActiveInputMethod(loadedSettings.inputMethod)
      setOwnerId(resolvedId)
      setAlertToken(resolvedAlertToken)
      setSettings(loadedSettings)
      setIndicatorConfig(loadedIndicators)
      setLocalBest(loadedBest)
      setPrefsLoaded(true)
    }
    void resolveIdentity()
    return () => {
      cancelled = true
    }
  }, [syncLifecycleUi, wallet.account?.address, wallet.connected])

  useEffect(() => {
    return () => {
      startAbortRef.current?.abort()
      indicatorAbortRef.current?.abort()
      if (milestoneTimerRef.current) clearTimeout(milestoneTimerRef.current)
      if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current)
    }
  }, [])

  const authOpts = useMemo<TrainRequestOptions | undefined>(
    () => (alertToken ? { alertToken } : undefined),
    [alertToken],
  )
  const authOptsRef = useRef<TrainRequestOptions | undefined>(authOpts)
  authOptsRef.current = authOpts

  const recordRecentSegment = useCallback((targetOwnerId: string, segmentId: string) => {
    const trimmed = segmentId.trim()
    if (!trimmed) return
    const next = [...recentSegmentsRef.current.filter((id) => id !== trimmed), trimmed].slice(-48)
    recentSegmentsRef.current = next
    void saveRecentTrainSegments(targetOwnerId, next)
  }, [])

  const showTransientSegmentBanner = useCallback((label: string) => {
    if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current)
    setSegmentBanner(label)
    segmentTimerRef.current = setTimeout(() => {
      setSegmentBanner(null)
    }, 2400)
  }, [])

  const showTransientMilestone = useCallback((milestone: TrainMilestone) => {
    if (milestoneTimerRef.current) clearTimeout(milestoneTimerRef.current)
    setMilestoneBanner(buildMilestoneLabel(milestone))
    milestoneTimerRef.current = setTimeout(() => {
      setMilestoneBanner(null)
    }, 2200)
  }, [])

  const startNewSession = useCallback(
    async (
      timeframeOverride?: TrainTimeframe,
      extraExclude?: string,
      opts?: { clearExisting?: boolean },
    ) => {
      if (!ownerId) return
      if (typeof apiClient.startTrainSession !== 'function') {
        setLoading(false)
        return
      }
      startAbortRef.current?.abort()
      indicatorAbortRef.current?.abort()
      const controller = new AbortController()
      startAbortRef.current = controller

      const seq = startSeqRef.current + 1
      startSeqRef.current = seq
      if (opts?.clearExisting) {
        sessionRef.current = null
        setSession(null)
      }
      setLoading(true)
      setErrorMessage(null)
      setErrorTitle(undefined)
      setErrorRetryAfterSeconds(undefined)
      setMidSessionRecovery(null)
      setFeedback(null)
      setRevealedTimestamp(null)
      setCustomOverridesEntry(null)
      swipeTranslateX.set(0)
      resolvingRef.current = false
      lifecycleRef.current.reset()
      syncLifecycleUi()
      flushPendingInputMethod()

      const tf = timeframeOverride ?? settings.timeframe
      const excludes = extraExclude
        ? Array.from(new Set([...recentSegmentsRef.current, extraExclude])).slice(-24)
        : recentSegmentsRef.current.slice(-24)

      try {
        const payload = {
          ownerId,
          timeframe: tf,
          excludeSegmentIds: excludes,
        }
        const reqOpts: TrainRequestOptions = {
          ...(authOpts ?? {}),
          signal: controller.signal,
        }
        const res = await apiClient.startTrainSession(payload, reqOpts)
        if (startSeqRef.current !== seq || controller.signal.aborted) return
        sessionRef.current = res
        setSession(res)
        lifecycleRef.current.bindSession({
          sessionId: res.sessionId,
          stepToken: res.stepToken,
          stepId: res.stepId,
          stepSequence: res.stepSequence,
          dataStatus: res.dataStatus,
        })
        syncLifecycleUi()
        flushPendingInputMethod()
        if (res.segmentId) {
          recordRecentSegment(ownerId, res.segmentId)
        }
        if (res.segmentTransition) {
          showTransientSegmentBanner(`New coin: $${res.asset.symbol} · ${res.timeframe.toUpperCase()}`)
        }
      } catch (err) {
        if (
          startSeqRef.current !== seq ||
          controller.signal.aborted ||
          (isApiError(err) && err.code === 'REQUEST_CANCELLED')
        ) {
          return
        }
        lifecycleRef.current.reset()
        syncLifecycleUi()
        const mapped = mapApiErrorToTrainError(err, 'Unable to start Train session.')
        setErrorKind(mapped.kind)
        setErrorTitle(mapped.title)
        setErrorRetryAfterSeconds(mapped.retryAfterSeconds)
        setErrorMessage(mapped.message)
      } finally {
        if (startSeqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [
      authOpts,
      flushPendingInputMethod,
      ownerId,
      recordRecentSegment,
      settings.timeframe,
      showTransientSegmentBanner,
      swipeTranslateX,
      syncLifecycleUi,
    ],
  )

  useEffect(() => {
    if (
      !isActive ||
      !prefsLoaded ||
      !ownerId ||
      session ||
      errorMessage ||
      hasAttemptedAutoStartRef.current
    ) {
      return
    }
    hasAttemptedAutoStartRef.current = true
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void startNewSession()
      }
    })
    return () => {
      cancelled = true
    }
  }, [errorMessage, isActive, ownerId, prefsLoaded, session, startNewSession])

  const handleUpdateSettings = useCallback(
    (next: TrainSettings) => {
      setSettings(next)
      if (ownerId) {
        void saveTrainSettings(ownerId, next)
      }
    },
    [ownerId],
  )

  const handleSelectInputMethod = useCallback(
    (method: TrainInputMethod) => {
      const nextSettings: TrainSettings = { ...settingsRef.current, inputMethod: method }
      handleUpdateSettings(nextSettings)
      if (lifecycleRef.current.isBusy()) {
        pendingInputMethodRef.current = method
        setPendingInputMethod(method)
        return
      }
      pendingInputMethodRef.current = null
      setPendingInputMethod(null)
      activeInputMethodRef.current = method
      setActiveInputMethod(method)
    },
    [handleUpdateSettings],
  )

  const handleUpdateIndicators = useCallback(
    (next: TrainIndicatorConfig) => {
      setIndicatorConfig(next)
      if (ownerId) {
        void saveTrainIndicatorConfig(ownerId, next)
      }
    },
    [ownerId],
  )

  // Optional background fetch for custom non-default indicator parameters
  const customParamSignature = useMemo(
    () => (hasCustomIndicatorParams(indicatorConfig) ? buildCustomParamSignature(indicatorConfig) : ''),
    [indicatorConfig],
  )
  const lastVisibleTs =
    session && session.visibleCandles.length > 0
      ? session.visibleCandles[session.visibleCandles.length - 1]?.timestamp ?? 0
      : 0
  const activeCustomKey =
    session && customParamSignature
      ? `${session.sessionId}:${session.segmentId}:${session.visibleCandles.length}:${lastVisibleTs}:${customParamSignature}`
      : ''

  useEffect(() => {
    if (
      !activeCustomKey ||
      !session ||
      session.dataStatus !== 'ready' ||
      typeof apiClient.fetchTrainSessionIndicators !== 'function'
    ) {
      return
    }
    const cached = customIndicatorCacheRef.current.get(activeCustomKey)
    if (cached) {
      setCustomOverridesEntry({ key: activeCustomKey, overrides: cached })
      return
    }

    indicatorAbortRef.current?.abort()
    const controller = new AbortController()
    indicatorAbortRef.current = controller
    const targetKey = activeCustomKey

    void apiClient
      .fetchTrainSessionIndicators(
        {
          sessionId: session.sessionId,
          ownerId: ownerId ?? undefined,
          smaPeriod: indicatorConfig.smaEnabled ? indicatorConfig.smaPeriod : undefined,
          rsiPeriod: indicatorConfig.rsiEnabled ? indicatorConfig.rsiPeriod : undefined,
          atrPeriod: indicatorConfig.atrEnabled ? indicatorConfig.atrPeriod : undefined,
          bollingerPeriod: indicatorConfig.bollingerEnabled
            ? indicatorConfig.bollingerPeriod
            : undefined,
          bollingerStdDev: indicatorConfig.bollingerEnabled
            ? indicatorConfig.bollingerStdDev
            : undefined,
          volumeMaPeriod: indicatorConfig.volumeMaEnabled
            ? indicatorConfig.volumeMaPeriod
            : undefined,
          emaPeriods: indicatorConfig.emaPeriods.length > 0 ? indicatorConfig.emaPeriods : undefined,
        },
        { ...(authOpts ?? {}), signal: controller.signal },
      )
      .then((res) => {
        if (controller.signal.aborted) return
        const overrides = extractCustomOverrides(res)
        if (!overrides) return
        const cache = customIndicatorCacheRef.current
        if (cache.size >= MAX_CUSTOM_INDICATOR_CACHE) {
          const oldest = cache.keys().next().value
          if (oldest !== undefined) cache.delete(oldest)
        }
        cache.set(targetKey, overrides)
        setCustomOverridesEntry({ key: targetKey, overrides })
      })
      .catch(() => {
        // Silent fallback: resolveTrainIndicatorSnapshot falls back to bounded client memo cache.
      })

    return () => {
      controller.abort()
    }
  }, [
    activeCustomKey,
    authOpts,
    indicatorConfig.atrEnabled,
    indicatorConfig.atrPeriod,
    indicatorConfig.bollingerEnabled,
    indicatorConfig.bollingerPeriod,
    indicatorConfig.bollingerStdDev,
    indicatorConfig.emaPeriods,
    indicatorConfig.rsiEnabled,
    indicatorConfig.rsiPeriod,
    indicatorConfig.smaEnabled,
    indicatorConfig.smaPeriod,
    indicatorConfig.volumeMaEnabled,
    indicatorConfig.volumeMaPeriod,
    ownerId,
    session,
  ])

  const activeCustomOverrides =
    customOverridesEntry && customOverridesEntry.key === activeCustomKey
      ? customOverridesEntry.overrides
      : null

  // Single shared indicator snapshot consumed by both chart & drawer (zero recalculation)
  const indicatorSnapshot = useMemo(
    () =>
      session
        ? resolveTrainIndicatorSnapshot({
            candles: session.visibleCandles,
            config: indicatorConfig,
            asset: session.asset,
            precomputedIndicators: session.precomputedIndicators,
            customOverrides: activeCustomOverrides,
            cacheKey: `${session.sessionId}:${session.segmentId}`,
          })
        : null,
    [activeCustomOverrides, indicatorConfig, session],
  )

  const applyPredictionResult = useCallback(
    (res: TrainPredictResponse, baseSession: TrainStartResponse) => {
      // Ignore stale prediction response if user restarted or switched timeframes mid-flight
      if (
        sessionRef.current &&
        sessionRef.current.sessionId !== res.sessionId &&
        sessionRef.current.sessionId !== baseSession.sessionId
      ) {
        return
      }

      const completion = lifecycleRef.current.completeWithResult(res)
      if (!completion.applied) {
        return
      }

      const isCoinTransition = Boolean(res.roundCompleted || res.segmentTransition)

      feedbackSeqRef.current += 1
      setFeedback({
        id: feedbackSeqRef.current,
        correct: res.correct,
        pointsAwarded: res.pointsAwarded,
        movePct: res.movePct,
        multiplier: res.stats.multiplier,
        actualDirection: res.actualDirection,
      })

      if (isCoinTransition) {
        // Reset ONLY round-specific state when moving to the next coin
        setRevealedTimestamp(null)
        swipeTranslateX.set(0)
        setCustomOverridesEntry(null)
      } else {
        setRevealedTimestamp(res.revealedCandle?.timestamp ?? null)
      }

      if (settingsRef.current.hapticsEnabled) {
        if (res.correct) {
          void triggerSuccessHaptic()
        } else {
          void triggerRiskHaptic('WARN')
        }
      }

      if (res.milestoneReached) {
        showTransientMilestone(res.milestoneReached)
      }

      const activeOwnerId = ownerIdRef.current
      if (isCoinTransition) {
        if (res.segmentId && activeOwnerId) {
          recordRecentSegment(activeOwnerId, res.segmentId)
        }
        const maxRound =
          res.maxPredictionsPerRound ??
          baseSession.maxPredictionsPerRound ??
          DEFAULT_MAX_PREDICTIONS_PER_ROUND
        if (res.roundCompleted && res.previousAsset) {
          showTransientSegmentBanner(
            `Completed $${res.previousAsset.symbol} (${maxRound}/${maxRound}) → Next: $${res.asset.symbol}`,
          )
        } else if (res.roundCompleted) {
          showTransientSegmentBanner(
            `Round #${res.roundsCompleted ?? baseSession.roundNumber ?? 1} complete → Next: $${res.asset.symbol}`,
          )
        } else {
          showTransientSegmentBanner(
            `Next coin: $${res.asset.symbol} · ${res.timeframe.toUpperCase()}`,
          )
        }
      }

      const prevRound = baseSession.roundNumber ?? 1
      const prevPredsInRound = baseSession.predictionsInRound ?? 0
      const maxPerRound =
        res.maxPredictionsPerRound ??
        baseSession.maxPredictionsPerRound ??
        DEFAULT_MAX_PREDICTIONS_PER_ROUND
      const derivedRoundNumber =
        res.roundNumber ?? (isCoinTransition ? prevRound + 1 : prevRound)
      const derivedPredsInRound =
        res.predictionsInRound ??
        (isCoinTransition ? 0 : Math.min(maxPerRound, prevPredsInRound + 1))
      const derivedRoundsCompleted =
        res.roundsCompleted ??
        (isCoinTransition
          ? (baseSession.roundsCompleted ?? 0) + 1
          : (baseSession.roundsCompleted ?? 0))

      const nextSessionState: TrainStartResponse = {
        ...baseSession,
        sessionId: res.sessionId,
        stepToken: completion.nextStepToken ?? '',
        stepId: res.stepId ?? baseSession.stepId,
        stepSequence: res.stepSequence ?? baseSession.stepSequence,
        segmentId: res.segmentId,
        asset: res.asset,
        timeframe: res.timeframe,
        visibleCandles: res.visibleCandles,
        remainingInSegment: res.remainingInSegment,
        stats: res.stats,
        segmentTransition: res.segmentTransition,
        dataStatus: res.dataStatus,
        updatedAt: res.updatedAt,
        roundNumber: derivedRoundNumber,
        predictionsInRound: derivedPredsInRound,
        maxPredictionsPerRound: maxPerRound,
        remainingInRound:
          res.remainingInRound ?? Math.max(0, maxPerRound - derivedPredsInRound),
        roundsCompleted: derivedRoundsCompleted,
        nextRoundPreloaded: res.nextRoundPreloaded ?? baseSession.nextRoundPreloaded,
        precomputedIndicators: res.precomputedIndicators,
      }

      sessionRef.current = nextSessionState
      setSession(nextSessionState)
      setErrorMessage(null)
      setMidSessionRecovery(null)
      syncLifecycleUi()
      flushPendingInputMethod()

      const currentBest = localBestRef.current
      const bestScore = Math.max(
        currentBest.personalBestScore,
        res.stats.personalBestScore,
        res.stats.score,
      )
      const bestCombo = Math.max(
        currentBest.personalBestCombo,
        res.stats.personalBestCombo,
        res.stats.bestCombo,
      )
      if (
        bestScore > currentBest.personalBestScore ||
        bestCombo > currentBest.personalBestCombo
      ) {
        const nextBest = { personalBestScore: bestScore, personalBestCombo: bestCombo }
        setLocalBest(nextBest)
        if (activeOwnerId) {
          void saveLocalTrainBest(activeOwnerId, nextBest)
        }
      }
    },
    [
      flushPendingInputMethod,
      recordRecentSegment,
      showTransientMilestone,
      showTransientSegmentBanner,
      swipeTranslateX,
      syncLifecycleUi,
    ],
  )

  const applyServerStatusSync = useCallback(
    (status: TrainSessionStatusResponse, baseSession: TrainStartResponse) => {
      if (
        sessionRef.current &&
        sessionRef.current.sessionId !== status.sessionId &&
        sessionRef.current.sessionId !== baseSession.sessionId
      ) {
        return { recovered: false, ended: Boolean(status.ended), nextStepToken: null }
      }

      const syncedSession: TrainStartResponse = {
        ...baseSession,
        sessionId: status.sessionId,
        stepToken: status.stepToken ?? '',
        stepId: status.stepId,
        stepSequence: status.stepSequence,
        segmentId: status.segmentId,
        asset: status.asset,
        timeframe: status.timeframe,
        visibleCandles: status.visibleCandles,
        remainingInSegment: status.remainingInSegment,
        roundNumber: status.roundNumber,
        predictionsInRound: status.predictionsInRound,
        maxPredictionsPerRound: status.maxPredictionsPerRound,
        remainingInRound: status.remainingInRound,
        roundsCompleted: status.roundsCompleted,
        nextRoundPreloaded: status.nextRoundPreloaded,
        precomputedIndicators: status.precomputedIndicators ?? baseSession.precomputedIndicators,
        stats: status.stats,
        dataStatus: status.dataStatus,
        updatedAt: status.updatedAt,
      }

      sessionRef.current = syncedSession
      setSession(syncedSession)
      const result = lifecycleRef.current.syncFromServerStatus(status)
      syncLifecycleUi()
      flushPendingInputMethod()
      return result
    },
    [flushPendingInputMethod, syncLifecycleUi],
  )

  const resolvePendingPrediction = useCallback(
    async ({ auto }: { auto: boolean }) => {
      if (resolvingRef.current) return
      const pending = lifecycleRef.current.getSnapshot().pending
      const currentSession = sessionRef.current
      const activeOwnerId = ownerIdRef.current
      if (!pending || !currentSession || !activeOwnerId) {
        return
      }

      resolvingRef.current = true
      try {
        if (typeof apiClient.getTrainSessionStatus !== 'function') {
          const retried = lifecycleRef.current.beginPendingRetry(pending.predictionRequestId)
          if (!retried || typeof apiClient.submitTrainPrediction !== 'function') return
          syncLifecycleUi()
          const retryPayload: TrainPredictRequest = {
            sessionId: retried.sessionId,
            stepToken: retried.stepToken,
            direction: retried.direction,
            ownerId: activeOwnerId,
            predictionRequestId: retried.predictionRequestId,
          }
          const res = authOptsRef.current
            ? await apiClient.submitTrainPrediction(retryPayload, authOptsRef.current)
            : await apiClient.submitTrainPrediction(retryPayload)
          applyPredictionResult(res, currentSession)
          return
        }

        const status = await apiClient.getTrainSessionStatus(
          {
            sessionId: pending.sessionId,
            ownerId: activeOwnerId,
            predictionRequestId: pending.predictionRequestId,
          },
          authOptsRef.current,
        )

        if (sessionRef.current && sessionRef.current.sessionId !== pending.sessionId) {
          return
        }

        if (status.requestStatus === 'completed' && status.predictionResult) {
          applyPredictionResult(status.predictionResult, currentSession)
          return
        }

        if (status.ended || !status.active) {
          applyServerStatusSync(status, currentSession)
          setMidSessionRecovery({
            type: 'expired',
            message: 'Your Train session expired. Start a fresh session to continue.',
          })
          setErrorMessage(null)
          return
        }

        if (
          status.requestStatus === 'not_found' &&
          status.stepToken === pending.stepToken &&
          status.dataStatus === 'ready'
        ) {
          const retried = lifecycleRef.current.beginPendingRetry(pending.predictionRequestId)
          if (!retried) return
          syncLifecycleUi()
          setErrorMessage(null)
          setMidSessionRecovery(null)
          const retryPayload: TrainPredictRequest = {
            sessionId: retried.sessionId,
            stepToken: retried.stepToken,
            direction: retried.direction,
            ownerId: activeOwnerId,
            predictionRequestId: retried.predictionRequestId,
          }
          const res = authOptsRef.current
            ? await apiClient.submitTrainPrediction(retryPayload, authOptsRef.current)
            : await apiClient.submitTrainPrediction(retryPayload)
          applyPredictionResult(res, currentSession)
          return
        }

        // Backend advanced past pending.stepToken or is not ready — safely synchronize without re-submitting stale token
        applyServerStatusSync(status, currentSession)
        setErrorMessage(null)
        setMidSessionRecovery(null)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to resolve prediction status.'
        const classified = classifyTrainPredictionError(err)

        if (classified.isSessionExpired) {
          lifecycleRef.current.failDefinitive('session_expired', { lockSession: true })
          syncLifecycleUi()
          setMidSessionRecovery({
            type: 'expired',
            message: msg || 'Your Train session expired. Start a fresh session to continue.',
          })
          setErrorMessage(null)
          flushPendingInputMethod()
          return
        }

        if (classified.isTokenConflict) {
          lifecycleRef.current.failDefinitive(classified.category, {
            consumeToken: true,
            lockSession: true,
          })
          syncLifecycleUi()
          setMidSessionRecovery({
            type: 'duplicate',
            message: msg || 'Prediction step already processed or out of sync.',
          })
          setErrorMessage(msg || 'Prediction step already processed or out of sync.')
          flushPendingInputMethod()
          return
        }

        if (classified.isAmbiguous) {
          lifecycleRef.current.markPendingResolution(classified.category)
          syncLifecycleUi()
          const offlineMsg = auto
            ? 'Prediction status pending — tap Retry'
            : 'Connection lost — tap Retry'
          setMidSessionRecovery({
            type: 'offline',
            message: offlineMsg,
            pendingRequestId: pending.predictionRequestId,
          })
          setErrorMessage(offlineMsg)
          return
        }

        lifecycleRef.current.failDefinitive(classified.category, {
          consumeToken: false,
          lockSession: false,
        })
        syncLifecycleUi()
        setMidSessionRecovery({
          type: 'error',
          message: msg,
        })
        setErrorMessage(msg)
        flushPendingInputMethod()
      } finally {
        resolvingRef.current = false
      }
    },
    [applyPredictionResult, applyServerStatusSync, flushPendingInputMethod, syncLifecycleUi],
  )

  const submitPrediction = useCallback(
    async (direction: TrainDirection, source: TrainPredictionSource = 'buttons') => {
      const currentSession = sessionRef.current
      const activeOwnerId = ownerIdRef.current
      if (!currentSession || !activeOwnerId || currentSession.dataStatus !== 'ready') {
        return
      }
      if (midSessionRecoveryRef.current?.type === 'expired') {
        return
      }
      if (typeof apiClient.submitTrainPrediction !== 'function') {
        return
      }

      const started = lifecycleRef.current.beginSubmission({
        sessionId: currentSession.sessionId,
        direction,
        source,
        activeInputMethod: activeInputMethodRef.current,
      })
      if (!started.ok) {
        return
      }

      const { pending } = started
      syncLifecycleUi()
      setErrorMessage(null)
      setMidSessionRecovery(null)

      try {
        const payload: TrainPredictRequest = {
          sessionId: pending.sessionId,
          stepToken: pending.stepToken,
          direction: pending.direction,
          ownerId: activeOwnerId,
          predictionRequestId: pending.predictionRequestId,
        }
        const res = authOptsRef.current
          ? await apiClient.submitTrainPrediction(payload, authOptsRef.current)
          : await apiClient.submitTrainPrediction(payload)

        applyPredictionResult(res, currentSession)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to submit prediction.'
        const classified = classifyTrainPredictionError(err)

        if (classified.isSessionExpired) {
          lifecycleRef.current.failDefinitive('session_expired', { lockSession: true })
          syncLifecycleUi()
          setMidSessionRecovery({
            type: 'expired',
            message: msg || 'Your Train session expired. Start a fresh session to continue.',
          })
          flushPendingInputMethod()
          return
        }

        if (classified.isAmbiguous) {
          lifecycleRef.current.markPendingResolution(classified.category)
          syncLifecycleUi()
          if (classified.category === 'network_timeout' || classified.category === 'server_error') {
            await resolvePendingPrediction({ auto: true })
          } else {
            setMidSessionRecovery({
              type: 'offline',
              message: 'Connection lost — tap Retry',
              pendingRequestId: pending.predictionRequestId,
            })
            setErrorMessage('Connection lost — tap Retry')
          }
          return
        }

        if (classified.isTokenConflict) {
          if (typeof apiClient.getTrainSessionStatus === 'function') {
            try {
              const status = await apiClient.getTrainSessionStatus(
                {
                  sessionId: pending.sessionId,
                  ownerId: activeOwnerId,
                  predictionRequestId: pending.predictionRequestId,
                },
                authOptsRef.current,
              )
              if (status.requestStatus === 'completed' && status.predictionResult) {
                applyPredictionResult(status.predictionResult, currentSession)
                return
              }
              if (
                status.active &&
                !status.ended &&
                status.stepToken &&
                status.stepToken !== pending.stepToken &&
                status.dataStatus === 'ready'
              ) {
                applyServerStatusSync(status, currentSession)
                setMidSessionRecovery(null)
                setErrorMessage(null)
                return
              }
            } catch {
              // Fall through to definitive token conflict UI
            }
          }
          lifecycleRef.current.failDefinitive(classified.category, {
            consumeToken: true,
            lockSession: true,
          })
          syncLifecycleUi()
          setMidSessionRecovery({
            type: 'duplicate',
            message: msg || 'Prediction step already processed or out of sync.',
          })
          setErrorMessage(msg || 'Prediction step already processed or out of sync.')
          flushPendingInputMethod()
          return
        }

        lifecycleRef.current.failDefinitive(classified.category, {
          consumeToken: false,
          lockSession: false,
        })
        syncLifecycleUi()
        setMidSessionRecovery({
          type: 'error',
          message: msg,
          retryDirection: direction,
        })
        setErrorMessage(msg)
        flushPendingInputMethod()
      }
    },
    [
      applyPredictionResult,
      applyServerStatusSync,
      flushPendingInputMethod,
      resolvePendingPrediction,
      syncLifecycleUi,
    ],
  )

  const submitPredictionRef = useRef(submitPrediction)
  useEffect(() => {
    submitPredictionRef.current = submitPrediction
  }, [submitPrediction])

  const handleTiltCommit = useCallback((pick: DailyCandleOutcome) => {
    if (activeInputMethodRef.current !== 'tilt') {
      return
    }
    void submitPredictionRef.current(pick === 'PUMP' ? 'UP' : 'DOWN', 'tilt')
  }, [])

  const isPredictionLocked =
    lifecyclePhase !== 'READY' || !session || session.dataStatus !== 'ready'

  // Strict listener isolation: Tilt sensor runs ONLY when Tilt is the active exclusive mode.
  const tiltActive =
    activeInputMethod === 'tilt' &&
    isActive &&
    appStateActive &&
    !advancedOpen &&
    !settingsOpen &&
    !summaryOpen &&
    midSessionRecovery?.type !== 'expired' &&
    session?.dataStatus === 'ready'

  const tilt = useTiltPredict({
    enabled: tiltActive,
    locked: isPredictionLocked,
    onCommit: handleTiltCommit,
    sensitivityThreshold: settings.tiltSensitivity,
    deadzone: settings.tiltDeadzone,
    calibrateOnStart: true,
  })

  // Desktop keyboard support (ArrowLeft/A = DOWN, ArrowRight/D = UP) active ONLY in Button mode
  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      activeInputMethod !== 'buttons' ||
      !isActive ||
      !appStateActive ||
      advancedOpen ||
      settingsOpen ||
      summaryOpen ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (activeInputMethodRef.current !== 'buttons') {
        return
      }
      const target = event.target as { tagName?: string } | null
      const tag = target?.tagName?.toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
        event.preventDefault()
        void submitPredictionRef.current('UP', 'keyboard')
      } else if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
        event.preventDefault()
        void submitPredictionRef.current('DOWN', 'keyboard')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [activeInputMethod, advancedOpen, appStateActive, isActive, settingsOpen, summaryOpen])

  const handleSwipePrediction = useCallback(
    (dir: TrainDirection) => {
      if (activeInputMethodRef.current !== 'swipe') {
        return
      }
      void submitPrediction(dir, 'swipe')
    },
    [submitPrediction],
  )

  const swipeEnabled = Boolean(
    activeInputMethod === 'swipe' &&
      isActive &&
      appStateActive &&
      !advancedOpen &&
      !settingsOpen &&
      !summaryOpen &&
      session &&
      session.dataStatus === 'ready' &&
      lifecyclePhase === 'READY' &&
      midSessionRecovery?.type !== 'expired',
  )

  const tiltChartStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tilt.tiltProgress.get() * 28 }],
  }))

  const tiltBarFillStyle = useAnimatedStyle(() => {
    const p = tilt.tiltProgress.get()
    return {
      transform: [{ translateX: p * 44 }],
      backgroundColor:
        p > 0.2 ? SUNLIT_COLORS.safe : p < -0.2 ? SUNLIT_COLORS.danger : SUNLIT_COLORS.accent,
    }
  })

  const handleExitTrain = useCallback(async () => {
    void triggerSelectionHaptic()
    const currentSession = sessionRef.current
    if (!currentSession) {
      return
    }
    const roundsDone =
      currentSession.roundsCompleted ?? Math.max(0, (currentSession.roundNumber ?? 1) - 1)
    const fallbackSummary: TrainEndResponse = {
      sessionId: currentSession.sessionId,
      totalPredictions: currentSession.stats.totalPredictions,
      correctPredictions: currentSession.stats.correctPredictions,
      incorrectPredictions: currentSession.stats.incorrectPredictions,
      accuracyPct: currentSession.stats.accuracyPct,
      highestCombo: currentSession.stats.bestCombo,
      totalScore: currentSession.stats.score,
      personalBestScore: Math.max(
        localBest.personalBestScore,
        currentSession.stats.personalBestScore,
        currentSession.stats.score,
      ),
      personalBestCombo: Math.max(
        localBest.personalBestCombo,
        currentSession.stats.personalBestCombo,
        currentSession.stats.bestCombo,
      ),
      isNewPersonalBest:
        currentSession.stats.score > localBest.personalBestScore && currentSession.stats.score > 0,
      previousPersonalBestScore: localBest.personalBestScore,
      endedAt: new Date().toISOString(),
      roundsCompleted: roundsDone,
      coinsPlayed: currentSession.roundNumber ?? 1,
    }

    if (typeof apiClient.endTrainSession === 'function') {
      try {
        const endPayload = {
          sessionId: currentSession.sessionId,
          ownerId: ownerId ?? undefined,
        }
        const res = authOpts
          ? await apiClient.endTrainSession(endPayload, authOpts)
          : await apiClient.endTrainSession(endPayload)
        setSummaryData(res)
        if (ownerId) {
          const best = {
            personalBestScore: res.personalBestScore,
            personalBestCombo: res.personalBestCombo,
          }
          setLocalBest(best)
          void saveLocalTrainBest(ownerId, best)
        }
        setSummaryOpen(true)
        return
      } catch {
        // Fall back to local summary if offline
      }
    }
    setSummaryData(fallbackSummary)
    setSummaryOpen(true)
  }, [authOpts, localBest.personalBestCombo, localBest.personalBestScore, ownerId])

  const handleOpenAdvanced = useCallback(() => {
    void triggerSelectionHaptic()
    setAdvancedOpen(true)
  }, [])

  const stats = session?.stats
  const displayPersonalBest = Math.max(
    localBest.personalBestScore,
    stats?.personalBestScore ?? 0,
    stats?.score ?? 0,
  )

  const roundNumber = session?.roundNumber ?? 1
  const maxPredictionsPerRound =
    session?.maxPredictionsPerRound ?? DEFAULT_MAX_PREDICTIONS_PER_ROUND
  const predictionsInRound = Math.max(
    0,
    Math.min(maxPredictionsPerRound, session?.predictionsInRound ?? 0),
  )
  const currentStepInRound = Math.min(maxPredictionsPerRound, predictionsInRound + 1)
  const roundsCompleted = session?.roundsCompleted ?? Math.max(0, roundNumber - 1)
  const showTiltBar = activeInputMethod === 'tilt'
  const showButtonsRow = activeInputMethod === 'buttons'
  const buttonsDisabled =
    lifecyclePhase !== 'READY' || midSessionRecovery?.type === 'expired'
  const chartNode = session ? (
    <TrainCandlestickChart
      asset={session.asset}
      timeframe={session.timeframe}
      candles={session.visibleCandles}
      indicatorConfig={indicatorConfig}
      indicatorSnapshot={indicatorSnapshot}
      precomputedIndicators={session.precomputedIndicators}
      feedback={feedback}
      revealedTimestamp={revealedTimestamp}
      roundNumber={roundNumber}
      predictionsInRound={predictionsInRound}
      maxPredictionsPerRound={maxPredictionsPerRound}
      onOpenAdvanced={handleOpenAdvanced}
    />
  ) : null

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="train-screen"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Compact Top Header */}
          <View style={styles.headerRow}>
            <View style={styles.titleBlock}>
              <Text style={styles.titleText}>Train</Text>
              <Text style={styles.subtitleText}>6 picks per coin · Endless</Text>
            </View>

            <View style={styles.headerActions}>
              <View style={styles.tfSwitch}>
                {TRAIN_TIMEFRAMES.map((tf) => {
                  const active = settings.timeframe === tf
                  return (
                    <SpringPressable
                      key={tf}
                      testID={`train-tf-${tf}`}
                      haptic
                      onPress={() => {
                        if (settings.timeframe !== tf) {
                          handleUpdateSettings({ ...settings, timeframe: tf })
                          void startNewSession(tf)
                        }
                      }}
                      style={[styles.tfChip, active ? styles.tfChipActive : undefined]}
                    >
                      <Text style={[styles.tfChipText, active ? styles.tfChipTextActive : undefined]}>
                        {tf.toUpperCase()}
                      </Text>
                    </SpringPressable>
                  )
                })}
              </View>

              <GlassPill
                testID="train-settings-btn"
                tone="neutral"
                accessibilityLabel="Train input settings"
                onPress={() => {
                  void triggerSelectionHaptic()
                  setSettingsOpen(true)
                }}
                style={styles.iconPill}
              >
                <Ionicons name="settings-outline" size={16} color={SUNLIT_COLORS.textPrimary} />
              </GlassPill>

              <GlassPill
                testID="train-exit-btn"
                tone="neutral"
                disabled={!session}
                onPress={() => void handleExitTrain()}
                style={styles.exitPill}
              >
                <Text style={styles.exitPillText}>Exit</Text>
              </GlassPill>
            </View>
          </View>

          {/* Compact Gameplay HUD */}
          <GlassCard testID="train-hud" style={styles.hudCard}>
            <View style={styles.hudRow}>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>Score</Text>
                <Text testID="train-hud-score" style={styles.hudValue}>
                  {String(stats?.score ?? 0)}
                </Text>
              </View>

              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>Combo</Text>
                <View style={styles.comboRow}>
                  <Text testID="train-hud-combo" style={styles.hudValue}>
                    {String(stats?.combo ?? 0)}
                  </Text>
                  {(stats?.multiplier ?? 1) > 1 ? (
                    <View testID="train-hud-multiplier" style={styles.multPill}>
                      <Text style={styles.multPillText}>{`${stats?.multiplier}x`}</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>Best</Text>
                <Text testID="train-hud-best-combo" style={styles.hudValue}>
                  {String(stats?.bestCombo ?? 0)}
                </Text>
              </View>

              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>Accuracy</Text>
                <Text testID="train-hud-accuracy" style={styles.hudValue}>
                  {`${Math.round(stats?.accuracyPct ?? 0)}%`}
                </Text>
              </View>

              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>PB</Text>
                <Text testID="train-hud-pb" style={styles.hudValue}>
                  {String(displayPersonalBest)}
                </Text>
              </View>
            </View>
          </GlassCard>

          {/* 6-Prediction Per-Coin Round Progress Strip */}
          {session && session.dataStatus === 'ready' ? (
            <View testID="train-round-progress" style={styles.roundBar}>
              <View style={styles.roundLeft}>
                <View testID="train-round-badge" style={styles.roundPill}>
                  <Text style={styles.roundPillText}>{`Round #${roundNumber}`}</Text>
                </View>
                <Text testID="train-round-coin" style={styles.roundCoinText}>
                  {`$${session.asset.symbol}`}
                </Text>
              </View>

              <View style={styles.roundPipsRow}>
                {Array.from({ length: maxPredictionsPerRound }, (_, idx) => {
                  const completed = idx < predictionsInRound
                  const active = idx === predictionsInRound
                  return (
                    <View
                      key={`pip-${idx}`}
                      testID={`train-round-pip-${idx}`}
                      style={[
                        styles.roundPip,
                        completed
                          ? styles.roundPipDone
                          : active
                            ? styles.roundPipActive
                            : undefined,
                      ]}
                    />
                  )
                })}
                <Text testID="train-round-step-text" style={styles.roundStepText}>
                  {`${currentStepInRound}/${maxPredictionsPerRound}`}
                </Text>
              </View>

              <Text testID="train-hud-rounds" style={styles.roundsDoneText}>
                {`Done ${roundsCompleted}`}
              </Text>
            </View>
          ) : null}

          {/* Lightweight Non-blocking Milestone / Segment Transition Pills */}
          {milestoneBanner ? (
            <View testID="train-milestone-toast" style={styles.milestoneToast}>
              <Ionicons name="trophy-outline" size={14} color={SUNLIT_COLORS.safeFg} />
              <Text style={styles.milestoneToastText}>{milestoneBanner}</Text>
            </View>
          ) : null}

          {segmentBanner ? (
            <View testID="train-segment-banner" style={styles.segmentToast}>
              <Ionicons name="swap-horizontal-outline" size={14} color={SUNLIT_COLORS.accent} />
              <Text style={styles.segmentToastText}>{segmentBanner}</Text>
            </View>
          ) : null}

          {/* Main Content States */}
          {loading && !session ? (
            <GlassCard testID="train-loading-card" style={styles.skeletonCard}>
              <View testID="train-loading-skeleton" style={styles.skeletonRoot}>
                <View style={styles.skeletonToolbar}>
                  <View style={styles.skeletonTitlePill} />
                  <View style={styles.skeletonActionPill} />
                </View>
                <View style={styles.skeletonChartFrame}>
                  <View style={styles.skeletonCandleRow}>
                    {SKELETON_CANDLE_BARS.map((bar, idx) => (
                      <View key={`skel-${idx}`} style={styles.skeletonCandleCol}>
                        <View
                          style={[
                            styles.skeletonWick,
                            {
                              top: bar.wickTop,
                              height: bar.wickH,
                            },
                          ]}
                        />
                        <View
                          style={[
                            styles.skeletonBody,
                            bar.bull ? styles.skeletonBodyBull : styles.skeletonBodyBear,
                            {
                              top: bar.bodyTop,
                              height: bar.bodyH,
                            },
                          ]}
                        />
                      </View>
                    ))}
                  </View>
                  <Text style={styles.skeletonStatusText}>Preparing chart...</Text>
                </View>
              </View>
            </GlassCard>
          ) : errorMessage && !session ? (
            <ErrorStateCard
              kind={errorKind}
              title={errorTitle}
              message={errorMessage}
              retryAfterSeconds={errorRetryAfterSeconds}
              retryLabel={errorKind === 'session_expired' ? 'Start Fresh Session' : undefined}
              onRetry={() => void startNewSession()}
            />
          ) : session && session.dataStatus === 'preparing' ? (
            <GlassCard testID="train-preparing-card" style={styles.stateCard}>
              <Ionicons name="time-outline" size={24} color={SUNLIT_COLORS.accent} />
              <Text style={styles.stateTitle}>Preparing more market data</Text>
              <Text style={styles.stateText}>
                Fresh historical CoinGecko segments are being prepared. Try again in a moment.
              </Text>
              <GlassPill
                testID="train-preparing-retry-btn"
                tone="accent"
                active
                onPress={() => void startNewSession()}
              >
                <Text style={styles.retryBtnText}>Check Again</Text>
              </GlassPill>
            </GlassCard>
          ) : session ? (
            <>
              {midSessionRecovery?.type === 'expired' ? (
                <GlassCard testID="train-session-recovery-banner" style={styles.recoveryBanner}>
                  <View style={styles.recoveryCopy}>
                    <View style={styles.recoveryHeaderRow}>
                      <Ionicons name="time-outline" size={16} color={SUNLIT_COLORS.warnFg} />
                      <Text style={styles.recoveryTitle}>Session expired</Text>
                    </View>
                    <Text style={styles.recoveryMessage}>{midSessionRecovery.message}</Text>
                  </View>
                  <GlassPill
                    testID="train-restart-session-btn"
                    tone="accent"
                    active
                    onPress={() =>
                      void startNewSession(settings.timeframe, session.segmentId, {
                        clearExisting: true,
                      })
                    }
                    style={styles.recoveryCta}
                  >
                    <Text style={styles.recoveryCtaText}>Start Fresh Session</Text>
                  </GlassPill>
                </GlassCard>
              ) : null}

              {/* Exclusive Input Chart Container (Swipe mounts GestureDetector; Tilt/Button do not) */}
              {activeInputMethod === 'swipe' ? (
                <TrainSwipeSurface
                  enabled={swipeEnabled}
                  swipeTranslateX={swipeTranslateX}
                  onSwipe={handleSwipePrediction}
                >
                  {chartNode}
                </TrainSwipeSurface>
              ) : activeInputMethod === 'tilt' ? (
                <Animated.View style={tiltChartStyle}>{chartNode}</Animated.View>
              ) : (
                <View>{chartNode}</View>
              )}

              {errorMessage && midSessionRecovery && midSessionRecovery.type !== 'expired' ? (
                <View style={styles.inlineRecoveryRow}>
                  <Text testID="train-inline-error" style={styles.inlineErrorText}>
                    {errorMessage}
                  </Text>
                  <View style={styles.inlineRecoveryActions}>
                    {pendingPrediction || midSessionRecovery.retryDirection ? (
                      <GlassPill
                        testID="train-inline-retry-btn"
                        tone="accent"
                        active
                        disabled={lifecyclePhase === 'SUBMITTING'}
                        onPress={() => {
                          if (pendingPrediction) {
                            void resolvePendingPrediction({ auto: false })
                          } else if (midSessionRecovery.retryDirection) {
                            const src: TrainPredictionSource =
                              activeInputMethod === 'tilt'
                                ? 'tilt'
                                : activeInputMethod === 'swipe'
                                  ? 'swipe'
                                  : 'buttons'
                            void submitPrediction(midSessionRecovery.retryDirection, src)
                          }
                        }}
                        style={styles.inlineRecoveryBtn}
                      >
                        <Text style={styles.inlineRecoveryBtnText}>Retry</Text>
                      </GlassPill>
                    ) : null}
                    {midSessionRecovery.type === 'duplicate' ? (
                      <GlassPill
                        testID="train-restart-session-btn"
                        tone="neutral"
                        onPress={() =>
                          void startNewSession(settings.timeframe, session.segmentId, {
                            clearExisting: true,
                          })
                        }
                        style={styles.inlineRecoveryBtn}
                      >
                        <Text style={styles.inlineRecoveryBtnText}>Start Fresh Session</Text>
                      </GlassPill>
                    ) : null}
                  </View>
                </View>
              ) : errorMessage ? (
                <Text testID="train-inline-error" style={styles.inlineErrorText}>
                  {errorMessage}
                </Text>
              ) : null}

              {/* Tilt Status & Calibration Bar (ONLY shown when Tilt is the active input mode) */}
              {showTiltBar ? (
                <GlassCard testID="train-tilt-bar" style={styles.tiltCard}>
                  {tilt.permissionStatus === 'undetermined' || tilt.permissionStatus === 'denied' ? (
                    <View style={styles.tiltPermRow}>
                      <Text style={styles.tiltPermText}>
                        {tilt.permissionStatus === 'denied'
                          ? 'Motion permission denied — allow access or choose Swipe/Button in Settings.'
                          : 'Allow motion sensor access to tilt left/right.'}
                      </Text>
                      {tilt.permissionStatus === 'undetermined' ? (
                        <GlassPill
                          testID="train-tilt-permission-btn"
                          tone="accent"
                          active
                          onPress={() => void tilt.requestPermission()}
                        >
                          <Text style={styles.retryBtnText}>Enable Tilt</Text>
                        </GlassPill>
                      ) : null}
                    </View>
                  ) : !tilt.available ? (
                    <Text style={styles.tiltPermText}>
                      Motion sensor unavailable on this device — switch input mode in Settings.
                    </Text>
                  ) : (
                    <View style={styles.tiltMeterRow}>
                      <Text style={styles.tiltHintLabel}>DOWN</Text>
                      <View style={styles.tiltTrack}>
                        <View style={styles.tiltCenterTick} />
                        <Animated.View style={[styles.tiltIndicatorDot, tiltBarFillStyle]} />
                      </View>
                      <Text style={styles.tiltHintLabel}>UP</Text>
                      <SpringPressable
                        testID="train-tilt-recalibrate-btn"
                        haptic
                        onPress={tilt.recalibrate}
                        style={styles.recalibrateBtn}
                      >
                        <Text style={styles.recalibrateText}>
                          {tilt.isCalibrating ? 'Zeroing...' : 'Zero'}
                        </Text>
                      </SpringPressable>
                    </View>
                  )}
                </GlassCard>
              ) : null}

              {/* UP/DOWN Prediction Buttons (ONLY mounted when Button mode is selected) */}
              {showButtonsRow ? (
                <View testID="train-controls-row" style={styles.controlsRow}>
                  <SpringPressable
                    testID="train-predict-down-btn"
                    haptic={false}
                    disabled={buttonsDisabled}
                    accessibilityRole="button"
                    accessibilityLabel="Predict next candle moves down"
                    onPress={() => void submitPrediction('DOWN', 'buttons')}
                    style={[
                      styles.predictBtn,
                      styles.predictDownBtn,
                      buttonsDisabled ? styles.predictBtnDisabled : undefined,
                    ]}
                  >
                    <Ionicons name="arrow-down" size={18} color={SUNLIT_COLORS.dangerFg} />
                    <Text style={[styles.predictBtnText, { color: SUNLIT_COLORS.dangerFg }]}>
                      DOWN
                    </Text>
                  </SpringPressable>

                  <SpringPressable
                    testID="train-predict-up-btn"
                    haptic={false}
                    disabled={buttonsDisabled}
                    accessibilityRole="button"
                    accessibilityLabel="Predict next candle moves up"
                    onPress={() => void submitPrediction('UP', 'buttons')}
                    style={[
                      styles.predictBtn,
                      styles.predictUpBtn,
                      buttonsDisabled ? styles.predictBtnDisabled : undefined,
                    ]}
                  >
                    <Ionicons name="arrow-up" size={18} color={SUNLIT_COLORS.safeFg} />
                    <Text style={[styles.predictBtnText, { color: SUNLIT_COLORS.safeFg }]}>UP</Text>
                  </SpringPressable>
                </View>
              ) : null}

              <Text testID="train-control-hint" style={styles.controlHint}>
                {getControlHintForMode(activeInputMethod)}
              </Text>
            </>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        {/* Advanced Chart Tools Drawer */}
        {session ? (
          <TrainAdvancedDrawer
            visible={advancedOpen}
            onClose={() => setAdvancedOpen(false)}
            asset={session.asset}
            timeframe={session.timeframe}
            candles={session.visibleCandles}
            config={indicatorConfig}
            snapshot={indicatorSnapshot}
            precomputedIndicators={session.precomputedIndicators}
            onChange={handleUpdateIndicators}
          />
        ) : null}

        {/* Train Settings Sheet */}
        <InteractiveLiquidSheet
          testID="train-settings-sheet"
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          title="Train Controls & Feel"
          subtitle="Choose one active prediction input method"
          maxHeightRatio={0.82}
        >
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
            <Text style={styles.sheetSectionLabel}>Preferred Input</Text>
            <View accessibilityRole="radiogroup" style={styles.methodList}>
              {INPUT_METHODS.map((item) => {
                const active = settings.inputMethod === item.id
                return (
                  <SpringPressable
                    key={item.id}
                    testID={`train-setting-input-${item.id}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active, checked: active }}
                    haptic
                    onPress={() => handleSelectInputMethod(item.id)}
                    style={[styles.methodRow, active ? styles.methodRowActive : undefined]}
                  >
                    <View style={styles.methodCopy}>
                      <Text
                        style={[styles.methodTitle, active ? styles.methodTitleActive : undefined]}
                      >
                        {item.label}
                      </Text>
                      <Text style={styles.methodHint}>{item.hint}</Text>
                    </View>
                    <View style={[styles.radioOuter, active ? styles.radioOuterActive : undefined]}>
                      {active ? <View style={styles.radioInner} /> : null}
                    </View>
                  </SpringPressable>
                )
              })}
            </View>
            {pendingInputMethod && pendingInputMethod !== activeInputMethod ? (
              <Text testID="train-pending-input-notice" style={styles.pendingModeNotice}>
                Pending prediction in progress — switching input mode right after it completes.
              </Text>
            ) : null}

            <Text style={styles.sheetSectionLabel}>Tilt Sensitivity</Text>
            <View style={styles.presetRow}>
              {TILT_SENSITIVITY_PRESETS.map((preset) => {
                const active = Math.abs(settings.tiltSensitivity - preset.value) < 0.02
                return (
                  <GlassPill
                    key={preset.label}
                    testID={`train-tilt-sens-${preset.label.toLowerCase()}`}
                    tone={active ? 'accent' : 'neutral'}
                    active={active}
                    onPress={() =>
                      handleUpdateSettings({ ...settings, tiltSensitivity: preset.value })
                    }
                    style={styles.presetPill}
                  >
                    <Text
                      style={[
                        styles.presetText,
                        active ? styles.presetTextActive : undefined,
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </GlassPill>
                )
              })}
            </View>

            <Text style={styles.sheetSectionLabel}>Neutral Deadzone</Text>
            <View style={styles.presetRow}>
              {TILT_DEADZONE_PRESETS.map((preset) => {
                const active = Math.abs(settings.tiltDeadzone - preset.value) < 0.02
                return (
                  <GlassPill
                    key={preset.label}
                    testID={`train-tilt-deadzone-${preset.label.toLowerCase()}`}
                    tone={active ? 'accent' : 'neutral'}
                    active={active}
                    onPress={() =>
                      handleUpdateSettings({ ...settings, tiltDeadzone: preset.value })
                    }
                    style={styles.presetPill}
                  >
                    <Text
                      style={[
                        styles.presetText,
                        active ? styles.presetTextActive : undefined,
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </GlassPill>
                )
              })}
            </View>

            {tilt.available ? (
              <GlassPill
                testID="train-settings-recalibrate-btn"
                tone="neutral"
                onPress={tilt.recalibrate}
              >
                <Text style={styles.presetText}>Recalibrate Tilt Center</Text>
              </GlassPill>
            ) : null}

            <View style={styles.hapticRow}>
              <Text style={styles.sheetSectionLabel}>Haptic Feedback</Text>
              <GlassPill
                testID="train-setting-haptics-toggle"
                tone={settings.hapticsEnabled ? 'safe' : 'neutral'}
                active={settings.hapticsEnabled}
                onPress={() =>
                  handleUpdateSettings({ ...settings, hapticsEnabled: !settings.hapticsEnabled })
                }
              >
                <Text style={styles.presetText}>
                  {settings.hapticsEnabled ? 'On' : 'Off'}
                </Text>
              </GlassPill>
            </View>
          </ScrollView>
        </InteractiveLiquidSheet>

        {/* Voluntary Exit Session Summary Sheet */}
        <InteractiveLiquidSheet
          testID="train-summary-sheet"
          visible={summaryOpen}
          onClose={() => setSummaryOpen(false)}
          title="Session Summary"
          subtitle="Endless coin training recap"
          maxHeightRatio={0.82}
        >
          {summaryData ? (
            <View style={styles.summaryBody}>
              {summaryData.isNewPersonalBest ? (
                <View testID="train-summary-new-pb" style={styles.newPbBadge}>
                  <Ionicons name="sparkles" size={14} color={SUNLIT_COLORS.safeFg} />
                  <Text style={styles.newPbText}>New Personal Best!</Text>
                </View>
              ) : null}

              <View style={styles.summaryGrid}>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Total Score</Text>
                  <Text testID="train-summary-score" style={styles.summaryValue}>
                    {String(summaryData.totalScore)}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Personal Best</Text>
                  <Text testID="train-summary-pb" style={styles.summaryValue}>
                    {String(summaryData.personalBestScore)}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Accuracy</Text>
                  <Text testID="train-summary-accuracy" style={styles.summaryValue}>
                    {`${Math.round(summaryData.accuracyPct)}%`}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Highest Combo</Text>
                  <Text testID="train-summary-combo" style={styles.summaryValue}>
                    {String(summaryData.highestCombo)}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Total Predictions</Text>
                  <Text testID="train-summary-total" style={styles.summaryValue}>
                    {String(summaryData.totalPredictions)}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Correct / Wrong</Text>
                  <Text testID="train-summary-split" style={styles.summaryValue}>
                    {`${summaryData.correctPredictions} / ${summaryData.incorrectPredictions}`}
                  </Text>
                </View>
                <View style={styles.summaryCell}>
                  <Text style={styles.summaryLabel}>Rounds Completed</Text>
                  <Text testID="train-summary-rounds" style={styles.summaryValue}>
                    {String(summaryData.roundsCompleted ?? roundsCompleted)}
                  </Text>
                </View>
              </View>

              <View style={styles.summaryActions}>
                <SpringPressable
                  testID="train-summary-keep-btn"
                  haptic
                  onPress={() => setSummaryOpen(false)}
                  style={styles.summarySecondaryBtn}
                >
                  <Text style={styles.summarySecondaryText}>Keep Training</Text>
                </SpringPressable>
                <SpringPressable
                  testID="train-summary-new-btn"
                  haptic
                  onPress={() => {
                    const lastSeg = session?.segmentId
                    setSummaryOpen(false)
                    sessionRef.current = null
                    setSession(null)
                    void startNewSession(settings.timeframe, lastSeg)
                  }}
                  style={styles.summaryPrimaryBtn}
                >
                  <Text style={styles.summaryPrimaryText}>New Session</Text>
                </SpringPressable>
              </View>
            </View>
          ) : null}
        </InteractiveLiquidSheet>
      </SafeAreaView>
    </AmbientBackdrop>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  titleBlock: {
    gap: 1,
  },
  titleText: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: SUNLIT_COLORS.textPrimary,
  },
  subtitleText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tfSwitch: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  tfChip: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
  },
  tfChipActive: {
    backgroundColor: SUNLIT_COLORS.elevated,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  tfChipText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  tfChipTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  iconPill: {
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  exitPill: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  exitPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  hudCard: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hudRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  hudStat: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
  },
  hudLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  hudValue: {
    fontSize: 15,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  comboRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  multPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safeBg,
  },
  multPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
    ...TABULAR_NUMS_STYLE,
  },
  roundBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  roundLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roundPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  roundPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  roundCoinText: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  roundPipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  roundPip: {
    width: 10,
    height: 6,
    borderRadius: 3,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  roundPipDone: {
    backgroundColor: SUNLIT_COLORS.safe,
    borderColor: SUNLIT_COLORS.safe,
  },
  roundPipActive: {
    backgroundColor: SUNLIT_COLORS.accent,
    borderColor: SUNLIT_COLORS.accent,
  },
  roundStepText: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    marginLeft: 3,
    ...TABULAR_NUMS_STYLE,
  },
  roundsDoneText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  milestoneToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.28)',
    alignSelf: 'center',
  },
  milestoneToastText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  segmentToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.24)',
    alignSelf: 'center',
  },
  segmentToastText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  stateCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 28,
  },
  skeletonCard: {
    padding: 12,
  },
  skeletonRoot: {
    gap: 10,
  },
  skeletonToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  skeletonTitlePill: {
    width: 112,
    height: 18,
    borderRadius: 9,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  skeletonActionPill: {
    width: 78,
    height: 24,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  skeletonChartFrame: {
    height: 184,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'space-between',
  },
  skeletonCandleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'space-between',
  },
  skeletonCandleCol: {
    width: 14,
    position: 'relative',
    alignItems: 'center',
  },
  skeletonWick: {
    position: 'absolute',
    width: 2,
    borderRadius: 1,
    backgroundColor: SUNLIT_COLORS.border,
  },
  skeletonBody: {
    position: 'absolute',
    width: 7,
    borderRadius: 2,
  },
  skeletonBodyBull: {
    backgroundColor: 'rgba(22, 163, 74, 0.2)',
  },
  skeletonBodyBear: {
    backgroundColor: 'rgba(220, 38, 38, 0.18)',
  },
  skeletonStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
    textAlign: 'center',
  },
  recoveryBanner: {
    gap: 10,
    padding: 12,
    borderColor: 'rgba(217, 119, 6, 0.35)',
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  recoveryCopy: {
    gap: 4,
  },
  recoveryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  recoveryTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.warnFg,
  },
  recoveryMessage: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
  },
  recoveryCta: {
    alignSelf: 'flex-start',
    minHeight: 36,
    paddingHorizontal: 14,
  },
  recoveryCtaText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  inlineRecoveryRow: {
    alignItems: 'center',
    gap: 8,
  },
  inlineRecoveryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  inlineRecoveryBtn: {
    minHeight: 34,
    paddingHorizontal: 14,
  },
  inlineRecoveryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  stateText: {
    fontSize: 13,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  inlineErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
    textAlign: 'center',
  },
  tiltCard: {
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tiltPermRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  tiltPermText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  tiltMeterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tiltHintLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: SUNLIT_COLORS.textMuted,
  },
  tiltTrack: {
    flex: 1,
    height: 12,
    borderRadius: 6,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tiltCenterTick: {
    position: 'absolute',
    width: 2,
    height: 12,
    backgroundColor: SUNLIT_COLORS.border,
  },
  tiltIndicatorDot: {
    width: 16,
    height: 8,
    borderRadius: 4,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  recalibrateBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  recalibrateText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  predictBtn: {
    flex: 1,
    minHeight: 54,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  predictDownBtn: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
    borderColor: 'rgba(220, 38, 38, 0.34)',
  },
  predictUpBtn: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.34)',
  },
  predictBtnDisabled: {
    opacity: 0.55,
  },
  predictBtnText: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  controlHint: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
    textAlign: 'center',
  },
  sheetBody: {
    gap: 12,
    paddingBottom: 14,
  },
  sheetSectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  methodList: {
    gap: 8,
  },
  methodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  methodRowActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.36)',
  },
  methodTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  methodTitleActive: {
    color: SUNLIT_COLORS.accent,
  },
  methodCopy: {
    flex: 1,
    paddingRight: 10,
  },
  methodHint: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: SUNLIT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderColor: SUNLIT_COLORS.accent,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  pendingModeNotice: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetPill: {
    flex: 1,
    minHeight: 34,
  },
  presetText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  presetTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  hapticRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  summaryBody: {
    gap: 14,
  },
  newPbBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safeBg,
    alignSelf: 'center',
  },
  newPbText: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  summaryCell: {
    width: '48%',
    backgroundColor: SUNLIT_COLORS.elevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    padding: 10,
    gap: 2,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  summaryValue: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  summaryActions: {
    flexDirection: 'row',
    gap: 10,
  },
  summarySecondaryBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    alignItems: 'center',
  },
  summarySecondaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  summaryPrimaryBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    alignItems: 'center',
  },
  summaryPrimaryText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
})
