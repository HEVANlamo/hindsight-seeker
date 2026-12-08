import { Ionicons } from '@expo/vector-icons'
import {
  formatTicker,
  type DailyCandleCard,
  type DailyCandleOutcome,
} from '@tapcheck/shared'
import React, { type ComponentRef } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { formatPct, SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface ExitAccuracyRingProps {
  correctCount: number
  totalCount: number
  size?: number
  strokeWidth?: number
  labelText?: string
  showCaption?: boolean
  testID?: string
}

/**
 * Vector circular accuracy ring used across Train header, completion hero, and PNG share card.
 */
export function ExitAccuracyRing({
  correctCount,
  totalCount,
  size = 46,
  strokeWidth,
  labelText,
  showCaption,
  testID,
}: ExitAccuracyRingProps) {
  const safeTotal = Math.max(1, totalCount)
  const ratio = Math.min(1, Math.max(0, correctCount / safeTotal))
  const radius = 39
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
  const resolvedStroke = strokeWidth ?? (isCompact ? 8 : 7)
  const shouldShowCaption = showCaption ?? (!isCompact && size >= 110)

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
          stroke="rgba(11, 18, 32, 0.08)"
          strokeWidth={resolvedStroke}
          fill="rgba(255, 255, 255, 0.72)"
        />
        <Circle
          cx={50}
          cy={50}
          r={radius}
          stroke={strokeColor}
          strokeWidth={resolvedStroke}
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          transform="rotate(-90 50 50)"
          fill="none"
        />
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
  challengeNumber: number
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
  challengeNumber,
  correctCount,
  totalCount,
  streakDays,
  seekerVerified = false,
  cards,
  picks,
}: DailyResultShareCardProps) {
  const safeNumber = Number.isFinite(challengeNumber)
    ? Math.max(1, Math.floor(challengeNumber))
    : 1
  const safeStreak = Number.isFinite(streakDays)
    ? Math.max(0, Math.floor(streakDays))
    : 0
  const paddedNumber = String(safeNumber).padStart(3, '0')
  const verdictTitle = getDailyShareVerdictTitle(correctCount, totalCount)
  const displayCards = cards.slice(0, 5)

  return (
    <View
      ref={cardRef}
      collapsable={false}
      testID="daily-result-share-card"
      style={styles.card}
    >
      <View style={styles.headerBlock}>
        <Text style={styles.brandOverline}>
          {`HINDSIGHT EXIT TRAINER · #${paddedNumber}`}
        </Text>
        <View style={styles.headerPillsRow}>
          <View style={styles.frostedPill}>
            <View style={[styles.pillDot, { backgroundColor: SUNLIT_COLORS.warn }]} />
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
