import { Ionicons } from '@expo/vector-icons'
import {
  buildPredictionReceiptHash,
  type EnsembleAction,
  formatDisplayProbability,
  formatTicker,
  type PredictionHorizonGrade,
  type TrackRecordResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient } from '@/src/services/apiClient'
import {
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type TrackRecordFilter = 'all' | 'graded' | 'pending'

const INITIAL_VISIBLE_ROWS = 10
const MIN_SAMPLE_FOR_HEADLINE_PCT = 10
const BEARISH_ACTIONS = new Set<EnsembleAction>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'STOP_LOSS_RISK',
])

export interface TrackRecordScreenProps {
  onSelectMint?: (mint: string) => void
  onClose?: () => void
}

function formatEntryDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function buildSolscanReceiptUrl(
  signature: string,
  memoCluster?: 'devnet' | 'mainnet-beta' | string | null,
): string {
  const base = `https://solscan.io/tx/${encodeURIComponent(signature)}`
  return memoCluster === 'devnet' ? `${base}?cluster=devnet` : base
}

function getGradeBadgeLabel(grade: PredictionHorizonGrade | null | undefined): string {
  if (!grade) {
    return 'Checking in 24h'
  }
  if (grade.grade === 'HIT') {
    return 'Checked: Right ✓'
  }
  if (grade.grade === 'MISS') {
    return 'Checked: Missed ✗'
  }
  return 'Checked: Neutral'
}

function formatPredictedVsActual(
  action: EnsembleAction,
  dropProb24hPct: number,
  upsideProb24hPct: number,
  realizedPct: number,
  horizon: '4h' | '24h',
): string {
  const signedActual = `${realizedPct > 0 ? '+' : ''}${realizedPct.toFixed(1)}%`
  if (BEARISH_ACTIONS.has(action)) {
    return `Predicted: Drop (${formatDisplayProbability(dropProb24hPct)}) · Actual (${horizon}): ${signedActual}`
  }
  if (action === 'HOLD') {
    return `Predicted: Rise (${formatDisplayProbability(upsideProb24hPct)}) · Actual (${horizon}): ${signedActual}`
  }
  return `Predicted: Wait · Actual (${horizon}): ${signedActual}`
}

function getActionBadgeMeta(action: EnsembleAction): {
  label: string
  bg: string
  border: string
  fg: string
} {
  switch (action) {
    case 'TAKE_PROFIT':
      return {
        label: 'Sell some',
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.34)',
        fg: SUNLIT_COLORS.safeFg,
      }
    case 'SCALE_OUT':
      return {
        label: 'Sell some',
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.36)',
        fg: SUNLIT_COLORS.warnFg,
      }
    case 'STOP_LOSS_RISK':
      return {
        label: 'Sell now',
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.36)',
        fg: SUNLIT_COLORS.dangerFg,
      }
    case 'HOLD':
      return {
        label: 'Hold',
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.32)',
        fg: SUNLIT_COLORS.accent,
      }
    case 'WAIT_NO_EDGE':
    default:
      return {
        label: 'Wait',
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        fg: SUNLIT_COLORS.textSecondary,
      }
  }
}

export function TrackRecordScreen({ onSelectMint, onClose }: TrackRecordScreenProps) {
  const insets = useSafeAreaInsets()

  const [trackRecord, setTrackRecord] = useState<TrackRecordResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TrackRecordFilter>('all')
  const [showAll, setShowAll] = useState(false)
  const [expandedReceipts, setExpandedReceipts] = useState<Record<string, boolean>>({})
  const requestSeqRef = useRef(0)

  const loadTrackRecord = useCallback(async (isRefresh = false) => {
    const seq = ++requestSeqRef.current
    if (isRefresh) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      const res = await apiClient.getTrackRecord()
      if (seq !== requestSeqRef.current) return
      setTrackRecord(res)
    } catch (err) {
      if (seq !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : 'Unable to load track record.')
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadTrackRecord(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadTrackRecord])

  const entries = useMemo(() => trackRecord?.recentEntries ?? [], [trackRecord?.recentEntries])

  const filteredEntries = useMemo(() => {
    if (filter === 'graded') {
      return entries.filter((e) => e.status === 'GRADED' || e.status === 'PARTIAL')
    }
    if (filter === 'pending') {
      return entries.filter((e) => e.status === 'LOCKED')
    }
    return entries
  }, [entries, filter])

  const visibleEntries = useMemo(
    () => (showAll ? filteredEntries : filteredEntries.slice(0, INITIAL_VISIBLE_ROWS)),
    [filteredEntries, showAll],
  )

  const gradedDisplayCount = useMemo(() => {
    if (!trackRecord) return 0
    return Math.max(trackRecord.graded24hCount, trackRecord.graded4hCount)
  }, [trackRecord])

  const activeTrackedCount = useMemo(() => {
    if (!trackRecord) return 0
    const pendingInList = entries.filter((e) => e.status === 'LOCKED').length
    return Math.max(pendingInList, trackRecord.totalLocked - trackRecord.graded24hCount)
  }, [entries, trackRecord])

  const handleOpenSolscan = (
    sig: string,
    memoCluster?: 'devnet' | 'mainnet-beta' | string | null,
  ) => {
    void WebBrowser.openBrowserAsync(buildSolscanReceiptUrl(sig, memoCluster))
  }

  const renderHorizonAccuracy = (
    label: string,
    testID: string,
    hits: number | undefined,
    gradedCount: number | undefined,
    winRatePct: number | null | undefined,
  ) => {
    const count = typeof gradedCount === 'number' && Number.isFinite(gradedCount) ? Math.max(0, gradedCount) : 0
    const safeHits = typeof hits === 'number' && Number.isFinite(hits) ? Math.max(0, hits) : 0
    const resolvedRate =
      typeof winRatePct === 'number' && Number.isFinite(winRatePct)
        ? winRatePct
        : count > 0
          ? (safeHits / count) * 100
          : null
    const showHeadlinePct = count >= MIN_SAMPLE_FOR_HEADLINE_PCT && resolvedRate !== null

    return (
      <View style={styles.accuracyBox}>
        <Text style={styles.statLabel}>{label}</Text>
        <Text
          testID={testID}
          style={showHeadlinePct ? styles.statValueHero : styles.statValuePending}
        >
          {trackRecord == null
            ? '--'
            : showHeadlinePct
              ? `${Math.round(resolvedRate)}%`
              : 'Not enough calls yet'}
        </Text>
        <Text style={styles.accuracySubText}>
          {trackRecord == null
            ? 'Loading'
            : `${safeHits}/${count} right`}
        </Text>
      </View>
    )
  }

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="track-record-screen"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadTrackRecord(true)}
              tintColor={SUNLIT_COLORS.accent}
            />
          }
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headerRow}>
            <Text style={styles.titleText}>Track Record</Text>
            <View style={styles.headerActions}>
              <GlassPill
                testID="track-record-refresh-btn"
                onPress={() => void loadTrackRecord(true)}
                style={styles.refreshBtn}
              >
                <Ionicons name="refresh" size={16} color={SUNLIT_COLORS.accent} />
              </GlassPill>
              {onClose ? (
                <GlassPill
                  testID="track-record-close-btn"
                  accessibilityLabel="Close Track Record"
                  onPress={onClose}
                  style={styles.refreshBtn}
                >
                  <Ionicons name="close" size={18} color={SUNLIT_COLORS.textPrimary} />
                </GlassPill>
              ) : null}
            </View>
          </View>

          <Text testID="track-record-explainer" style={styles.explainerText}>
            {
              "Every hour we lock predictions before price moves, then check actual prices 4h & 24h later. Neutral 'Wait' calls are shown for transparency and not counted as wins."
            }
          </Text>

          {/* Summary Strip */}
          <GlassCard variant="elevated" testID="track-record-header" style={styles.trustCard}>
            <View style={styles.accuracyRow}>
              {renderHorizonAccuracy(
                '24h Accuracy',
                'track-record-accuracy-24h',
                trackRecord?.hits24h,
                trackRecord?.graded24hCount,
                trackRecord?.winRate24hPct,
              )}
              <View style={styles.accuracyDivider} />
              {renderHorizonAccuracy(
                '4h Accuracy',
                'track-record-accuracy-4h',
                trackRecord?.hits4h,
                trackRecord?.graded4hCount,
                trackRecord?.winRate4hPct,
              )}
            </View>

            <View style={styles.statsGrid}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Checked</Text>
                <Text testID="track-record-graded-count" style={styles.statValue}>
                  {String(gradedDisplayCount)}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Checking in 24h</Text>
                <Text testID="track-record-active-count" style={styles.statValue}>
                  {String(activeTrackedCount)}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Total</Text>
                <Text testID="track-record-total-count" style={styles.statValue}>
                  {String(trackRecord?.totalLocked ?? 0)}
                </Text>
              </View>
            </View>
          </GlassCard>

          {/* Filter Pills */}
          <View style={styles.filterRow}>
            {(
              [
                { id: 'all', label: 'All', testID: 'track-filter-all' },
                { id: 'graded', label: 'Checked', testID: 'track-filter-graded' },
                { id: 'pending', label: 'Checking in 24h', testID: 'track-filter-pending' },
              ] as const
            ).map((item) => {
              const active = filter === item.id
              return (
                <GlassPill
                  key={item.id}
                  testID={item.testID}
                  tone={active ? 'accent' : 'neutral'}
                  active={active}
                  onPress={() => {
                    setFilter(item.id)
                    setShowAll(false)
                  }}
                  style={styles.filterPill}
                >
                  <Text
                    style={[
                      styles.filterText,
                      active ? { color: SUNLIT_COLORS.accent } : undefined,
                    ]}
                  >
                    {item.label}
                  </Text>
                </GlassPill>
              )
            })}
          </View>

          {loading && !trackRecord ? (
            <GlassCard style={styles.centerBox}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.loadingText}>Loading track record...</Text>
            </GlassCard>
          ) : error && !trackRecord ? (
            <GlassCard style={styles.centerBox}>
              <Text style={styles.errorText}>{error}</Text>
              <GlassPill
                testID="track-record-retry-btn"
                tone="accent"
                active
                onPress={() => void loadTrackRecord(false)}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: SUNLIT_COLORS.accent }}>
                  Retry
                </Text>
              </GlassPill>
            </GlassCard>
          ) : filteredEntries.length === 0 ? (
            <GlassCard testID="track-record-empty" style={styles.centerBox}>
              <Text style={styles.emptyText}>No entries yet.</Text>
            </GlassCard>
          ) : (
            <View style={styles.rowsList}>
              {visibleEntries.map((entry) => {
                const grade = entry.grade24h ?? entry.grade4h
                const isHit = grade?.grade === 'HIT'
                const isMiss = grade?.grade === 'MISS'
                const badgeBg = isHit
                  ? SUNLIT_COLORS.safeBg
                  : isMiss
                    ? SUNLIT_COLORS.dangerBg
                    : SUNLIT_COLORS.recessedTrack
                const badgeFg = isHit
                  ? SUNLIT_COLORS.safeFg
                  : isMiss
                    ? SUNLIT_COLORS.dangerFg
                    : SUNLIT_COLORS.textSecondary
                const actionMeta = getActionBadgeMeta(entry.action)
                const isFullAgree = entry.agreementCount === 3
                const receiptExpanded = Boolean(expandedReceipts[entry.id])
                const computedReceiptHash = receiptExpanded
                  ? buildPredictionReceiptHash({
                      mint: entry.mint,
                      lockedAt: entry.lockedAt,
                      entryPriceUsd: entry.entryPriceUsd,
                      action: entry.action,
                      dropProb4hPct: entry.dropProb4hPct,
                      dropProb24hPct: entry.dropProb24hPct,
                      upsideProb24hPct: entry.upsideProb24hPct,
                    })
                  : null
                const receiptMatches =
                  computedReceiptHash !== null &&
                  computedReceiptHash.toLowerCase() === entry.receiptSha256.trim().toLowerCase()

                return (
                  <GlassCard
                    key={entry.id}
                    testID={`track-record-row-${entry.id}`}
                    style={styles.rowCard}
                  >
                    <SpringPressable
                      testID={`track-record-press-${entry.id}`}
                      onPress={() => onSelectMint?.(entry.mint)}
                      style={styles.rowPressArea}
                    >
                      <View style={styles.rowTop}>
                        <View style={styles.symbolGroup}>
                          <Text style={styles.rowSymbol}>{formatTicker(entry.symbol)}</Text>
                          <View
                            testID={`track-action-${entry.id}`}
                            style={[
                              styles.actionBadge,
                              {
                                backgroundColor: actionMeta.bg,
                                borderColor: actionMeta.border,
                              },
                            ]}
                          >
                            <Text style={[styles.actionBadgeText, { color: actionMeta.fg }]}>
                              {actionMeta.label}
                            </Text>
                          </View>
                        </View>

                        <View
                          testID={`track-grade-${entry.id}`}
                          style={[styles.gradeBadge, { backgroundColor: badgeBg }]}
                        >
                          <Text style={[styles.gradeBadgeText, { color: badgeFg }]}>
                            {getGradeBadgeLabel(grade)}
                          </Text>
                        </View>
                      </View>

                      {grade ? (
                        <Text testID={`track-outcome-detail-${entry.id}`} style={styles.outcomeDetailText}>
                          {formatPredictedVsActual(
                            entry.action,
                            entry.dropProb24hPct,
                            entry.upsideProb24hPct,
                            grade.realizedPct,
                            entry.grade24h ? '24h' : '4h',
                          )}
                        </Text>
                      ) : null}

                      <View style={styles.metaLine}>
                        <Text style={styles.metaText} numberOfLines={1}>
                          {`Entry ${formatUsd(entry.entryPriceUsd)} · 24h Dip ${formatDisplayProbability(entry.dropProb24hPct)} · ${formatEntryDate(entry.lockedAt)}`}
                        </Text>
                      </View>
                    </SpringPressable>

                    <View style={styles.rowFooter}>
                      <SpringPressable
                        testID={`track-verify-toggle-${entry.id}`}
                        haptic={false}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: receiptExpanded }}
                        onPress={() =>
                          setExpandedReceipts((prev) => ({
                            ...prev,
                            [entry.id]: !prev[entry.id],
                          }))
                        }
                        style={styles.verifyToggleBtn}
                      >
                        <Ionicons
                          name="shield-checkmark-outline"
                          size={13}
                          color={SUNLIT_COLORS.accent}
                        />
                        <Text style={styles.verifyToggleText}>Verify timestamp</Text>
                        <Ionicons
                          name={receiptExpanded ? 'chevron-up' : 'chevron-down'}
                          size={13}
                          color={SUNLIT_COLORS.textSecondary}
                        />
                      </SpringPressable>

                      {entry.memoTxSignature ? (
                        <SpringPressable
                          testID={`track-solscan-${entry.id}`}
                          onPress={() =>
                            handleOpenSolscan(entry.memoTxSignature!, entry.memoCluster)
                          }
                          style={styles.solscanPill}
                        >
                          <Text style={styles.solscanText}>Solscan ↗</Text>
                        </SpringPressable>
                      ) : null}
                    </View>

                    {receiptExpanded ? (
                      <View testID={`track-receipt-panel-${entry.id}`} style={styles.receiptPanel}>
                        <View style={styles.receiptHeaderRow}>
                          <Text
                            testID={`track-receipt-status-${entry.id}`}
                            style={[
                              styles.receiptStatusText,
                              {
                                color: receiptMatches
                                  ? SUNLIT_COLORS.safeFg
                                  : SUNLIT_COLORS.dangerFg,
                              },
                            ]}
                          >
                            {receiptMatches
                              ? 'Timestamp verified (SHA-256 match)'
                              : 'Timestamp mismatch'}
                          </Text>
                          <View testID={`track-agree-${entry.id}`}>
                            <Text
                              style={[
                                styles.agreeInlineText,
                                isFullAgree ? { color: SUNLIT_COLORS.accent } : undefined,
                              ]}
                            >
                              {`${entry.agreementCount}/3 Agree`}
                            </Text>
                          </View>
                        </View>
                        <Text testID={`track-sha-${entry.id}`} style={styles.shaText}>
                          {`SHA-256 · ${entry.receiptSha256.slice(0, 12)}`}
                        </Text>
                      </View>
                    ) : null}
                  </GlassCard>
                )
              })}

              {filteredEntries.length > INITIAL_VISIBLE_ROWS ? (
                <GlassPill
                  testID={showAll ? 'track-record-show-less-btn' : 'track-record-show-all-btn'}
                  frosted
                  onPress={() => setShowAll((prev) => !prev)}
                  style={styles.showAllBtn}
                >
                  <Text style={styles.showAllText}>
                    {showAll ? 'Show less' : `Show all (${filteredEntries.length})`}
                  </Text>
                </GlassPill>
              ) : null}
            </View>
          )}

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
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  explainerText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  titleText: {
    fontSize: 24,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  refreshBtn: {
    width: 38,
    height: 38,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  trustCard: {
    paddingVertical: 14,
    gap: 10,
  },
  accuracyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: SUNLIT_COLORS.hairline,
  },
  accuracyBox: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  accuracyDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: SUNLIT_COLORS.hairline,
  },
  statValuePending: {
    fontSize: 15,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  accuracySubText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  statValueHero: {
    fontSize: 20,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
    ...TABULAR_NUMS_STYLE,
  },
  statValue: {
    fontSize: 18,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    minHeight: 34,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  centerBox: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  emptyText: {
    fontSize: 13,
    color: SUNLIT_COLORS.textSecondary,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  rowsList: {
    gap: 10,
  },
  rowCard: {
    gap: 10,
  },
  rowPressArea: {
    gap: 6,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  symbolGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowSymbol: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  gradeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
  },
  gradeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  actionBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  outcomeDetailText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  agreeInlineText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  showAllBtn: {
    width: '100%',
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  showAllText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  rowFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  shaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  shaText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  solscanPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safeBg,
  },
  solscanText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  verifyToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  verifyToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  receiptPanel: {
    gap: 4,
    padding: 10,
    borderRadius: 10,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  receiptHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  receiptStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
})
