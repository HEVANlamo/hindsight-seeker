import { Ionicons } from '@expo/vector-icons'
import {
  formatTicker,
  type DailyCandleCard,
  type DailyCandleOutcome,
} from '@tapcheck/shared'
import React, { type ComponentRef } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { formatPct, SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export type ExitAccuracySegmentState = 'correct' | 'wrong' | 'pending'

export interface ExitAccuracyRingProps {
  correctCount: number
  totalCount: number
  segmentStates?: readonly ExitAccuracySegmentState[]
  ringStyle?: 'auto' | 'segments' | 'arc'
  size?: number
  strokeWidth?: number
  labelText?: string
  showCaption?: boolean
  testID?: string
}

const RING_CENTER = 50
const RING_RADIUS = 40
const SEGMENT_GAP_DEG = 12
const SEGMENT_WRONG_COLOR = 'rgba(220, 38, 38, 0.30)'
const SEGMENT_PENDING_COLOR = 'rgba(11, 18, 32, 0.10)'

function describeSvgArc(
  cx: number,
  cy: number,
  r: number,
  startAngleDeg: number,
  endAngleDeg: number,
): string {
  const startRad = ((startAngleDeg - 90) * Math.PI) / 180
  const endRad = ((endAngleDeg - 90) * Math.PI) / 180
  const x1 = cx + r * Math.cos(startRad)
  const y1 = cy + r * Math.sin(startRad)
  const x2 = cx + r * Math.cos(endRad)
  const y2 = cy + r * Math.sin(endRad)
  const sweepDeg = endAngleDeg - startAngleDeg
  const largeArcFlag = sweepDeg > 180 ? 1 : 0
  return `M ${x1.toFixed(3)} ${y1.toFixed(3)} A ${r} ${r} 0 ${largeArcFlag} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`
}

function getSegmentColor(state: ExitAccuracySegmentState): string {
  if (state === 'correct') {
    return SUNLIT_COLORS.safe
  }
  if (state === 'wrong') {
    return SEGMENT_WRONG_COLOR
  }
  return SEGMENT_PENDING_COLOR
}

/**
 * Vector circular accuracy ring used across Train header and PNG share card.
 */
export function ExitAccuracyRing({
  correctCount,
  totalCount,
  segmentStates,
  ringStyle = 'auto',
  size = 46,
  strokeWidth,
  labelText,
  showCaption,
  testID,
}: ExitAccuracyRingProps) {
  const safeTotal = Math.max(1, Math.floor(totalCount))
  const safeCorrect = Math.max(0, Math.min(safeTotal, Math.floor(correctCount)))
  const ratio = Math.min(1, Math.max(0, safeCorrect / safeTotal))
  const useSegments = ringStyle === 'segments' || (ringStyle === 'auto' && safeTotal <= 5)

  const centerLabel = labelText ?? `${correctCount}/${totalCount}`
  const isCompact = size <= 64
  const resolvedStroke = strokeWidth ?? (size <= 46 ? 4 : isCompact ? 5 : 7)
  const shouldShowCaption = showCaption ?? (!isCompact && size >= 110)

  const arcColor = ratio >= 0.7 ? SUNLIT_COLORS.safe : SUNLIT_COLORS.accent

  const discreteSegments = useSegments
    ? Array.from({ length: safeTotal }, (_, idx) => {
        const state: ExitAccuracySegmentState =
          segmentStates && segmentStates.length > 0
            ? (segmentStates[idx] ?? 'pending')
            : idx < safeCorrect
              ? 'correct'
              : 'pending'
        const pitchDeg = 360 / safeTotal
        const startDeg = idx * pitchDeg + SEGMENT_GAP_DEG / 2
        const endDeg = (idx + 1) * pitchDeg - SEGMENT_GAP_DEG / 2
        return {
          idx,
          color: getSegmentColor(state),
          path:
            safeTotal === 1
              ? null
              : describeSvgArc(RING_CENTER, RING_CENTER, RING_RADIUS, startDeg, endDeg),
        }
      })
    : null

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
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_RADIUS}
          stroke={useSegments ? 'none' : SEGMENT_PENDING_COLOR}
          strokeWidth={useSegments ? 0 : resolvedStroke}
          fill="rgba(255, 255, 255, 0.72)"
        />
        {useSegments && discreteSegments ? (
          discreteSegments.map((seg) =>
            seg.path === null ? (
              <Circle
                key={seg.idx}
                cx={RING_CENTER}
                cy={RING_CENTER}
                r={RING_RADIUS}
                stroke={seg.color}
                strokeWidth={resolvedStroke}
                fill="none"
              />
            ) : (
              <Path
                key={seg.idx}
                d={seg.path}
                stroke={seg.color}
                strokeWidth={resolvedStroke}
                strokeLinecap="round"
                fill="none"
              />
            ),
          )
        ) : ratio >= 0.999 ? (
          <Circle
            cx={RING_CENTER}
            cy={RING_CENTER}
            r={RING_RADIUS}
            stroke={arcColor}
            strokeWidth={resolvedStroke}
            fill="none"
          />
        ) : ratio > 0 ? (
          <Path
            d={describeSvgArc(RING_CENTER, RING_CENTER, RING_RADIUS, 0, ratio * 360)}
            stroke={arcColor}
            strokeWidth={resolvedStroke}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}
      </Svg>
      <View pointerEvents="none" style={styles.accuracyRingCenter}>
        <Text
          style={
            isCompact
              ? styles.accuracyRingCompactText
              : size >= 110
                ? styles.accuracyRingHeroText
                : styles.accuracyRingMediumText
          }
        >
          {centerLabel}
        </Text>
        {shouldShowCaption ? (
          <Text style={styles.accuracyRingCaption}>EXIT ACCURACY</Text>
        ) : null}
      </View>
    </View>
  )
}

export interface DailyResultPickSummary {
  correct: boolean
  guess: DailyCandleOutcome
}

export interface DailyResultShareCardProps {
  cardRef?: React.Ref<ComponentRef<typeof View>>
  challengeNumber?: number
  dateKey?: string
  correctCount: number
  totalCount: number
  streakDays: number
  seekerVerified?: boolean
  cards: readonly DailyCandleCard[]
  picks: Record<string, DailyResultPickSummary>
}

export function getDailyShareVerdictTitle(correctCount: number, totalCount: number): string {
  const safeTotal = Math.max(1, totalCount)
  const ratio = correctCount / safeTotal
  if (ratio >= 0.8) {
    return 'Sharper Than Crowd'
  }
  if (ratio >= 0.6) {
    return 'Balanced Instinct'
  }
  if (correctCount >= 1) {
    return 'Warming Instinct'
  }
  return 'Contrarian Signal'
}

/**
 * Offscreen 360x450 (4:5 -> 1080x1350 PNG) Sunlit Glass share card for Daily Exit Trainer results.
 */
export function DailyResultShareCard({
  cardRef,
  dateKey,
  correctCount,
  totalCount,
  streakDays,
  seekerVerified = false,
  cards,
  picks,
}: DailyResultShareCardProps) {
  const safeStreak = Number.isFinite(streakDays)
    ? Math.max(0, Math.floor(streakDays))
    : 0
  const displayDateKey =
    dateKey && dateKey.trim().length > 0
      ? dateKey.trim()
      : new Date().toISOString().slice(0, 10)
  const verdictTitle = getDailyShareVerdictTitle(correctCount, totalCount)
  const displayCards = cards.slice(0, 5)
  const segmentStates: ExitAccuracySegmentState[] = displayCards.map((card) => {
    const pick = picks[card.id]
    if (!pick) return 'pending'
    return pick.correct ? 'correct' : 'wrong'
  })

  return (
    <View
      ref={cardRef}
      collapsable={false}
      testID="daily-result-share-card"
      style={styles.card}
    >
      <View style={styles.headerBlock}>
        <Text style={styles.brandOverline}>
          {`HINDSIGHT EXIT TRAINER · ${displayDateKey}`}
        </Text>
        <View style={styles.headerPillsRow}>
          <View style={styles.frostedPill}>
            <View style={[styles.pillDot, { backgroundColor: SUNLIT_COLORS.accent }]} />
            <Text style={styles.frostedPillText}>{`${safeStreak}d Streak`}</Text>
          </View>
          {seekerVerified ? (
            <View style={styles.frostedPill}>
              <View style={[styles.pillDot, { backgroundColor: SUNLIT_COLORS.safe }]} />
              <Text style={styles.frostedPillText}>Seeker SGT Verified</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.heroStage}>
        <ExitAccuracyRing
          correctCount={correctCount}
          totalCount={totalCount}
          segmentStates={segmentStates}
          size={72}
          strokeWidth={7}
          labelText={`${correctCount}/${totalCount}`}
          showCaption={false}
        />
        <View style={styles.heroCopy}>
          <Text style={styles.heroVerdict}>{verdictTitle}</Text>
          <Text style={styles.heroSubtext}>
            {`${correctCount}/${totalCount} live Solana exit calls nailed`}
          </Text>
        </View>
      </View>

      <View style={styles.rowsContainer}>
        {displayCards.map((card) => {
          const pick = picks[card.id]
          const isCorrect = Boolean(pick?.correct)
          return (
            <View key={card.id} style={styles.coinRow}>
              <View style={styles.coinRowLeft}>
                <Ionicons
                  name={isCorrect ? 'checkmark-circle' : 'close-circle'}
                  size={16}
                  color={isCorrect ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger}
                />
                <Text numberOfLines={1} style={styles.coinTicker}>
                  {formatTicker(card.symbol)}
                </Text>
                <Text style={styles.coinOutcomeTag}>
                  {card.outcome === 'DUMP' ? 'SELL' : 'HOLD'}
                </Text>
              </View>
              <Text
                style={[
                  styles.coinMove,
                  {
                    color:
                      card.movePct >= 0
                        ? SUNLIT_COLORS.safeFg
                        : SUNLIT_COLORS.dangerFg,
                  },
                ]}
              >
                {formatPct(card.movePct)}
              </Text>
            </View>
          )
        })}
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerText}>Data by CoinGecko</Text>
        <Text style={styles.footerSub}>hindsight.solana</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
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
  accuracyRingMediumText: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.4,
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
  card: {
    width: 360,
    height: 450,
    backgroundColor: SUNLIT_COLORS.canvas,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingHorizontal: 18,
    paddingVertical: 16,
    justifyContent: 'space-between',
  },
  headerBlock: {
    gap: 8,
  },
  brandOverline: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  headerPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  frostedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.80)',
    borderWidth: 1,
    borderColor: 'rgba(11, 18, 32, 0.08)',
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  frostedPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  heroStage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(11, 18, 32, 0.08)',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  heroCopy: {
    flex: 1,
    gap: 3,
  },
  heroVerdict: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: SUNLIT_COLORS.textPrimary,
  },
  heroSubtext: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  rowsContainer: {
    gap: 6,
  },
  coinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255, 255, 255, 0.80)',
    borderWidth: 1,
    borderColor: 'rgba(11, 18, 32, 0.08)',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  coinRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  coinTicker: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  coinOutcomeTag: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    letterSpacing: 0.4,
  },
  coinMove: {
    fontSize: 13,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.attributionText,
  },
  footerSub: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
})
