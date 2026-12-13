import { Ionicons } from '@expo/vector-icons'
import type { OhlcvCandle } from '@tapcheck/shared'
import React, { useMemo } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { SpringPressable } from '@/src/components/SpringPressable'
import {
  describeActiveIndicators,
  lastFinite,
  resolveTrainIndicatorSnapshot,
  type TrainIndicatorSnapshot,
} from '@/src/services/trainIndicators'
import { DEFAULT_TRAIN_INDICATOR_CONFIG } from '@/src/services/trainStorage'
import type {
  TrainAssetInfo,
  TrainIndicatorConfig,
  TrainPrecomputedIndicators,
  TrainTimeframe,
} from '@/src/services/trainTypes'
import {
  formatCompactUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface TrainAdvancedDrawerProps {
  visible: boolean
  onClose: () => void
  asset: TrainAssetInfo
  timeframe: TrainTimeframe
  candles: readonly OhlcvCandle[]
  config: TrainIndicatorConfig
  onChange: (next: TrainIndicatorConfig) => void
  snapshot?: TrainIndicatorSnapshot | null
  precomputedIndicators?: TrainPrecomputedIndicators | null
}

const EMA_PERIODS = [9, 20, 50, 200] as const
const SMA_PERIODS = [10, 20, 50, 200] as const
const RSI_PERIODS = [7, 14, 21] as const
const ATR_PERIODS = [7, 14] as const
const VOL_MA_PERIODS = [10, 20] as const

const TrainAdvancedDrawerContent = React.memo(function TrainAdvancedDrawerContent({
  visible,
  onClose,
  asset,
  timeframe,
  candles,
  config,
  onChange,
  snapshot: providedSnapshot,
  precomputedIndicators,
}: TrainAdvancedDrawerProps) {
  const snapshot = useMemo(
    () =>
      providedSnapshot ??
      resolveTrainIndicatorSnapshot({
        candles,
        config,
        asset,
        precomputedIndicators,
      }),
    [asset, candles, config, precomputedIndicators, providedSnapshot],
  )
  const activeLabels = useMemo(() => describeActiveIndicators(config), [config])

  const latestRsi = lastFinite(snapshot.rsiSeries)
  const latestAtr = lastFinite(snapshot.atrSeries)
  const latestMacd = lastFinite(snapshot.macd.macd)
  const latestStochK = lastFinite(snapshot.stochRsi.k)

  const toggleEmaPeriod = (period: number) => {
    const exists = config.emaPeriods.includes(period)
    const nextPeriods = exists
      ? config.emaPeriods.filter((p) => p !== period)
      : [...config.emaPeriods, period].sort((a, b) => a - b)
    onChange({ ...config, emaPeriods: nextPeriods })
  }

  return (
    <InteractiveLiquidSheet
      testID="train-advanced-drawer"
      visible={visible}
      onClose={onClose}
      title="Advanced Chart Tools"
      subtitle="Precomputed causal overlays & volume activity — zero lookahead"
      maxHeightRatio={0.86}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Contextual Market Info */}
        <GlassCard testID="train-advanced-context-card" style={styles.contextCard}>
          <View style={styles.contextHeader}>
            <Text style={styles.contextAsset}>{`$${asset.symbol} · ${asset.name}`}</Text>
            <View style={styles.tfBadge}>
              <Text style={styles.tfBadgeText}>{timeframe.toUpperCase()}</Text>
            </View>
          </View>

          <View style={styles.contextGrid}>
            <View style={styles.contextCell}>
              <Text style={styles.contextLabel}>Trading Volume</Text>
              <Text testID="train-context-volume-tier" style={styles.contextValue}>
                {snapshot.volume.latestVolume !== null
                  ? formatCompactUsd(snapshot.volume.latestVolume).replace('$', '')
                  : 'Unavailable'}
              </Text>
            </View>
            <View style={styles.contextCell}>
              <Text style={styles.contextLabel}>Relative Volume</Text>
              <Text testID="train-context-rvol" style={styles.contextValue}>
                {snapshot.volume.rvol !== null
                  ? `${snapshot.marketActivity.rvolText} (${snapshot.volume.rvolLabel.replace(' Volume', '')})`
                  : 'Insufficient data'}
              </Text>
            </View>
            <View style={styles.contextCell}>
              <Text style={styles.contextLabel}>Volume Trend</Text>
              <Text style={styles.contextValue}>{snapshot.marketActivity.volumeTrend}</Text>
            </View>
          </View>

          <View style={styles.liquidityRow}>
            <Text testID="train-context-liquidity-label" style={styles.liquidityLabel}>
              {snapshot.marketActivity.hasPoolLiquidity
                ? `Pool Liquidity: ${formatCompactUsd(snapshot.marketActivity.poolLiquidityUsd)}`
                : `${snapshot.marketActivity.liquidityLabel}: ${snapshot.marketActivity.activityTier}`}
            </Text>
            <Text style={styles.liquidityNote}>{snapshot.marketActivity.liquidityNote}</Text>
          </View>

          <View style={styles.activeTagsWrap}>
            {activeLabels.length > 0 ? (
              activeLabels.map((tag) => (
                <View key={tag} style={styles.activeTagChip}>
                  <Text style={styles.activeTagChipText}>{tag}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.noneActiveText}>No active overlays (clean price chart)</Text>
            )}
          </View>
        </GlassCard>

        {/* 1. Trend Indicators */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionTitle}>Trend Indicators</Text>
          <View style={styles.rowHeader}>
            <Text style={styles.rowLabel}>EMA Periods</Text>
            <Text style={styles.rowHint}>Select multiple</Text>
          </View>
          <View style={styles.chipRow}>
            {EMA_PERIODS.map((period) => {
              const active = config.emaPeriods.includes(period)
              return (
                <GlassPill
                  key={`ema-${period}`}
                  testID={`adv-toggle-ema-${period}`}
                  tone={active ? 'accent' : 'neutral'}
                  active={active}
                  onPress={() => toggleEmaPeriod(period)}
                  style={styles.optionPill}
                >
                  <Text style={[styles.optionText, active ? styles.optionTextActive : undefined]}>
                    {`EMA ${period}`}
                  </Text>
                </GlassPill>
              )
            })}
          </View>

          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-sma"
              tone={config.smaEnabled ? 'accent' : 'neutral'}
              active={config.smaEnabled}
              onPress={() => onChange({ ...config, smaEnabled: !config.smaEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[styles.optionText, config.smaEnabled ? styles.optionTextActive : undefined]}
              >
                {`SMA (${config.smaPeriod})`}
              </Text>
            </GlassPill>
            {config.smaEnabled ? (
              <View style={styles.paramGroup}>
                {SMA_PERIODS.map((p) => (
                  <SpringPressable
                    key={`sma-p-${p}`}
                    testID={`adv-param-sma-${p}`}
                    onPress={() => onChange({ ...config, smaPeriod: p })}
                    style={[
                      styles.paramChip,
                      config.smaPeriod === p ? styles.paramChipActive : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.paramText,
                        config.smaPeriod === p ? styles.paramTextActive : undefined,
                      ]}
                    >
                      {String(p)}
                    </Text>
                  </SpringPressable>
                ))}
              </View>
            ) : null}

            <GlassPill
              testID="adv-toggle-vwap"
              tone={config.vwapEnabled ? 'accent' : 'neutral'}
              active={config.vwapEnabled}
              disabled={!snapshot.volume.hasVolume}
              onPress={() => onChange({ ...config, vwapEnabled: !config.vwapEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[
                  styles.optionText,
                  config.vwapEnabled ? styles.optionTextActive : undefined,
                ]}
              >
                {snapshot.volume.hasVolume ? 'VWAP' : 'VWAP (No Vol)'}
              </Text>
            </GlassPill>
          </View>
        </View>

        {/* 2. Momentum Indicators */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionTitle}>Momentum Indicators</Text>
          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-rsi"
              tone={config.rsiEnabled ? 'accent' : 'neutral'}
              active={config.rsiEnabled}
              onPress={() => onChange({ ...config, rsiEnabled: !config.rsiEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[styles.optionText, config.rsiEnabled ? styles.optionTextActive : undefined]}
              >
                {`RSI (${config.rsiPeriod})${config.rsiEnabled && latestRsi !== null ? ` · ${latestRsi.toFixed(1)}` : ''}`}
              </Text>
            </GlassPill>
            {config.rsiEnabled ? (
              <View style={styles.paramGroup}>
                {RSI_PERIODS.map((p) => (
                  <SpringPressable
                    key={`rsi-p-${p}`}
                    testID={`adv-param-rsi-${p}`}
                    onPress={() => onChange({ ...config, rsiPeriod: p })}
                    style={[
                      styles.paramChip,
                      config.rsiPeriod === p ? styles.paramChipActive : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.paramText,
                        config.rsiPeriod === p ? styles.paramTextActive : undefined,
                      ]}
                    >
                      {String(p)}
                    </Text>
                  </SpringPressable>
                ))}
              </View>
            ) : null}
          </View>

          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-macd"
              tone={config.macdEnabled ? 'accent' : 'neutral'}
              active={config.macdEnabled}
              onPress={() => onChange({ ...config, macdEnabled: !config.macdEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[styles.optionText, config.macdEnabled ? styles.optionTextActive : undefined]}
              >
                {`MACD 12/26/9${config.macdEnabled && latestMacd !== null ? ` · ${latestMacd.toFixed(3)}` : ''}`}
              </Text>
            </GlassPill>

            <GlassPill
              testID="adv-toggle-stoch-rsi"
              tone={config.stochRsiEnabled ? 'accent' : 'neutral'}
              active={config.stochRsiEnabled}
              onPress={() => onChange({ ...config, stochRsiEnabled: !config.stochRsiEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[
                  styles.optionText,
                  config.stochRsiEnabled ? styles.optionTextActive : undefined,
                ]}
              >
                {`Stoch RSI${config.stochRsiEnabled && latestStochK !== null ? ` · ${latestStochK.toFixed(0)}` : ''}`}
              </Text>
            </GlassPill>
          </View>
        </View>

        {/* 3. Volatility Indicators */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionTitle}>Volatility Indicators</Text>
          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-bollinger"
              tone={config.bollingerEnabled ? 'accent' : 'neutral'}
              active={config.bollingerEnabled}
              onPress={() => onChange({ ...config, bollingerEnabled: !config.bollingerEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[
                  styles.optionText,
                  config.bollingerEnabled ? styles.optionTextActive : undefined,
                ]}
              >
                {`Bollinger (${config.bollingerPeriod}, ${config.bollingerStdDev}σ)`}
              </Text>
            </GlassPill>

            <GlassPill
              testID="adv-toggle-atr"
              tone={config.atrEnabled ? 'accent' : 'neutral'}
              active={config.atrEnabled}
              onPress={() => onChange({ ...config, atrEnabled: !config.atrEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[styles.optionText, config.atrEnabled ? styles.optionTextActive : undefined]}
              >
                {`ATR (${config.atrPeriod})${config.atrEnabled && latestAtr !== null ? ` · ${latestAtr.toFixed(4)}` : ''}`}
              </Text>
            </GlassPill>
            {config.atrEnabled ? (
              <View style={styles.paramGroup}>
                {ATR_PERIODS.map((p) => (
                  <SpringPressable
                    key={`atr-p-${p}`}
                    testID={`adv-param-atr-${p}`}
                    onPress={() => onChange({ ...config, atrPeriod: p })}
                    style={[
                      styles.paramChip,
                      config.atrPeriod === p ? styles.paramChipActive : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.paramText,
                        config.atrPeriod === p ? styles.paramTextActive : undefined,
                      ]}
                    >
                      {String(p)}
                    </Text>
                  </SpringPressable>
                ))}
              </View>
            ) : null}
          </View>
        </View>

        {/* 4. Volume & Liquidity */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionTitle}>Volume & Market Activity</Text>
          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-volume"
              tone={config.volumeEnabled ? 'accent' : 'neutral'}
              active={config.volumeEnabled}
              onPress={() => onChange({ ...config, volumeEnabled: !config.volumeEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[
                  styles.optionText,
                  config.volumeEnabled ? styles.optionTextActive : undefined,
                ]}
              >
                Volume Bars
              </Text>
            </GlassPill>

            <GlassPill
              testID="adv-toggle-rvol"
              tone={config.rvolEnabled ? 'accent' : 'neutral'}
              active={config.rvolEnabled}
              onPress={() => onChange({ ...config, rvolEnabled: !config.rvolEnabled })}
              style={styles.optionPill}
            >
              <Text
                style={[styles.optionText, config.rvolEnabled ? styles.optionTextActive : undefined]}
              >
                Relative Volume (RVOL)
              </Text>
            </GlassPill>
          </View>

          <View style={styles.toggleRow}>
            <GlassPill
              testID="adv-toggle-volume-ma"
              tone={config.volumeMaEnabled ? 'accent' : 'neutral'}
              active={config.volumeMaEnabled}
              onPress={() =>
                onChange({
                  ...config,
                  volumeMaEnabled: !config.volumeMaEnabled,
                  volumeEnabled: !config.volumeMaEnabled ? true : config.volumeEnabled,
                })
              }
              style={styles.optionPill}
            >
              <Text
                style={[
                  styles.optionText,
                  config.volumeMaEnabled ? styles.optionTextActive : undefined,
                ]}
              >
                {`Volume MA (${config.volumeMaPeriod})`}
              </Text>
            </GlassPill>
            {config.volumeMaEnabled ? (
              <View style={styles.paramGroup}>
                {VOL_MA_PERIODS.map((p) => (
                  <SpringPressable
                    key={`vma-p-${p}`}
                    testID={`adv-param-vma-${p}`}
                    onPress={() => onChange({ ...config, volumeMaPeriod: p })}
                    style={[
                      styles.paramChip,
                      config.volumeMaPeriod === p ? styles.paramChipActive : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.paramText,
                        config.volumeMaPeriod === p ? styles.paramTextActive : undefined,
                      ]}
                    >
                      {String(p)}
                    </Text>
                  </SpringPressable>
                ))}
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.footerRow}>
          <SpringPressable
            testID="adv-reset-btn"
            haptic
            onPress={() => onChange({ ...DEFAULT_TRAIN_INDICATOR_CONFIG, emaPeriods: [] })}
            style={styles.resetBtn}
          >
            <Ionicons name="refresh-outline" size={14} color={SUNLIT_COLORS.textSecondary} />
            <Text style={styles.resetBtnText}>Clear Overlays</Text>
          </SpringPressable>
          <SpringPressable
            testID="adv-done-btn"
            haptic
            onPress={onClose}
            style={styles.doneBtn}
          >
            <Text style={styles.doneBtnText}>Back to Chart</Text>
          </SpringPressable>
        </View>
      </ScrollView>
    </InteractiveLiquidSheet>
  )
})

/**
 * Advanced indicator drawer that short-circuits cleanly while closed so zero indicator or modal
 * work runs during gameplay when the drawer is not open.
 */
export const TrainAdvancedDrawer = React.memo(function TrainAdvancedDrawer(
  props: TrainAdvancedDrawerProps,
) {
  if (!props.visible) {
    return null
  }
  return <TrainAdvancedDrawerContent {...props} />
})

const styles = StyleSheet.create({
  scrollContent: {
    gap: 14,
    paddingBottom: 18,
  },
  contextCard: {
    gap: 10,
    padding: 12,
  },
  contextHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  contextAsset: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  tfBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  tfBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: SUNLIT_COLORS.textSecondary,
  },
  contextGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  contextCell: {
    flex: 1,
    backgroundColor: SUNLIT_COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 2,
  },
  contextLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  contextValue: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  liquidityRow: {
    gap: 2,
    paddingTop: 2,
  },
  liquidityLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  liquidityNote: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  activeTagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  activeTagChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  activeTagChipText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  noneActiveText: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  rowHint: {
    fontSize: 10,
    color: SUNLIT_COLORS.textMuted,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  toggleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  optionPill: {
    minHeight: 32,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  optionText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  optionTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  paramGroup: {
    flexDirection: 'row',
    gap: 4,
  },
  paramChip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  paramChipActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.38)',
  },
  paramText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  paramTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 4,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  resetBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  doneBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  doneBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
})
