import { Ionicons } from '@expo/vector-icons'
import type { DailyCandleOutcome } from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { SpringPressable } from '@/src/components/SpringPressable'
import { TrainAdvancedDrawer } from '@/src/components/TrainAdvancedDrawer'
import {
  TrainCandlestickChart,
  type TrainPredictionFeedback,
} from '@/src/components/TrainCandlestickChart'
import { apiClient, isApiError } from '@/src/services/apiClient'
import { getOrCreateGuestAlertCredentials } from '@/src/services/guestIdentity'
import {
  triggerRiskHaptic,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '@/src/services/haptics'
import { useTiltPredict } from '@/src/services/tiltSensor'
import {
  DEFAULT_TRAIN_INDICATOR_CONFIG,
  DEFAULT_TRAIN_SETTINGS,
  loadLocalTrainBest,
  loadTrainIndicatorConfig,
  loadTrainSettings,
  saveLocalTrainBest,
  saveTrainIndicatorConfig,
  saveTrainSettings,
} from '@/src/services/trainStorage'
import type {
  TrainDirection,
  TrainEndResponse,
  TrainIndicatorConfig,
  TrainInputMethod,
  TrainMilestone,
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

const INPUT_METHODS: readonly { id: TrainInputMethod; label: string; hint: string }[] = [
  { id: 'swipe', label: 'Swipe', hint: 'Left = Down · Right = Up' },
  { id: 'tilt', label: 'Tilt', hint: 'Tilt left/right · Return to center' },
  { id: 'buttons', label: 'Buttons', hint: 'Tap Down / Up controls' },
]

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

export function TrainScreen({ isActive = true }: TrainScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()
  const outerSwipeRef = useOuterSwipeRef()

  const [ownerId, setOwnerId] = useState<string | null>(null)
  const [settings, setSettings] = useState<TrainSettings>(DEFAULT_TRAIN_SETTINGS)
  const [indicatorConfig, setIndicatorConfig] = useState<TrainIndicatorConfig>(
    DEFAULT_TRAIN_INDICATOR_CONFIG,
  )
  const [prefsLoaded, setPrefsLoaded] = useState(false)

  const [session, setSession] = useState<TrainStartResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [errorKind, setErrorKind] = useState<'offline' | 'rate_limited' | 'generic'>('generic')
  const [submitting, setSubmitting] = useState(false)

  const [feedback, setFeedback] = useState<TrainPredictionFeedback | null>(null)
  const [revealedTimestamp, setRevealedTimestamp] = useState<number | null>(null)
  const [milestoneBanner, setMilestoneBanner] = useState<string | null>(null)
  const [segmentBanner, setSegmentBanner] = useState<string | null>(null)

  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [summaryData, setSummaryData] = useState<TrainEndResponse | null>(null)
  const [localBest, setLocalBest] = useState({ personalBestScore: 0, personalBestCombo: 0 })
  const [swipeRequest, setSwipeRequest] = useState<{ direction: TrainDirection; seq: number } | null>(
    null,
  )

  const submittingRef = useRef(false)
  const recentSegmentsRef = useRef<string[]>([])
  const feedbackSeqRef = useRef(0)
  const swipeTranslateX = useSharedValue(0)
  const milestoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const segmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Resolve active user identity (connected wallet or guest ownerId)
  useEffect(() => {
    let cancelled = false
    const resolveIdentity = async () => {
      let resolvedId: string
      if (wallet.connected && wallet.account?.address) {
        resolvedId = String(wallet.account.address)
      } else {
        const creds = await getOrCreateGuestAlertCredentials()
        resolvedId = creds.ownerId
      }
      if (cancelled) return
      const [loadedSettings, loadedIndicators, loadedBest] = await Promise.all([
        loadTrainSettings(resolvedId),
        loadTrainIndicatorConfig(resolvedId),
        loadLocalTrainBest(resolvedId),
      ])
      if (cancelled) return
      setOwnerId(resolvedId)
      setSettings(loadedSettings)
      setIndicatorConfig(loadedIndicators)
      setLocalBest(loadedBest)
      setPrefsLoaded(true)
    }
    void resolveIdentity()
    return () => {
      cancelled = true
    }
  }, [wallet.account?.address, wallet.connected])

  useEffect(() => {
    return () => {
      if (milestoneTimerRef.current) clearTimeout(milestoneTimerRef.current)
      if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current)
    }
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
    async (timeframeOverride?: TrainTimeframe, extraExclude?: string) => {
      if (!ownerId) return
      if (typeof apiClient.startTrainSession !== 'function') {
        setLoading(false)
        return
      }
      setLoading(true)
      setErrorMessage(null)
      setFeedback(null)
      setRevealedTimestamp(null)
      submittingRef.current = false
      setSubmitting(false)

      const tf = timeframeOverride ?? settings.timeframe
      const excludes = extraExclude
        ? Array.from(new Set([...recentSegmentsRef.current, extraExclude])).slice(-12)
        : recentSegmentsRef.current.slice(-12)

      try {
        const res = await apiClient.startTrainSession({
          ownerId,
          timeframe: tf,
          excludeSegmentIds: excludes,
        })
        setSession(res)
        if (res.segmentId && !recentSegmentsRef.current.includes(res.segmentId)) {
          recentSegmentsRef.current = [...recentSegmentsRef.current, res.segmentId].slice(-12)
        }
        if (res.segmentTransition) {
          showTransientSegmentBanner(`New chart segment: $${res.asset.symbol} · ${res.timeframe.toUpperCase()}`)
        }
      } catch (err) {
        setErrorKind(
          isApiError(err)
            ? err.kind === 'OFFLINE'
              ? 'offline'
              : err.kind === 'RATE_LIMITED'
                ? 'rate_limited'
                : 'generic'
            : 'generic',
        )
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to start Train session.',
        )
      } finally {
        setLoading(false)
      }
    },
    [ownerId, settings.timeframe, showTransientSegmentBanner],
  )

  useEffect(() => {
    if (!isActive || !prefsLoaded || !ownerId || session || (!loading && errorMessage)) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void startNewSession()
      }
    })
    return () => {
      cancelled = true
    }
  }, [errorMessage, isActive, loading, ownerId, prefsLoaded, session, startNewSession])

  const handleUpdateSettings = useCallback(
    (next: TrainSettings) => {
      setSettings(next)
      if (ownerId) {
        void saveTrainSettings(ownerId, next)
      }
    },
    [ownerId],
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

  const handlePredict = useCallback(
    async (direction: TrainDirection) => {
      if (!session || !ownerId || session.dataStatus !== 'ready') {
        return
      }
      if (submittingRef.current) {
        return
      }
      if (typeof apiClient.submitTrainPrediction !== 'function') {
        return
      }

      submittingRef.current = true
      setSubmitting(true)
      setErrorMessage(null)

      try {
        const res = await apiClient.submitTrainPrediction({
          sessionId: session.sessionId,
          stepToken: session.stepToken,
          direction,
          ownerId,
        })

        feedbackSeqRef.current += 1
        setFeedback({
          id: feedbackSeqRef.current,
          correct: res.correct,
          pointsAwarded: res.pointsAwarded,
          movePct: res.movePct,
          multiplier: res.stats.multiplier,
          actualDirection: res.actualDirection,
        })
        setRevealedTimestamp(res.revealedCandle?.timestamp ?? null)

        if (settings.hapticsEnabled) {
          if (res.correct) {
            void triggerSuccessHaptic()
          } else {
            void triggerRiskHaptic('WARN')
          }
        }

        if (res.milestoneReached) {
          showTransientMilestone(res.milestoneReached)
        }
        if (res.segmentTransition) {
          if (res.segmentId && !recentSegmentsRef.current.includes(res.segmentId)) {
            recentSegmentsRef.current = [...recentSegmentsRef.current, res.segmentId].slice(-12)
          }
          showTransientSegmentBanner(`Next segment: $${res.asset.symbol} · ${res.timeframe.toUpperCase()}`)
        }

        setSession((prev) =>
          prev
            ? {
                ...prev,
                sessionId: res.sessionId,
                stepToken: res.nextStepToken,
                segmentId: res.segmentId,
                asset: res.asset,
                timeframe: res.timeframe,
                visibleCandles: res.visibleCandles,
                remainingInSegment: res.remainingInSegment,
                stats: res.stats,
                segmentTransition: res.segmentTransition,
                dataStatus: res.dataStatus,
                updatedAt: res.updatedAt,
              }
            : null,
        )

        const bestScore = Math.max(localBest.personalBestScore, res.stats.personalBestScore, res.stats.score)
        const bestCombo = Math.max(localBest.personalBestCombo, res.stats.personalBestCombo, res.stats.bestCombo)
        if (bestScore > localBest.personalBestScore || bestCombo > localBest.personalBestCombo) {
          const nextBest = { personalBestScore: bestScore, personalBestCombo: bestCombo }
          setLocalBest(nextBest)
          void saveLocalTrainBest(ownerId, nextBest)
        }
      } catch (err) {
        setErrorKind(isApiError(err) && err.kind === 'OFFLINE' ? 'offline' : 'generic')
        setErrorMessage(err instanceof Error ? err.message : 'Unable to submit prediction.')
      } finally {
        submittingRef.current = false
        setSubmitting(false)
      }
    },
    [
      localBest.personalBestCombo,
      localBest.personalBestScore,
      ownerId,
      session,
      settings.hapticsEnabled,
      showTransientMilestone,
      showTransientSegmentBanner,
    ],
  )

  const handleTiltCommit = useCallback(
    (pick: DailyCandleOutcome) => {
      void handlePredict(pick === 'PUMP' ? 'UP' : 'DOWN')
    },
    [handlePredict],
  )

  const tiltActive =
    isActive &&
    settings.inputMethod === 'tilt' &&
    !advancedOpen &&
    !settingsOpen &&
    !summaryOpen &&
    session?.dataStatus === 'ready'

  const tilt = useTiltPredict({
    enabled: tiltActive,
    locked: submitting || !session,
    onCommit: handleTiltCommit,
    sensitivityThreshold: settings.tiltSensitivity,
    deadzone: settings.tiltDeadzone,
    calibrateOnStart: true,
  })

  // Desktop keyboard support (ArrowLeft/A = DOWN, ArrowRight/D = UP)
  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      !isActive ||
      advancedOpen ||
      settingsOpen ||
      summaryOpen ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as { tagName?: string } | null
      const tag = target?.tagName?.toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
        event.preventDefault()
        void handlePredict('UP')
      } else if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
        event.preventDefault()
        void handlePredict('DOWN')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [advancedOpen, handlePredict, isActive, settingsOpen, summaryOpen])

  const commitSwipeDirection = useCallback((dir: TrainDirection) => {
    setSwipeRequest((prev) => ({ direction: dir, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  useEffect(() => {
    if (!swipeRequest) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void handlePredict(swipeRequest.direction)
      }
    })
    return () => {
      cancelled = true
    }
  }, [handlePredict, swipeRequest])

  const chartSwipeGesture = useMemo(() => {
    let pan = Gesture.Pan()
      .enabled(Boolean(session && session.dataStatus === 'ready' && !submitting))
      .activeOffsetX([-14, 14])
      .failOffsetY([-22, 22])
      .onUpdate((event) => {
        'worklet'
        swipeTranslateX.set(Math.max(-90, Math.min(90, event.translationX * 0.45)))
      })
      .onEnd((event) => {
        'worklet'
        const swipedRight = event.translationX > 52 || event.velocityX > 420
        const swipedLeft = event.translationX < -52 || event.velocityX < -420
        swipeTranslateX.set(withSpring(0, { damping: 28, stiffness: 360, overshootClamping: true }))
        if (swipedRight) {
          scheduleOnRN(commitSwipeDirection, 'UP')
        } else if (swipedLeft) {
          scheduleOnRN(commitSwipeDirection, 'DOWN')
        }
      })

    if (outerSwipeRef) {
      pan = pan.blocksExternalGesture(outerSwipeRef)
    }
    return pan
  }, [commitSwipeDirection, outerSwipeRef, session, submitting, swipeTranslateX])

  const chartPanStyle = useAnimatedStyle(() => {
    const dx = swipeTranslateX.get() + tilt.tiltProgress.get() * 28
    return {
      transform: [{ translateX: dx }],
    }
  })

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
    if (!session) {
      return
    }
    const fallbackSummary: TrainEndResponse = {
      sessionId: session.sessionId,
      totalPredictions: session.stats.totalPredictions,
      correctPredictions: session.stats.correctPredictions,
      incorrectPredictions: session.stats.incorrectPredictions,
      accuracyPct: session.stats.accuracyPct,
      highestCombo: session.stats.bestCombo,
      totalScore: session.stats.score,
      personalBestScore: Math.max(localBest.personalBestScore, session.stats.personalBestScore, session.stats.score),
      personalBestCombo: Math.max(localBest.personalBestCombo, session.stats.personalBestCombo, session.stats.bestCombo),
      isNewPersonalBest: session.stats.score > localBest.personalBestScore && session.stats.score > 0,
      previousPersonalBestScore: localBest.personalBestScore,
      endedAt: new Date().toISOString(),
    }

    if (typeof apiClient.endTrainSession === 'function') {
      try {
        const res = await apiClient.endTrainSession({
          sessionId: session.sessionId,
          ownerId: ownerId ?? undefined,
        })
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
  }, [localBest.personalBestCombo, localBest.personalBestScore, ownerId, session])

  const stats = session?.stats
  const displayPersonalBest = Math.max(
    localBest.personalBestScore,
    stats?.personalBestScore ?? 0,
    stats?.score ?? 0,
  )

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
              <Text style={styles.subtitleText}>Endless candle loop</Text>
            </View>

            <View style={styles.headerActions}>
              <View style={styles.tfSwitch}>
                {(['1h', '1d'] as const).map((tf) => {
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
            <GlassCard testID="train-loading-card" style={styles.stateCard}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.stateText}>Loading historical candle window...</Text>
            </GlassCard>
          ) : errorMessage && !session ? (
            <ErrorStateCard
              kind={errorKind}
              message={errorMessage}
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
              {/* Continuous Candlestick Chart with Swipe Gesture Arbitration */}
              <GestureDetector gesture={chartSwipeGesture}>
                <Animated.View style={chartPanStyle}>
                  <TrainCandlestickChart
                    asset={session.asset}
                    timeframe={session.timeframe}
                    candles={session.visibleCandles}
                    indicatorConfig={indicatorConfig}
                    feedback={feedback}
                    revealedTimestamp={revealedTimestamp}
                    onOpenAdvanced={() => {
                      void triggerSelectionHaptic()
                      setAdvancedOpen(true)
                    }}
                  />
                </Animated.View>
              </GestureDetector>

              {errorMessage ? (
                <Text testID="train-inline-error" style={styles.inlineErrorText}>
                  {errorMessage}
                </Text>
              ) : null}

              {/* Optional Tilt Sensor Bar & Permission Handling */}
              {settings.inputMethod === 'tilt' ? (
                <GlassCard testID="train-tilt-bar" style={styles.tiltCard}>
                  {tilt.permissionStatus === 'undetermined' || tilt.permissionStatus === 'denied' ? (
                    <View style={styles.tiltPermRow}>
                      <Text style={styles.tiltPermText}>
                        {tilt.permissionStatus === 'denied'
                          ? 'Motion permission denied — swipe or tap Down/Up below.'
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
                      Motion sensor unavailable on this device — use Swipe, Buttons, or Arrow keys.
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
                        <Text style={styles.recalibrateText}>Zero</Text>
                      </SpringPressable>
                    </View>
                  )}
                </GlassCard>
              ) : null}

              {/* One-Hand Reachable Prediction Controls */}
              <View testID="train-controls-row" style={styles.controlsRow}>
                <SpringPressable
                  testID="train-predict-down-btn"
                  haptic={false}
                  disabled={submitting}
                  accessibilityRole="button"
                  accessibilityLabel="Predict next candle moves down"
                  onPress={() => void handlePredict('DOWN')}
                  style={[
                    styles.predictBtn,
                    styles.predictDownBtn,
                    submitting ? styles.predictBtnDisabled : undefined,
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
                  disabled={submitting}
                  accessibilityRole="button"
                  accessibilityLabel="Predict next candle moves up"
                  onPress={() => void handlePredict('UP')}
                  style={[
                    styles.predictBtn,
                    styles.predictUpBtn,
                    submitting ? styles.predictBtnDisabled : undefined,
                  ]}
                >
                  <Ionicons name="arrow-up" size={18} color={SUNLIT_COLORS.safeFg} />
                  <Text style={[styles.predictBtnText, { color: SUNLIT_COLORS.safeFg }]}>UP</Text>
                </SpringPressable>
              </View>

              <Text style={styles.controlHint}>
                {Platform.OS === 'web'
                  ? 'Swipe chart, tap Down / Up, or press Arrow Left / Right (A / D)'
                  : settings.inputMethod === 'tilt'
                    ? 'Tilt right = UP · Tilt left = DOWN · Return to center between picks'
                    : 'Swipe right = UP · Swipe left = DOWN · or tap below'}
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
            onChange={handleUpdateIndicators}
          />
        ) : null}

        {/* Train Settings Sheet */}
        <InteractiveLiquidSheet
          testID="train-settings-sheet"
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          title="Train Controls & Feel"
          subtitle="Choose your preferred input method and tilt calibration"
          maxHeightRatio={0.78}
        >
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
            <Text style={styles.sheetSectionLabel}>Preferred Input</Text>
            <View style={styles.methodList}>
              {INPUT_METHODS.map((item) => {
                const active = settings.inputMethod === item.id
                return (
                  <SpringPressable
                    key={item.id}
                    testID={`train-setting-input-${item.id}`}
                    haptic
                    onPress={() => handleUpdateSettings({ ...settings, inputMethod: item.id })}
                    style={[styles.methodRow, active ? styles.methodRowActive : undefined]}
                  >
                    <View>
                      <Text
                        style={[styles.methodTitle, active ? styles.methodTitleActive : undefined]}
                      >
                        {item.label}
                      </Text>
                      <Text style={styles.methodHint}>{item.hint}</Text>
                    </View>
                    {active ? (
                      <Ionicons name="checkmark-circle" size={18} color={SUNLIT_COLORS.accent} />
                    ) : null}
                  </SpringPressable>
                )
              })}
            </View>

            {settings.inputMethod === 'tilt' ? (
              <>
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
              </>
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
          subtitle="Endless training recap"
          maxHeightRatio={0.78}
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
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
  },
  tfChipActive: {
    backgroundColor: SUNLIT_COLORS.elevated,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  tfChipText: {
    fontSize: 11,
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
  methodHint: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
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
