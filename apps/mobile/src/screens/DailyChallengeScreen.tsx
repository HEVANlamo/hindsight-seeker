import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  formatTicker,
  formatWordleShareText,
  INITIAL_ENDLESS_RUN_STATS,
  type AlertCondition,
  type DailyCandleCard,
  type DailyCandleOutcome,
  type DailyChallengeResponse,
  type EndlessRunStats,
  type InstinctRankTier,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle } from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { BlindCandlestickChart } from '@/src/components/BlindCandlestickChart'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import {
  loadDailyState,
  recordDailyPick,
  saveDailyState,
  type StoredDailyState,
} from '@/src/services/dailyStorage'
import {
  loadEndlessStats,
  recordEndlessResult,
  resetPracticeBankroll,
  saveEndlessStats,
} from '@/src/services/endlessStorage'
import { triggerRiskHaptic, triggerSuccessHaptic } from '@/src/services/haptics'
import {
  buildHindsightEndlessMemoText,
  buildHindsightStreakMemoText,
  type DevnetRiskMemoResult,
  isDevnetFaucetFallbackError,
  requestDevnetAirdropSol,
  sendDevnetHindsightMemo,
  SOLANA_FAUCET_URL,
} from '@/src/services/solanaTx'
import { useTiltPredict } from '@/src/services/tiltSensor'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import { syncEndlessStatsToWidget } from '@/src/widget/widgetStorage'

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1)

type ArenaMode = 'daily' | 'endless'

const ARENA_MODE_OPTIONS: readonly LiquidSegmentOption<ArenaMode>[] = [
  { value: 'daily', label: 'Daily 5', testID: 'daily-mode-daily' },
  { value: 'endless', label: 'Endless', testID: 'daily-mode-endless' },
]

export interface DailyChallengeScreenProps {
  seekerVerified?: boolean
  onStreakChange?: (streakDays: number, remainingCards: number) => void
  onEndlessStatsChange?: (bestStreak: number, rankTier: InstinctRankTier) => void
  onWatchToken?: (prefill: {
    mint: string
    symbol: string
    targetPriceUsd: number
    condition?: AlertCondition
  }) => void
}

function getCompletionVerdict(correctCount: number, totalCards: number): string {
  if (totalCards > 0 && correctCount >= totalCards) {
    return 'Market Legend'
  }
  if (correctCount >= 4) {
    return 'Sharp Instinct'
  }
  if (correctCount === 3) {
    return 'Solid Read'
  }
  if (correctCount >= 1) {
    return 'Warming Up'
  }
  return 'Contrarian Signal'
}

function formatExitOutcomeHeadline(
  guess: DailyCandleOutcome | undefined,
  outcome: DailyCandleOutcome,
  movePct: number,
): string {
  const pct = Math.abs(movePct).toFixed(1)
  if (guess === 'DUMP') {
    return outcome === 'DUMP'
      ? `Smart Exit! Saved ${pct}%`
      : `Sold Too Early! Missed +${pct}%`
  }
  return outcome === 'PUMP'
    ? `Great Hold! +${pct}%`
    : `Held Too Long! -${pct}%`
}

interface ExitAccuracyRingProps {
  correctCount: number
  totalCount: number
  size?: number
  labelText?: string
  testID?: string
}

function ExitAccuracyRing({
  correctCount,
  totalCount,
  size = 48,
  labelText,
  testID,
}: ExitAccuracyRingProps) {
  const safeTotal = Math.max(1, totalCount)
  const ratio = Math.min(1, Math.max(0, correctCount / safeTotal))
  const radius = 38
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference * (1 - ratio)
  const strokeColor =
    ratio >= 0.8
      ? SUNLIT_COLORS.safe
      : ratio >= 0.5
        ? SUNLIT_COLORS.accent
        : ratio > 0
          ? SUNLIT_COLORS.warn
          : SUNLIT_COLORS.textMuted
  const centerLabel = labelText ?? `${correctCount}/${totalCount}`
  const isCompact = size <= 64

  return (
    <View
      testID={testID}
      style={[
        styles.accuracyRingWrap,
        { width: size, height: size },
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Circle
          cx={50}
          cy={50}
          r={radius}
          stroke={SUNLIT_COLORS.recessedTrack}
          strokeWidth={isCompact ? 11 : 9}
          fill="none"
        />
        <Circle
          cx={50}
          cy={50}
          r={radius}
          stroke={strokeColor}
          strokeWidth={isCompact ? 11 : 9}
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          transform="rotate(-90 50 50)"
          fill="none"
        />
      </Svg>
      <View pointerEvents="none" style={styles.accuracyRingCenter}>
        <Text style={isCompact ? styles.accuracyRingCompactText : styles.accuracyRingHeroText}>
          {centerLabel}
        </Text>
        {!isCompact ? (
          <Text style={styles.accuracyRingCaption}>EXIT ACCURACY</Text>
        ) : null}
      </View>
    </View>
  )
}

export function DailyChallengeScreen({
  seekerVerified = false,
  onStreakChange,
  onEndlessStatsChange,
  onWatchToken,
}: DailyChallengeScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()
  const reducedMotion = useReducedMotion()

  const [arenaMode, setArenaMode] = useState<ArenaMode>('daily')

  // Daily 5 state
  const [daily, setDaily] = useState<DailyChallengeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<ApiError | Error | null>(null)
  const [storedState, setStoredState] = useState<StoredDailyState | null>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [revealedCardId, setRevealedCardId] = useState<string | null>(null)
  const [selectedTileIndex, setSelectedTileIndex] = useState(0)

  // Endless Arena state
  const [endlessCards, setEndlessCards] = useState<DailyCandleCard[]>([])
  const [endlessIndex, setEndlessIndex] = useState(0)
  const [endlessNextCursor, setEndlessNextCursor] = useState(0)
  const [endlessLoading, setEndlessLoading] = useState(false)
  const [endlessError, setEndlessError] = useState<ApiError | Error | null>(null)
  const [endlessStats, setEndlessStats] = useState<EndlessRunStats>(INITIAL_ENDLESS_RUN_STATS)
  const [endlessReveal, setEndlessReveal] = useState<{
    cardId: string
    pick: DailyCandleOutcome
    isCorrect: boolean
    pnlUsd: number
  } | null>(null)
  const endlessPrefetchingRef = useRef(false)

  // Shared On-Chain Seal & Faucet state
  const [sealBusy, setSealBusy] = useState(false)
  const [sealResult, setSealResult] = useState<DevnetRiskMemoResult | null>(null)
  const [sealError, setSealError] = useState<string | null>(null)
  const [airdropBusy, setAirdropBusy] = useState(false)
  const [airdropNotice, setAirdropNotice] = useState<string | null>(null)
  const [faucetCopiedAddress, setFaucetCopiedAddress] = useState<string | null>(null)

  const swipeX = useSharedValue(0)
  const revealAnim = useSharedValue(0)

  const loadChallenge = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiClient.getHindsightDaily()
      const persisted = await loadDailyState(data.dateKey)
      setDaily(data)
      setStoredState(persisted)

      const firstUnpicked = data.cards.findIndex((c) => !persisted.picks[c.id])
      setCurrentIndex(firstUnpicked === -1 ? data.cards.length : firstUnpicked)

      const remaining = data.cards.filter((c) => !persisted.picks[c.id]).length
      onStreakChange?.(persisted.streakDays, remaining)
    } catch (err) {
      setError(
        isApiError(err)
          ? err
          : err instanceof Error
            ? err
            : new Error('Unable to load Exit Timing Training.'),
      )
    } finally {
      setLoading(false)
    }
  }, [onStreakChange])

  const loadEndlessInitial = useCallback(async () => {
    if (endlessPrefetchingRef.current) return
    endlessPrefetchingRef.current = true
    setEndlessLoading(true)
    setEndlessError(null)
    try {
      const page = await apiClient.getHindsightEndless(0, 10)
      setEndlessCards(page.cards)
      setEndlessIndex(0)
      setEndlessNextCursor(page.nextCursor)
    } catch (err) {
      setEndlessError(
        isApiError(err)
          ? err
          : err instanceof Error
            ? err
            : new Error('Unable to load Endless Arena deck.'),
      )
    } finally {
      endlessPrefetchingRef.current = false
      setEndlessLoading(false)
    }
  }, [])

  const prefetchEndlessMore = useCallback(
    async (cursorToFetch: number) => {
      if (endlessPrefetchingRef.current) return
      endlessPrefetchingRef.current = true
      try {
        const page = await apiClient.getHindsightEndless(cursorToFetch, 10)
        setEndlessCards((prev) => [...prev, ...page.cards])
        setEndlessNextCursor(page.nextCursor)
      } catch {
        // Silent background retry next step
      } finally {
        endlessPrefetchingRef.current = false
      }
    },
    [],
  )

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadChallenge()
        void loadEndlessStats().then((loaded) => {
          if (!cancelled) {
            setEndlessStats(loaded)
            onEndlessStatsChange?.(loaded.bestStreak, loaded.rankTier)
          }
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadChallenge, onEndlessStatsChange])

  useEffect(() => {
    if (arenaMode !== 'endless' || endlessCards.length > 0 || endlessLoading) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadEndlessInitial()
      }
    })
    return () => {
      cancelled = true
    }
  }, [arenaMode, endlessCards.length, endlessLoading, loadEndlessInitial])

  useEffect(() => {
    if (arenaMode !== 'endless' || endlessCards.length === 0) {
      return
    }
    const remaining = endlessCards.length - (endlessIndex + 1)
    if (remaining > 3) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void prefetchEndlessMore(endlessNextCursor)
      }
    })
    return () => {
      cancelled = true
    }
  }, [arenaMode, endlessCards.length, endlessIndex, endlessNextCursor, prefetchEndlessMore])

  const cards = useMemo(() => daily?.cards ?? [], [daily?.cards])
  const activeCard: DailyCandleCard | null =
    currentIndex >= 0 && currentIndex < cards.length ? cards[currentIndex] : null
  const isComplete = daily !== null && cards.length > 0 && currentIndex >= cards.length
  const currentPick = activeCard && storedState ? storedState.picks[activeCard.id] ?? null : null
  const isDailyRevealed = Boolean(activeCard && (revealedCardId === activeCard.id || currentPick))

  const endlessActiveCard: DailyCandleCard | null =
    endlessIndex >= 0 && endlessIndex < endlessCards.length ? endlessCards[endlessIndex] : null
  const isEndlessRevealed = Boolean(
    endlessActiveCard && endlessReveal && endlessReveal.cardId === endlessActiveCard.id,
  )

  const animateRevealPanel = useCallback(() => {
    if (reducedMotion) {
      revealAnim.set(1)
    } else {
      revealAnim.set(0)
      revealAnim.set(
        withTiming(1, {
          duration: 650,
          easing: Easing.bezier(0.23, 1, 0.32, 1),
          reduceMotion: ReduceMotion.System,
        }),
      )
    }
  }, [reducedMotion, revealAnim])

  const handleDailyPick = useCallback(
    (guess: DailyCandleOutcome) => {
      if (!daily || !activeCard || !storedState || isDailyRevealed) {
        return
      }
      const next = recordDailyPick(
        storedState,
        daily.dateKey,
        activeCard.id,
        guess,
        activeCard.outcome,
        daily.cards.length,
      )
      setStoredState(next)
      setRevealedCardId(activeCard.id)
      void saveDailyState(next)

      const remaining = daily.cards.filter((c) => !next.picks[c.id]).length
      onStreakChange?.(next.streakDays, remaining)

      if (guess === activeCard.outcome) {
        void triggerSuccessHaptic()
      } else {
        void triggerRiskHaptic('WARN')
      }
      animateRevealPanel()
    },
    [activeCard, animateRevealPanel, daily, isDailyRevealed, onStreakChange, storedState],
  )

  const handleEndlessPick = useCallback(
    (guess: DailyCandleOutcome) => {
      if (!endlessActiveCard || isEndlessRevealed) {
        return
      }
      const outcome = recordEndlessResult(endlessStats, endlessActiveCard, guess)
      setEndlessStats(outcome.nextStats)
      setEndlessReveal({
        cardId: endlessActiveCard.id,
        pick: guess,
        isCorrect: outcome.isCorrect,
        pnlUsd: outcome.pnlUsd,
      })
      void saveEndlessStats(outcome.nextStats)
      void syncEndlessStatsToWidget(outcome.nextStats.bestStreak, outcome.nextStats.rankTier)
      onEndlessStatsChange?.(outcome.nextStats.bestStreak, outcome.nextStats.rankTier)

      if (outcome.isCorrect) {
        void triggerSuccessHaptic()
      } else {
        void triggerRiskHaptic('WARN')
      }
      animateRevealPanel()
    },
    [
      animateRevealPanel,
      endlessActiveCard,
      endlessStats,
      isEndlessRevealed,
      onEndlessStatsChange,
    ],
  )

  const handleAdvanceDaily = useCallback(() => {
    swipeX.set(0)
    revealAnim.set(0)
    setRevealedCardId(null)
    setCurrentIndex((idx) => Math.min(cards.length, idx + 1))
  }, [cards.length, revealAnim, swipeX])

  const handleAdvanceEndless = useCallback(() => {
    swipeX.set(0)
    revealAnim.set(0)
    setEndlessReveal(null)
    setSealResult(null)
    setSealError(null)
    setEndlessIndex((idx) => idx + 1)
  }, [revealAnim, swipeX])

  const handleResetBankroll = useCallback(() => {
    const resetStats = resetPracticeBankroll(endlessStats)
    setEndlessStats(resetStats)
    void saveEndlessStats(resetStats)
  }, [endlessStats])

  const currentModeCard = arenaMode === 'daily' ? activeCard : endlessActiveCard
  const currentModeRevealed = arenaMode === 'daily' ? isDailyRevealed : isEndlessRevealed
  const activeCommitPick = arenaMode === 'daily' ? handleDailyPick : handleEndlessPick
  const activeAdvance = arenaMode === 'daily' ? handleAdvanceDaily : handleAdvanceEndless

  const handleCommitFromTilt = useCallback(
    (pick: DailyCandleOutcome) => {
      if (reducedMotion) {
        swipeX.set(0)
      } else {
        swipeX.set(
          withSequence(
            withTiming(pick === 'PUMP' ? 120 : -120, {
              duration: 140,
              easing: EASE_OUT,
              reduceMotion: ReduceMotion.System,
            }),
            withSpring(0, { damping: 28, stiffness: 360, overshootClamping: true }),
          ),
        )
      }
      if (arenaMode === 'daily') {
        handleDailyPick(pick)
      } else {
        handleEndlessPick(pick)
      }
    },
    [arenaMode, handleDailyPick, handleEndlessPick, reducedMotion, swipeX],
  )

  const tilt = useTiltPredict({
    enabled: true,
    locked: !currentModeCard || currentModeRevealed,
    onCommit: handleCommitFromTilt,
  })

  const swipeCardGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(Boolean(currentModeCard))
        .activeOffsetX([-12, 12])
        .failOffsetY([-18, 18])
        .onUpdate((event) => {
          'worklet'
          swipeX.set(Math.max(-140, Math.min(140, event.translationX)))
        })
        .onEnd((event) => {
          'worklet'
          const swipedRight = event.translationX > 75 || event.velocityX > 500
          const swipedLeft = event.translationX < -75 || event.velocityX < -500
          swipeX.set(withSpring(0, { damping: 28, stiffness: 360, overshootClamping: true }))

          if (!currentModeRevealed) {
            if (swipedRight) {
              scheduleOnRN(activeCommitPick, 'PUMP')
            } else if (swipedLeft) {
              scheduleOnRN(activeCommitPick, 'DUMP')
            }
          } else if (swipedRight || swipedLeft) {
            scheduleOnRN(activeAdvance)
          }
        }),
    [activeAdvance, activeCommitPick, currentModeCard, currentModeRevealed, swipeX],
  )

  const cardSwipeStyle = useAnimatedStyle(() => {
    const dx = swipeX.get() + tilt.tiltProgress.get() * 120
    return {
      transform: [{ translateX: dx }, { rotateZ: `${(dx / 24).toFixed(2)}deg` }],
    }
  })

  const pumpStampStyle = useAnimatedStyle(() => {
    const dx = swipeX.get() + tilt.tiltProgress.get() * 120
    const opacity = dx > 16 ? Math.min(1, (dx - 16) / 64) : 0
    return {
      opacity,
      transform: [{ rotateZ: '-8deg' }, { scale: 0.92 + opacity * 0.08 }],
    }
  })

  const dumpStampStyle = useAnimatedStyle(() => {
    const dx = swipeX.get() + tilt.tiltProgress.get() * 120
    const opacity = dx < -16 ? Math.min(1, (-dx - 16) / 64) : 0
    return {
      opacity,
      transform: [{ rotateZ: '8deg' }, { scale: 0.92 + opacity * 0.08 }],
    }
  })

  const revealBadgeStyle = useAnimatedStyle(() => ({
    opacity: revealAnim.get(),
    transform: [{ scale: 0.94 + revealAnim.get() * 0.06 }],
  }))

  const resultsArray = useMemo(() => {
    if (!storedState) return []
    return cards.map((c) => Boolean(storedState.picks[c.id]?.correct))
  }, [cards, storedState])

  const shareText = useMemo(() => {
    if (!daily || !storedState) return ''
    return formatWordleShareText(
      daily.challengeNumber,
      resultsArray,
      storedState.streakDays,
      seekerVerified,
    )
  }, [daily, resultsArray, seekerVerified, storedState])

  const handleShareResult = async () => {
    if (!shareText) return
    await Share.share({
      message: `${shareText}\nPlay Hindsight Exit Timing on Solana Seeker.`,
      title: 'Hindsight Exit Timing Result',
    })
  }

  const sendSealMemo = async (memoText: string) => {
    if (sealBusy) return
    setSealBusy(true)
    setSealError(null)
    setSealResult(null)
    try {
      if (!wallet.connected) {
        await wallet.connect()
      }
      const res = await sendDevnetHindsightMemo({
        memo: memoText,
        sendInstructions: wallet.sendInstructions,
      })
      setSealResult(res)
      void triggerSuccessHaptic()
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        const msg = err instanceof Error ? err.message : 'Unable to seal record on Devnet.'
        setSealError(
          /AccountNotFound|-32002|debit|insufficient/i.test(msg)
            ? 'Your Devnet wallet needs SOL for transaction fees. Tap "Get Free Devnet SOL" below.'
            : msg,
        )
      }
    } finally {
      setSealBusy(false)
    }
  }

  const handleSealDailyStreak = async () => {
    if (!daily || !storedState) return
    const correctCountVal = resultsArray.filter(Boolean).length
    const memo = buildHindsightStreakMemoText(
      daily.challengeNumber,
      correctCountVal,
      cards.length,
      storedState.streakDays,
      seekerVerified,
    )
    await sendSealMemo(memo)
  }

  const handleSealEndlessRecord = async () => {
    const accPct =
      endlessStats.totalPlayed > 0
        ? (endlessStats.correctCount / endlessStats.totalPlayed) * 100
        : 0
    const memo = buildHindsightEndlessMemoText(
      endlessStats.bestStreak,
      endlessStats.rankTier,
      accPct,
      seekerVerified,
    )
    await sendSealMemo(memo)
  }

  const handleRequestAirdrop = async () => {
    if (airdropBusy) return
    setAirdropBusy(true)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    let walletAddr = wallet.account ? String(wallet.account.address) : ''
    try {
      const acc = wallet.account ?? (await wallet.connect())
      walletAddr = String(acc.address)
      const res = await requestDevnetAirdropSol(walletAddr)
      setAirdropNotice(`1 Devnet SOL funded (${res.signature.slice(0, 8)}...)`)
      setSealError(null)
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        const msg = err instanceof Error ? err.message : 'Devnet faucet temporarily busy.'
        if (walletAddr && isDevnetFaucetFallbackError(err)) {
          Clipboard.setString(walletAddr)
          setFaucetCopiedAddress(walletAddr)
          setAirdropNotice('Devnet faucet is temporarily busy — wallet address copied.')
        } else {
          setAirdropNotice(msg)
        }
      }
    } finally {
      setAirdropBusy(false)
    }
  }

  const handleOpenWebFaucet = async () => {
    if (faucetCopiedAddress) {
      Clipboard.setString(faucetCopiedAddress)
    }
    await WebBrowser.openBrowserAsync(SOLANA_FAUCET_URL)
  }

  const streakDays = storedState?.streakDays ?? 0
  const correctCount = useMemo(() => resultsArray.filter(Boolean).length, [resultsArray])
  const totalCardsCount = cards.length > 0 ? cards.length : 5
  const completionVerdict = getCompletionVerdict(correctCount, cards.length)
  const safeSelectedTileIdx =
    cards.length > 0 ? Math.max(0, Math.min(cards.length - 1, selectedTileIndex)) : 0
  const selectedTileCard = cards[safeSelectedTileIdx] ?? null
  const selectedTilePick =
    selectedTileCard && storedState ? storedState.picks[selectedTileCard.id] ?? null : null
  const isFever = endlessStats.comboMultiplier >= 3

  const endlessAccPct =
    endlessStats.totalPlayed > 0
      ? Math.round((endlessStats.correctCount / endlessStats.totalPlayed) * 100)
      : 0

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="daily-screen"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headerRow}>
            <View style={styles.headerTitleGroup}>
              <ExitAccuracyRing
                testID={
                  arenaMode === 'daily' && isComplete
                    ? 'daily-header-accuracy-ring'
                    : 'daily-accuracy-ring'
                }
                correctCount={arenaMode === 'endless' ? endlessStats.correctCount : correctCount}
                totalCount={
                  arenaMode === 'endless'
                    ? Math.max(1, endlessStats.totalPlayed)
                    : totalCardsCount
                }
                labelText={
                  arenaMode === 'endless'
                    ? `${endlessAccPct}%`
                    : `${correctCount}/${totalCardsCount}`
                }
                size={46}
              />
              <View>
                <Text style={styles.overline}>
                  {arenaMode === 'endless' ? 'ENDLESS EXIT TRAINING' : 'EXIT TIMING TRAINER'}
                </Text>
                <Text style={styles.titleText}>
                  {arenaMode === 'endless'
                    ? `${endlessStats.rankTier} Instinct`
                    : daily
                      ? `HINDSIGHT #${String(daily.challengeNumber).padStart(3, '0')}`
                      : 'Loading...'}
                </Text>
              </View>
            </View>

            <GlassPill testID="daily-streak-pill" tone="warn" active style={styles.streakPill}>
              <Ionicons name="flame" size={14} color={SUNLIT_COLORS.warnFg} />
              <Text style={styles.streakText}>
                {arenaMode === 'endless' ? `${endlessStats.currentStreak}` : `${streakDays}d`}
              </Text>
            </GlassPill>
          </View>

          <LiquidSegmentedControl
            testID="daily-mode-control"
            options={ARENA_MODE_OPTIONS}
            value={arenaMode}
            onChange={(nextMode) => {
              setArenaMode(nextMode)
              setSealResult(null)
              setSealError(null)
              swipeX.set(0)
            }}
          />

          {arenaMode === 'daily' ? (
            <>
              {/* 5-dot progress strip */}
              {cards.length > 0 ? (
                <View style={styles.progressRow}>
                  {cards.map((card, idx) => {
                    const pick = storedState?.picks[card.id]
                    const dotColor = pick
                      ? pick.correct
                        ? SUNLIT_COLORS.safe
                        : SUNLIT_COLORS.danger
                      : idx === currentIndex
                        ? SUNLIT_COLORS.accent
                        : SUNLIT_COLORS.recessedTrack
                    return <View key={card.id} style={[styles.progressDot, { backgroundColor: dotColor }]} />
                  })}
                </View>
              ) : null}

              {loading ? (
                <GlassCard variant="hero" style={styles.centerCard}>
                  <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                  <Text style={styles.subtitleText}>Loading 5 live Solana exit scenarios...</Text>
                </GlassCard>
              ) : error && !daily ? (
                <ErrorStateCard
                  kind={
                    isApiError(error) && error.kind === 'OFFLINE'
                      ? 'offline'
                      : isApiError(error) && error.kind === 'RATE_LIMITED'
                        ? 'rate_limited'
                        : 'generic'
                  }
                  retryAfterSeconds={isApiError(error) ? error.retryAfterSeconds : undefined}
                  title="Exit Trainer Unavailable"
                  message={error.message}
                  onRetry={() => void loadChallenge()}
                />
              ) : isComplete ? (
                <GlassCard testID="daily-completion-card" variant="hero" style={styles.completionCard}>
                  <View style={styles.celebrationHero}>
                    <View pointerEvents="none" style={styles.radialGlow} />

                    <ExitAccuracyRing
                      testID="daily-accuracy-ring"
                      correctCount={correctCount}
                      totalCount={cards.length}
                      labelText={`${correctCount}/${cards.length}`}
                      size={136}
                    />

                    <Text testID="daily-completion-score" style={styles.completionScore}>
                      {`${correctCount} / ${cards.length}`}
                    </Text>
                    <Text testID="daily-completion-verdict" style={styles.completionVerdict}>
                      {completionVerdict}
                    </Text>

                    <View style={styles.completionMetaRow}>
                      <GlassPill tone="warn" active style={styles.completionMetaPill}>
                        <Ionicons name="flame" size={13} color={SUNLIT_COLORS.warnFg} />
                        <Text style={styles.completionMetaWarnText}>{`${streakDays}d Streak`}</Text>
                      </GlassPill>
                      {seekerVerified ? (
                        <GlassPill tone="safe" active style={styles.completionMetaPill}>
                          <Ionicons name="shield-checkmark" size={13} color={SUNLIT_COLORS.safeFg} />
                          <Text style={styles.completionMetaSafeText}>Seeker SGT</Text>
                        </GlassPill>
                      ) : null}
                    </View>
                  </View>

                  <View testID="daily-round-tiles-row" style={styles.tilesRow}>
                    {cards.map((card, idx) => {
                      const pick = storedState?.picks[card.id]
                      const isCorrect = Boolean(pick?.correct)
                      const isSelected = idx === safeSelectedTileIdx
                      return (
                        <SpringPressable
                          key={card.id}
                          testID={`daily-round-tile-${idx}`}
                          haptic
                          onPress={() => setSelectedTileIndex(idx)}
                          style={[
                            styles.roundTile,
                            isCorrect ? styles.roundTileSafe : styles.roundTileDanger,
                            isSelected ? styles.roundTileSelected : undefined,
                          ]}
                        >
                          <Ionicons
                            name={isCorrect ? 'checkmark-circle' : 'close-circle'}
                            size={18}
                            color={isCorrect ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger}
                          />
                          <Text numberOfLines={1} style={styles.roundTileTicker}>
                            {formatTicker(card.symbol)}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.roundTileMove,
                              { color: card.movePct >= 0 ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.dangerFg },
                            ]}
                          >
                            {formatPct(card.movePct)}
                          </Text>
                        </SpringPressable>
                      )
                    })}
                  </View>

                  {selectedTileCard ? (
                    <View testID="daily-selected-tile-summary" style={styles.tileSummaryBar}>
                      <View style={styles.tileSummaryCopy}>
                        <Text numberOfLines={1} style={styles.tileSummaryTitle}>
                          {`${formatTicker(selectedTileCard.symbol)} · ${
                            selectedTileCard.outcome === 'DUMP' ? 'SELL NOW' : 'HOLD'
                          } ${formatPct(selectedTileCard.movePct)}`}
                        </Text>
                        <Text numberOfLines={1} style={styles.tileSummaryMeta}>
                          {`Liq ${formatCompactUsd(selectedTileCard.liquidityUsd)} · $1k Slip ${
                            selectedTileCard.exit1kSlippagePct !== null
                              ? `${selectedTileCard.exit1kSlippagePct.toFixed(2)}%`
                              : '--'
                          }${
                            selectedTilePick
                              ? ` · Picked ${selectedTilePick.guess === 'DUMP' ? 'SELL NOW' : 'HOLD'}`
                              : ''
                          }`}
                        </Text>
                      </View>

                      {onWatchToken ? (
                        <GlassPill
                          testID="daily-tile-watch-btn"
                          tone="accent"
                          active
                          onPress={() => {
                            const lastClose =
                              selectedTileCard.revealCandles[
                                selectedTileCard.revealCandles.length - 1
                              ]?.close ?? 0.5
                            const anchorClose =
                              selectedTileCard.visibleCandles[
                                selectedTileCard.visibleCandles.length - 1
                              ]?.close ?? lastClose
                            onWatchToken({
                              mint: selectedTileCard.mint,
                              symbol: selectedTileCard.symbol,
                              targetPriceUsd: lastClose,
                              condition: lastClose >= anchorClose ? 'above' : 'below',
                            })
                          }}
                          style={styles.tileWatchPill}
                        >
                          <Ionicons name="notifications-outline" size={14} color={SUNLIT_COLORS.accent} />
                          <Text style={styles.watchBtnText}>Alarm</Text>
                        </GlassPill>
                      ) : null}
                    </View>
                  ) : null}

                  <SpringPressable
                    testID="daily-enter-endless-btn"
                    haptic
                    onPress={() => setArenaMode('endless')}
                    style={styles.enterEndlessBtn}
                  >
                    <Ionicons name="infinite-outline" size={18} color="#FFFFFF" />
                    <Text style={styles.primaryBtnText}>Enter Endless Arena →</Text>
                  </SpringPressable>

                  <View style={styles.completionActions}>
                    <SpringPressable
                      testID="daily-share-result-btn"
                      onPress={handleShareResult}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="share-social-outline" size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>Share Result</Text>
                    </SpringPressable>

                    <GlassPill
                      testID="daily-seal-streak-btn"
                      frosted
                      disabled={sealBusy}
                      onPress={handleSealDailyStreak}
                      style={[styles.frostedSealBtn, sealBusy ? styles.disabled : undefined]}
                    >
                      {sealBusy ? (
                        <ActivityIndicator size="small" color={SUNLIT_COLORS.textPrimary} />
                      ) : (
                        <Ionicons name="ribbon-outline" size={17} color={SUNLIT_COLORS.textPrimary} />
                      )}
                      <Text style={styles.frostedSealBtnText}>Seal Daily Streak On-Chain</Text>
                    </GlassPill>
                  </View>
                </GlassCard>
              ) : activeCard ? (
                <GestureDetector gesture={swipeCardGesture}>
                  <Animated.View style={cardSwipeStyle}>
                    <GlassCard testID="daily-mystery-card" variant="hero" style={styles.challengeCard}>
                      {!isDailyRevealed ? (
                        <>
                          <Animated.View
                            pointerEvents="none"
                            testID="daily-pump-stamp"
                            style={[styles.cornerStamp, styles.pumpStamp, pumpStampStyle]}
                          >
                            <Text style={[styles.cornerStampText, { color: SUNLIT_COLORS.safeFg }]}>
                              HOLD
                            </Text>
                          </Animated.View>
                          <Animated.View
                            pointerEvents="none"
                            testID="daily-dump-stamp"
                            style={[styles.cornerStamp, styles.dumpStamp, dumpStampStyle]}
                          >
                            <Text style={[styles.cornerStampText, { color: SUNLIT_COLORS.dangerFg }]}>
                              SELL NOW
                            </Text>
                          </Animated.View>
                        </>
                      ) : null}

                      <View style={styles.cardHeaderRow}>
                        <Text testID="daily-pool-title" style={styles.poolTitle}>
                          {isDailyRevealed
                            ? `${formatTicker(activeCard.symbol)} · ${activeCard.name}`
                            : `Mystery Pool ${currentIndex + 1}/${cards.length}`}
                        </Text>
                        <GlassPill
                          tone={
                            isDailyRevealed
                              ? activeCard.outcome === 'PUMP'
                                ? 'safe'
                                : 'danger'
                              : 'neutral'
                          }
                          active={isDailyRevealed}
                        >
                          <Text style={styles.outcomeBadgeText}>
                            {isDailyRevealed
                              ? `${activeCard.outcome === 'DUMP' ? 'SELL' : 'HOLD'} ${formatPct(activeCard.movePct)}`
                              : 'LIVE EXIT CALL'}
                          </Text>
                        </GlassPill>
                      </View>

                      <BlindCandlestickChart
                        visibleCandles={activeCard.visibleCandles}
                        revealCandles={activeCard.revealCandles}
                        revealed={isDailyRevealed}
                        outcome={activeCard.outcome}
                        movePct={activeCard.movePct}
                      />

                      {!isDailyRevealed ? (
                        <>
                          <View testID="train-prompt-banner" style={styles.promptBanner}>
                            <Text style={styles.promptBannerText}>
                              You hold $1,000 right now · SELL NOW or HOLD for 6h?
                            </Text>
                          </View>
                          <View style={styles.guessRow}>
                            <GlassPill
                              testID="daily-pick-dump"
                              tone="danger"
                              active
                              onPress={() => handleDailyPick('DUMP')}
                              style={styles.guessPill}
                            >
                              <Ionicons name="exit-outline" size={18} color={SUNLIT_COLORS.dangerFg} />
                              <Text style={[styles.guessText, { color: SUNLIT_COLORS.dangerFg }]}>
                                SELL NOW
                              </Text>
                            </GlassPill>

                            <GlassPill
                              testID="daily-pick-pump"
                              tone="safe"
                              active
                              onPress={() => handleDailyPick('PUMP')}
                              style={styles.guessPill}
                            >
                              <Ionicons name="trending-up" size={18} color={SUNLIT_COLORS.safeFg} />
                              <Text style={[styles.guessText, { color: SUNLIT_COLORS.safeFg }]}>
                                HOLD
                              </Text>
                            </GlassPill>
                          </View>
                        </>
                      ) : (
                        <Animated.View testID="daily-reveal-panel" style={[styles.revealPanel, revealBadgeStyle]}>
                          <Text style={styles.revealVerdict}>
                            {formatExitOutcomeHeadline(
                              currentPick?.guess,
                              activeCard.outcome,
                              activeCard.movePct,
                            )}
                          </Text>

                          <View style={styles.metaRow}>
                            <Text style={styles.metaText}>
                              Pool Liq: {formatCompactUsd(activeCard.liquidityUsd)}
                            </Text>
                            <Text style={styles.metaText}>
                              $1k Slippage:{' '}
                              {activeCard.exit1kSlippagePct !== null
                                ? `${activeCard.exit1kSlippagePct.toFixed(2)}%`
                                : '--'}
                            </Text>
                          </View>
                          <Text style={styles.riskLabel}>{activeCard.quickRiskLabel}</Text>

                          <View style={styles.revealActions}>
                            {onWatchToken ? (
                              <GlassPill
                                testID="daily-watch-token-btn"
                                onPress={() => {
                                  const lastClose =
                                    activeCard.revealCandles[activeCard.revealCandles.length - 1]
                                      ?.close ?? 0.5
                                  const anchorClose =
                                    activeCard.visibleCandles[activeCard.visibleCandles.length - 1]
                                      ?.close ?? lastClose
                                  onWatchToken({
                                    mint: activeCard.mint,
                                    symbol: activeCard.symbol,
                                    targetPriceUsd: lastClose,
                                    condition: lastClose >= anchorClose ? 'above' : 'below',
                                  })
                                }}
                                style={styles.watchBtn}
                              >
                                <Ionicons name="notifications-outline" size={15} color={SUNLIT_COLORS.accent} />
                                <Text style={styles.watchBtnText}>Set Alarm</Text>
                              </GlassPill>
                            ) : null}

                            <SpringPressable
                              testID="daily-next-card-btn"
                              onPress={handleAdvanceDaily}
                              style={styles.nextBtn}
                            >
                              <Text style={styles.nextBtnText}>
                                {currentIndex + 1 >= cards.length ? 'View Results' : 'Next Pool'}
                              </Text>
                              <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
                            </SpringPressable>
                          </View>
                        </Animated.View>
                      )}
                    </GlassCard>
                  </Animated.View>
                </GestureDetector>
              ) : null}
            </>
          ) : (
            /* ENDLESS EXIT TRAINING */
            <>
              <View testID="endless-hud" style={styles.hudCard}>
                <View style={styles.hudMetricsRow}>
                  <View style={styles.hudItem}>
                    <Text style={styles.hudLabel}>STREAK</Text>
                    <Text testID="endless-streak-text" style={styles.hudValue}>
                      {`${endlessStats.currentStreak} (Best ${endlessStats.bestStreak})`}
                    </Text>
                  </View>

                  {endlessStats.comboMultiplier >= 2 ? (
                    <View
                      testID="endless-combo-pill"
                      style={[
                        styles.hudComboPill,
                        isFever ? styles.hudComboPillFever : styles.hudComboPillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.hudComboText,
                          { color: isFever ? SUNLIT_COLORS.warnFg : SUNLIT_COLORS.accent },
                        ]}
                      >
                        {endlessStats.comboMultiplier >= 5
                          ? '5× Fever'
                          : `${endlessStats.comboMultiplier}×`}
                      </Text>
                    </View>
                  ) : null}

                  <View style={[styles.hudItem, { alignItems: 'flex-end' }]}>
                    <Text style={styles.hudLabel}>PRACTICE</Text>
                    <Text testID="endless-bankroll-text" style={styles.hudValue}>
                      {formatUsd(endlessStats.practiceBankrollUsd)}
                    </Text>
                  </View>
                </View>

                {endlessStats.practiceBankrollUsd <= 100 || endlessStats.bestStreak >= 1 ? (
                  <View style={styles.hudActionRow}>
                    {endlessStats.practiceBankrollUsd <= 100 ? (
                      <GlassPill
                        testID="endless-reset-bankroll-btn"
                        tone="warn"
                        active
                        onPress={handleResetBankroll}
                        style={styles.smallHudPill}
                      >
                        <Ionicons name="refresh" size={13} color={SUNLIT_COLORS.warnFg} />
                        <Text style={[styles.smallHudPillText, { color: SUNLIT_COLORS.warnFg }]}>
                          Reset $1,000
                        </Text>
                      </GlassPill>
                    ) : null}

                    {endlessStats.bestStreak >= 1 ? (
                      <GlassPill
                        testID="endless-seal-record-btn"
                        disabled={sealBusy}
                        onPress={handleSealEndlessRecord}
                        style={styles.smallHudPill}
                      >
                        <Ionicons name="ribbon-outline" size={13} color={SUNLIT_COLORS.textPrimary} />
                        <Text style={styles.smallHudPillText}>Seal Record</Text>
                      </GlassPill>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {endlessLoading && !endlessActiveCard ? (
                <GlassCard variant="hero" style={styles.centerCard}>
                  <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                  <Text style={styles.subtitleText}>Loading real Solana Endless Pool deck...</Text>
                </GlassCard>
              ) : endlessError && !endlessActiveCard ? (
                <ErrorStateCard
                  kind={
                    isApiError(endlessError) && endlessError.kind === 'OFFLINE'
                      ? 'offline'
                      : isApiError(endlessError) && endlessError.kind === 'RATE_LIMITED'
                        ? 'rate_limited'
                        : 'generic'
                  }
                  retryAfterSeconds={
                    isApiError(endlessError) ? endlessError.retryAfterSeconds : undefined
                  }
                  title="Endless Arena Unavailable"
                  message={endlessError.message}
                  onRetry={() => void loadEndlessInitial()}
                />
              ) : endlessActiveCard ? (
                <GestureDetector gesture={swipeCardGesture}>
                  <Animated.View style={cardSwipeStyle}>
                    <GlassCard
                      testID="endless-mystery-card"
                      variant="hero"
                      style={[
                        styles.challengeCard,
                        isFever ? styles.feverCardBorder : undefined,
                      ]}
                    >
                      {!isEndlessRevealed ? (
                        <>
                          <Animated.View
                            pointerEvents="none"
                            testID="endless-pump-stamp"
                            style={[styles.cornerStamp, styles.pumpStamp, pumpStampStyle]}
                          >
                            <Text style={[styles.cornerStampText, { color: SUNLIT_COLORS.safeFg }]}>
                              HOLD
                            </Text>
                          </Animated.View>
                          <Animated.View
                            pointerEvents="none"
                            testID="endless-dump-stamp"
                            style={[styles.cornerStamp, styles.dumpStamp, dumpStampStyle]}
                          >
                            <Text style={[styles.cornerStampText, { color: SUNLIT_COLORS.dangerFg }]}>
                              SELL NOW
                            </Text>
                          </Animated.View>
                        </>
                      ) : null}

                      <View style={styles.cardHeaderRow}>
                        <Text testID="endless-pool-title" style={styles.poolTitle}>
                          {isEndlessRevealed
                            ? `${formatTicker(endlessActiveCard.symbol)} · ${endlessActiveCard.name}`
                            : `Mystery Pool #${endlessIndex + 1}`}
                        </Text>
                        <GlassPill
                          tone={
                            isEndlessRevealed
                              ? endlessActiveCard.outcome === 'PUMP'
                                ? 'safe'
                                : 'danger'
                              : isFever
                                ? 'warn'
                                : 'neutral'
                          }
                          active={isEndlessRevealed || isFever}
                        >
                          <Text style={styles.outcomeBadgeText}>
                            {isEndlessRevealed
                              ? `${endlessActiveCard.outcome === 'DUMP' ? 'SELL' : 'HOLD'} ${formatPct(endlessActiveCard.movePct)}`
                              : isFever
                                ? 'FEVER ACTIVE'
                                : 'LIVE EXIT CALL'}
                          </Text>
                        </GlassPill>
                      </View>

                      <BlindCandlestickChart
                        visibleCandles={endlessActiveCard.visibleCandles}
                        revealCandles={endlessActiveCard.revealCandles}
                        revealed={isEndlessRevealed}
                        outcome={endlessActiveCard.outcome}
                        movePct={endlessActiveCard.movePct}
                      />

                      {!isEndlessRevealed ? (
                        <>
                          <View testID="train-prompt-banner" style={styles.promptBanner}>
                            <Text style={styles.promptBannerText}>
                              You hold $1,000 right now · SELL NOW or HOLD for 6h?
                            </Text>
                          </View>
                          <View style={styles.guessRow}>
                            <GlassPill
                              testID="endless-pick-dump"
                              tone="danger"
                              active
                              onPress={() => handleEndlessPick('DUMP')}
                              style={styles.guessPill}
                            >
                              <Ionicons name="exit-outline" size={18} color={SUNLIT_COLORS.dangerFg} />
                              <Text style={[styles.guessText, { color: SUNLIT_COLORS.dangerFg }]}>
                                SELL NOW
                              </Text>
                            </GlassPill>

                            <GlassPill
                              testID="endless-pick-pump"
                              tone="safe"
                              active
                              onPress={() => handleEndlessPick('PUMP')}
                              style={styles.guessPill}
                            >
                              <Ionicons name="trending-up" size={18} color={SUNLIT_COLORS.safeFg} />
                              <Text style={[styles.guessText, { color: SUNLIT_COLORS.safeFg }]}>
                                HOLD
                              </Text>
                            </GlassPill>
                          </View>
                        </>
                      ) : endlessReveal ? (
                        <Animated.View testID="endless-reveal-panel" style={[styles.revealPanel, revealBadgeStyle]}>
                          <View style={styles.endlessOutcomeRow}>
                            <Text style={styles.revealVerdict}>
                              {formatExitOutcomeHeadline(
                                endlessReveal.pick,
                                endlessActiveCard.outcome,
                                endlessActiveCard.movePct,
                              )}
                            </Text>
                            <Text
                              testID="endless-pnl-text"
                              style={[
                                styles.endlessPnlText,
                                {
                                  color:
                                    endlessReveal.pnlUsd >= 0
                                      ? SUNLIT_COLORS.safeFg
                                      : SUNLIT_COLORS.dangerFg,
                                },
                              ]}
                            >
                              {endlessReveal.pnlUsd >= 0
                                ? `+${formatUsd(endlessReveal.pnlUsd)}`
                                : formatUsd(endlessReveal.pnlUsd)}
                            </Text>
                          </View>

                          <View style={styles.metaRow}>
                            <Text style={styles.metaText}>
                              Pool Liq: {formatCompactUsd(endlessActiveCard.liquidityUsd)}
                            </Text>
                            <Text style={styles.metaText}>
                              $1k Slippage:{' '}
                              {endlessActiveCard.exit1kSlippagePct !== null
                                ? `${endlessActiveCard.exit1kSlippagePct.toFixed(2)}%`
                                : '--'}
                            </Text>
                          </View>

                          <View style={styles.revealActions}>
                            {onWatchToken ? (
                              <GlassPill
                                testID="endless-watch-token-btn"
                                onPress={() => {
                                  const lastClose =
                                    endlessActiveCard.revealCandles[
                                      endlessActiveCard.revealCandles.length - 1
                                    ]?.close ?? 0.5
                                  const anchorClose =
                                    endlessActiveCard.visibleCandles[
                                      endlessActiveCard.visibleCandles.length - 1
                                    ]?.close ?? lastClose
                                  onWatchToken({
                                    mint: endlessActiveCard.mint,
                                    symbol: endlessActiveCard.symbol,
                                    targetPriceUsd: lastClose,
                                    condition: lastClose >= anchorClose ? 'above' : 'below',
                                  })
                                }}
                                style={styles.watchBtn}
                              >
                                <Ionicons name="notifications-outline" size={15} color={SUNLIT_COLORS.accent} />
                                <Text style={styles.watchBtnText}>Set Alarm</Text>
                              </GlassPill>
                            ) : null}

                            <SpringPressable
                              testID="endless-next-card-btn"
                              onPress={handleAdvanceEndless}
                              style={styles.nextBtn}
                            >
                              <Text style={styles.nextBtnText}>Next Chart</Text>
                              <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
                            </SpringPressable>
                          </View>
                        </Animated.View>
                      ) : null}
                    </GlassCard>
                  </Animated.View>
                </GestureDetector>
              ) : null}
            </>
          )}

          {sealResult ? (
            <GlassCard style={styles.sealFeedbackCard}>
              <Text selectable style={styles.sealMemoText}>
                {sealResult.memo}
              </Text>
              <SpringPressable
                onPress={() => void Linking.openURL(sealResult.explorerUrl)}
                style={styles.linkRow}
              >
                <Ionicons name="open-outline" size={15} color={SUNLIT_COLORS.accent} />
                <Text style={styles.linkText}>View on Solscan</Text>
              </SpringPressable>
            </GlassCard>
          ) : null}

          {sealError ? (
            <GlassCard style={styles.sealFeedbackCard}>
              <Text selectable style={styles.errorText}>
                {sealError}
              </Text>
              <SpringPressable
                testID="daily-airdrop-btn"
                disabled={airdropBusy}
                onPress={handleRequestAirdrop}
                style={styles.linkRow}
              >
                <Ionicons name="water-outline" size={15} color={SUNLIT_COLORS.accent} />
                <Text style={styles.linkText}>
                  {airdropBusy ? 'Requesting SOL...' : 'Get Free Devnet SOL'}
                </Text>
              </SpringPressable>
            </GlassCard>
          ) : null}

          {airdropNotice ? (
            <Text selectable style={styles.noticeText}>
              {airdropNotice}
            </Text>
          ) : null}

          {faucetCopiedAddress ? (
            <GlassPill
              testID="daily-open-faucet-btn"
              tone="accent"
              active
              frosted
              onPress={handleOpenWebFaucet}
              style={styles.faucetPill}
            >
              <Ionicons name="open-outline" size={14} color={SUNLIT_COLORS.accent} />
              <Text style={styles.linkText}>Open Solana Faucet (Address Copied)</Text>
            </GlassPill>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>
      </SafeAreaView>
    </AmbientBackdrop>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  accuracyRingWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accuracyRingCenter: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accuracyRingCompactText: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  accuracyRingHeroText: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  accuracyRingCaption: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: SUNLIT_COLORS.textMuted,
  },
  overline: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: SUNLIT_COLORS.textMuted,
  },
  titleText: {
    fontSize: 20,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  streakPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 5,
  },
  streakText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.warnFg,
    ...TABULAR_NUMS_STYLE,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 6,
  },
  progressDot: {
    flex: 1,
    height: 5,
    borderRadius: 3,
  },
  centerCard: {
    alignItems: 'center',
    paddingVertical: 36,
    gap: 10,
  },
  subtitleText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  challengeCard: {
    position: 'relative',
    gap: 12,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  cornerStamp: {
    position: 'absolute',
    top: 16,
    zIndex: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 2,
  },
  pumpStamp: {
    left: 16,
    backgroundColor: 'rgba(220, 252, 231, 0.94)',
    borderColor: SUNLIT_COLORS.safe,
  },
  dumpStamp: {
    right: 16,
    backgroundColor: 'rgba(255, 228, 230, 0.94)',
    borderColor: SUNLIT_COLORS.danger,
  },
  cornerStampText: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
  },
  feverCardBorder: {
    borderWidth: 2,
    borderColor: '#F59E0B',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  poolTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  outcomeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  promptBanner: {
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  promptBannerText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    textAlign: 'center',
    ...TABULAR_NUMS_STYLE,
  },
  guessRow: {
    flexDirection: 'row',
    gap: 12,
  },
  guessPill: {
    flex: 1,
    minHeight: 48,
    gap: 6,
  },
  guessText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  revealPanel: {
    gap: 8,
    paddingTop: 4,
  },
  endlessOutcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  endlessPnlText: {
    fontSize: 15,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  revealVerdict: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  riskLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  revealActions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
  watchBtn: {
    minHeight: 44,
    gap: 6,
    paddingHorizontal: 14,
  },
  watchBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  nextBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  nextBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  hudCard: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  hudMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  hudItem: {
    gap: 1,
  },
  hudLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: SUNLIT_COLORS.textMuted,
  },
  hudValue: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  hudComboPill: {
    minHeight: 28,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hudComboPillActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.36)',
  },
  hudComboPillFever: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.45)',
    boxShadow: '0 0 12px rgba(245, 158, 11, 0.35)',
  },
  hudComboText: {
    fontSize: 12,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  hudActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  smallHudPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 5,
  },
  smallHudPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  completionCard: {
    alignItems: 'stretch',
    gap: 14,
  },
  celebrationHero: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    paddingTop: 6,
    gap: 6,
  },
  radialGlow: {
    position: 'absolute',
    top: 4,
    width: 152,
    height: 152,
    borderRadius: 76,
    backgroundColor: 'rgba(22, 163, 74, 0.09)',
  },
  completionScore: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  completionVerdict: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  completionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  completionMetaPill: {
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 5,
  },
  completionMetaWarnText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.warnFg,
    ...TABULAR_NUMS_STYLE,
  },
  completionMetaSafeText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  tilesRow: {
    flexDirection: 'row',
    gap: 6,
  },
  roundTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: 1,
    gap: 4,
  },
  roundTileSafe: {
    backgroundColor: 'rgba(220, 252, 231, 0.56)',
    borderColor: 'rgba(22, 163, 74, 0.25)',
  },
  roundTileDanger: {
    backgroundColor: 'rgba(255, 228, 230, 0.56)',
    borderColor: 'rgba(220, 38, 38, 0.24)',
  },
  roundTileSelected: {
    borderWidth: 2,
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  roundTileTicker: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  roundTileMove: {
    fontSize: 10,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  tileSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  tileSummaryCopy: {
    flex: 1,
    gap: 2,
  },
  tileSummaryTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  tileSummaryMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  tileWatchPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 4,
  },
  enterEndlessBtn: {
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safe,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  completionActions: {
    width: '100%',
    gap: 10,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  frostedSealBtn: {
    minHeight: 46,
    width: '100%',
    gap: 8,
  },
  frostedSealBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  faucetPill: {
    alignSelf: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sealFeedbackCard: {
    gap: 6,
  },
  sealMemoText: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
    textAlign: 'center',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  disabled: {
    opacity: 0.5,
  },
})
