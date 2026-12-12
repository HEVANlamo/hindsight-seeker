import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import { formatTicker, type OhlcvCandle, type TokenAuditResponse } from '@tapcheck/shared'
import * as Sharing from 'expo-sharing'
import React, { type RefObject, useMemo, useRef, useState } from 'react'
import { Image, Share, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { captureRef } from 'react-native-view-shot'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { SpringPressable } from '@/src/components/SpringPressable'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import type { TradingIntelligenceView } from '@/src/services/tradingIntelligenceAdapter'
import {
  formatPct,
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface CaptureAndShareInput {
  viewRef?: RefObject<unknown> | null
  dialogTitle: string
  fallbackText: string
  fallbackTitle: string
}

export interface CaptureAndShareResult {
  method: 'expo-sharing' | 'rn-share'
  uri?: string
}

export async function captureAndShareViewPng({
  viewRef,
  dialogTitle,
  fallbackText,
  fallbackTitle,
}: CaptureAndShareInput): Promise<CaptureAndShareResult> {
  let uri: string | undefined
  if (viewRef?.current) {
    try {
      const captured = await captureRef(viewRef as never, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      })
      if (typeof captured === 'string' && captured.trim().length > 0) {
        uri = captured
      }
    } catch {
      uri = undefined
    }
  }

  if (uri) {
    try {
      const canShareFile = await Sharing.isAvailableAsync()
      if (canShareFile) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle,
          UTI: 'public.png',
        })
        return { method: 'expo-sharing', uri }
      }
    } catch {
      // Fall back to text share
    }
  }

  await Share.share({
    message: fallbackText,
    title: fallbackTitle,
  })
  return { method: 'rn-share', uri }
}

export interface TradingShareCardModalProps {
  visible: boolean
  onClose: () => void
  audit: TokenAuditResponse
  intelligence: TradingIntelligenceView
  spotPriceUsd: number | null
  priceChange24hPct: number | null
  isOldData: boolean
  shareUrl: string
}

function formatShortTimestamp(isoString: string | undefined): string {
  const date = isoString ? new Date(isoString) : new Date()
  if (Number.isNaN(date.getTime())) {
    return 'Just now'
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function buildMiniZoneChart(
  candles: readonly OhlcvCandle[],
  priceTargetUsd: number | null,
  riskFloorUsd: number | null,
  width = 276,
  height = 68,
): { linePath: string; areaPath: string; targetY: number | null; floorY: number | null } {
  const valid = candles.filter((c) => Number.isFinite(c.close) && c.close > 0).slice(-24)
  if (valid.length < 2) {
    return { linePath: '', areaPath: '', targetY: null, floorY: null }
  }
  const closes = valid.map((c) => c.close)
  const rawMin = Math.min(...closes, ...(riskFloorUsd ? [riskFloorUsd] : []))
  const rawMax = Math.max(...closes, ...(priceTargetUsd ? [priceTargetUsd] : []))
  const minVal = rawMin * 0.96
  const maxVal = rawMax * 1.04
  const range = Math.max(1e-18, maxVal - minVal)
  const toY = (p: number) => 6 + (1 - (p - minVal) / range) * (height - 12)

  const coords = valid.map((c, idx) => ({
    x: 4 + (idx / (valid.length - 1)) * (width - 8),
    y: toY(c.close),
  }))

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`

  return {
    linePath,
    areaPath,
    targetY: priceTargetUsd !== null ? toY(priceTargetUsd) : null,
    floorY: riskFloorUsd !== null ? toY(riskFloorUsd) : null,
  }
}

export function TradingShareCardModal({
  visible,
  onClose,
  audit,
  intelligence,
  spotPriceUsd,
  priceChange24hPct,
  isOldData,
  shareUrl,
}: TradingShareCardModalProps) {
  const cardRef = useRef<React.ComponentRef<typeof View> | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const symbol = audit.token?.symbol?.trim() || 'TOKEN'
  const tokenName = audit.token?.name?.trim() || symbol
  const ticker = formatTicker(symbol)
  const imageUrl = audit.token?.imageUrl?.trim() || null
  const monogram = symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'HK'

  const miniChart = useMemo(
    () =>
      buildMiniZoneChart(
        audit.ohlcvHourly?.candles ?? [],
        isOldData ? null : intelligence.keyLevels.priceTargetUsd,
        isOldData ? null : intelligence.keyLevels.riskFloorUsd,
      ),
    [
      audit.ohlcvHourly?.candles,
      intelligence.keyLevels.priceTargetUsd,
      intelligence.keyLevels.riskFloorUsd,
      isOldData,
    ],
  )

  const handleSharePng = async () => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    void triggerSelectionHaptic()
    try {
      const fallbackText = `${ticker} — ${intelligence.verdictLabel} (${intelligence.confidencePct}% confidence)\n${intelligence.whyThisCall.thesis}\n${shareUrl}`
      const res = await captureAndShareViewPng({
        viewRef: cardRef,
        dialogTitle: `Share ${ticker} Outlook`,
        fallbackText,
        fallbackTitle: `${ticker} · ${intelligence.verdictLabel}`,
      })
      setNotice(
        res.method === 'expo-sharing' ? 'Card image ready to share.' : 'Shared summary.',
      )
    } catch {
      setNotice('Unable to export image right now.')
    } finally {
      setBusy(false)
    }
  }

  const handleCopyLink = () => {
    Clipboard.setString(shareUrl)
    void triggerSelectionHaptic()
    setNotice('Link copied')
  }

  const levels = intelligence.keyLevels
  const hasLevels =
    !isOldData &&
    (levels.buyZoneMidUsd !== null ||
      levels.priceTargetUsd !== null ||
      levels.riskFloorUsd !== null)

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Share Outlook Card"
      subtitle="Zero-jargon snapshot ready for social"
      testID="trading-share-card-modal"
    >
      <View style={styles.body}>
        {/* Capturable Visual Share Card */}
        <View
          ref={cardRef}
          collapsable={false}
          testID="trading-share-card-preview"
          style={styles.cardFrame}
        >
          <View style={styles.cardHeaderRow}>
            <View style={styles.identityGroup}>
              {imageUrl ? (
                <Image
                  testID="share-card-logo"
                  source={{ uri: imageUrl }}
                  style={styles.tokenLogo}
                />
              ) : (
                <View testID="share-card-monogram" style={styles.monogramCircle}>
                  <Text style={styles.monogramText}>{monogram}</Text>
                </View>
              )}
              <View style={styles.nameBlock}>
                <Text style={styles.cardSymbol} numberOfLines={1}>
                  {ticker}
                </Text>
                <Text style={styles.cardName} numberOfLines={1}>
                  {tokenName}
                </Text>
              </View>
            </View>

            <View style={styles.priceBlock}>
              <Text style={styles.cardPrice} numberOfLines={1}>
                {isOldData ? 'Cached' : formatUsd(spotPriceUsd)}
              </Text>
              {!isOldData && priceChange24hPct !== null ? (
                <Text
                  style={[
                    styles.cardChange,
                    {
                      color:
                        priceChange24hPct >= 0
                          ? SUNLIT_COLORS.safeFg
                          : SUNLIT_COLORS.dangerFg,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {formatPct(priceChange24hPct)}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.verdictRow}>
            <View
              testID="share-card-verdict-badge"
              style={[
                styles.verdictBadge,
                {
                  backgroundColor: intelligence.pillColors.bg,
                  borderColor: intelligence.pillColors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.verdictBadgeText,
                  { color: intelligence.pillColors.text },
                ]}
              >
                {intelligence.verdictLabel}
              </Text>
            </View>
            <Text testID="share-card-confidence" style={styles.confidenceText}>
              {`${intelligence.confidencePct}% confidence`}
            </Text>
          </View>

          {hasLevels ? (
            <View testID="share-card-levels" style={styles.levelsRow}>
              <View style={styles.levelCell}>
                <Text style={styles.levelLabel}>Buy Zone</Text>
                <Text style={styles.levelValue} numberOfLines={1}>
                  {formatUsd(levels.buyZoneMidUsd)}
                </Text>
              </View>
              <View style={styles.levelCell}>
                <Text style={styles.levelLabel}>Price Target</Text>
                <Text style={[styles.levelValue, { color: SUNLIT_COLORS.safeFg }]} numberOfLines={1}>
                  {formatUsd(levels.priceTargetUsd)}
                </Text>
              </View>
              <View style={styles.levelCell}>
                <Text style={styles.levelLabel}>Risk Floor</Text>
                <Text style={[styles.levelValue, { color: SUNLIT_COLORS.dangerFg }]} numberOfLines={1}>
                  {formatUsd(levels.riskFloorUsd)}
                </Text>
              </View>
            </View>
          ) : null}

          {miniChart.linePath ? (
            <View testID="share-card-mini-chart" style={styles.miniChartWrap}>
              <Svg width="100%" height={68} viewBox="0 0 276 68">
                <Defs>
                  <LinearGradient id="shareMiniGrad" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={intelligence.pillColors.dot} stopOpacity="0.24" />
                    <Stop offset="1" stopColor={intelligence.pillColors.dot} stopOpacity="0.02" />
                  </LinearGradient>
                </Defs>
                {miniChart.targetY !== null ? (
                  <Rect
                    x={0}
                    y={Math.max(0, miniChart.targetY - 6)}
                    width={276}
                    height={12}
                    fill="rgba(22, 163, 74, 0.10)"
                  />
                ) : null}
                {miniChart.floorY !== null ? (
                  <Rect
                    x={0}
                    y={Math.min(56, miniChart.floorY)}
                    width={276}
                    height={12}
                    fill="rgba(220, 38, 38, 0.08)"
                  />
                ) : null}
                <Path d={miniChart.areaPath} fill="url(#shareMiniGrad)" />
                <Path
                  d={miniChart.linePath}
                  fill="none"
                  stroke={intelligence.pillColors.dot}
                  strokeWidth={2}
                />
              </Svg>
            </View>
          ) : null}

          <Text testID="share-card-takeaway" style={styles.takeawayText}>
            {intelligence.whyThisCall.thesis}
          </Text>

          <View style={styles.cardFooterRow}>
            <Text style={styles.footerText}>
              {`Hindsight · ${formatShortTimestamp(audit.fetchedAt)}`}
            </Text>
            <View
              style={[
                styles.freshnessPill,
                isOldData ? styles.freshnessWarn : styles.freshnessLive,
              ]}
            >
              <Text
                style={[
                  styles.freshnessText,
                  { color: isOldData ? SUNLIT_COLORS.warnFg : SUNLIT_COLORS.safeFg },
                ]}
              >
                {isOldData ? 'Cached' : 'Live data'}
              </Text>
            </View>
          </View>
        </View>

        {notice ? (
          <Text testID="share-card-notice" style={styles.noticeText}>
            {notice}
          </Text>
        ) : null}

        <View style={styles.actionsRow}>
          <SpringPressable
            testID="share-card-export-btn"
            haptic
            disabled={busy}
            onPress={() => void handleSharePng()}
            style={styles.primaryActionBtn}
          >
            <Ionicons name="share-outline" size={16} color="#FFFFFF" />
            <Text style={styles.primaryActionText}>
              {busy ? 'Preparing...' : 'Share Image'}
            </Text>
          </SpringPressable>

          <SpringPressable
            testID="share-card-copy-link-btn"
            haptic
            onPress={handleCopyLink}
            style={styles.secondaryActionBtn}
          >
            <Ionicons name="link-outline" size={16} color={SUNLIT_COLORS.textPrimary} />
            <Text style={styles.secondaryActionText}>Copy Link</Text>
          </SpringPressable>
        </View>
      </View>
    </InteractiveLiquidSheet>
  )
}

const styles = StyleSheet.create({
  body: {
    gap: 12,
    paddingBottom: 10,
  },
  cardFrame: {
    borderRadius: GLASS_RADII.card,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    padding: 16,
    gap: 12,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  identityGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  tokenLogo: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  monogramCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monogramText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  nameBlock: {
    flex: 1,
    minWidth: 0,
  },
  cardSymbol: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  cardName: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  priceBlock: {
    alignItems: 'flex-end',
  },
  cardPrice: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  cardChange: {
    fontSize: 12,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  verdictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  verdictBadge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  verdictBadgeText: {
    fontSize: 13,
    fontWeight: '800',
  },
  confidenceText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  levelsRow: {
    flexDirection: 'row',
    gap: 8,
    borderRadius: GLASS_RADII.inner,
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  levelCell: {
    flex: 1,
    gap: 2,
  },
  levelLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  levelValue: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  miniChartWrap: {
    borderRadius: GLASS_RADII.inner,
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    overflow: 'hidden',
    paddingVertical: 4,
  },
  takeawayText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    color: SUNLIT_COLORS.textPrimary,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  footerText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  freshnessPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
  },
  freshnessLive: {
    backgroundColor: SUNLIT_COLORS.safeBg,
  },
  freshnessWarn: {
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  freshnessText: {
    fontSize: 10,
    fontWeight: '700',
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
    textAlign: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryActionBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryActionText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    minHeight: 46,
    paddingHorizontal: 16,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
})
