import { Ionicons } from '@expo/vector-icons'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  type EnsembleAction,
  formatTicker,
  type PredictionHorizonGrade,
  type PredictionLedgerEntry,
  type TrackRecordResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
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
import { triggerSuccessHaptic } from '@/src/services/haptics'
import { buildPredictionLockMemoText } from '@/src/services/solanaTx'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatPct,
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type TrackRecordFilter = 'all' | 'graded' | 'pending'

export interface TrackRecordScreenProps {
  onSelectMint?: (mint: string) => void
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

function getActionBadgeMeta(action: EnsembleAction): {
  label: string
  bg: string
  border: string
  fg: string
} {
  switch (action) {
    case 'TAKE_PROFIT':
      return {
        label: 'TAKE PROFIT',
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.34)',
        fg: SUNLIT_COLORS.safeFg,
      }
    case 'SCALE_OUT':
      return {
        label: 'SCALE OUT',
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.36)',
        fg: SUNLIT_COLORS.warnFg,
      }
    case 'STOP_LOSS_RISK':
      return {
        label: 'STOP-LOSS RISK',
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.36)',
        fg: SUNLIT_COLORS.dangerFg,
      }
    case 'HOLD':
      return {
        label: 'HOLD',
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.32)',
        fg: SUNLIT_COLORS.accent,
      }
    case 'WAIT_NO_EDGE':
    default:
      return {
        label: 'WAIT',
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        fg: SUNLIT_COLORS.textSecondary,
      }
  }
}

function getGradeBadgeMeta(grade: PredictionHorizonGrade['grade']): {
  bg: string
  fg: string
  border: string
} {
  if (grade === 'HIT') {
    return {
      bg: SUNLIT_COLORS.safeBg,
      fg: SUNLIT_COLORS.safeFg,
      border: 'rgba(22, 163, 74, 0.28)',
    }
  }
  if (grade === 'MISS') {
    return {
      bg: SUNLIT_COLORS.dangerBg,
      fg: SUNLIT_COLORS.dangerFg,
      border: 'rgba(220, 38, 38, 0.28)',
    }
  }
  return {
    bg: SUNLIT_COLORS.recessedTrack,
    fg: SUNLIT_COLORS.textSecondary,
    border: SUNLIT_COLORS.border,
  }
}

export function TrackRecordScreen({ onSelectMint }: TrackRecordScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()

  const [trackRecord, setTrackRecord] = useState<TrackRecordResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TrackRecordFilter>('all')
  const [lockingId, setLockingId] = useState<string | null>(null)
  const [memoError, setMemoError] = useState<string | null>(null)

  const loadTrackRecord = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      const res = await apiClient.getTrackRecord()
      setTrackRecord(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load track record.')
    } finally {
      setLoading(false)
      setRefreshing(false)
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

  const gradedDisplayCount = useMemo(() => {
    if (!trackRecord) return 0
    return Math.max(trackRecord.graded24hCount, trackRecord.graded4hCount)
  }, [trackRecord])

  const activeTrackedCount = useMemo(() => {
    if (!trackRecord) return 0
    const pendingInList = entries.filter((e) => e.status === 'LOCKED').length
    return Math.max(pendingInList, trackRecord.totalLocked - trackRecord.graded24hCount)
  }, [entries, trackRecord])

  const handleLockOnChain = async (entry: PredictionLedgerEntry) => {
    if (lockingId) return
    setLockingId(entry.id)
    setMemoError(null)
    try {
      const acc = wallet.account ?? (await wallet.connect())
      const walletAddr = String(acc.address)
      const memoText = buildPredictionLockMemoText(
        entry.mint,
        entry.action,
        entry.dropProb24hPct,
        entry.receiptSha256,
      )
      const sig = await wallet.sendInstructions([getAddMemoInstruction({ memo: memoText })])
      const updated = await apiClient.recordPrediction({
        mint: entry.mint,
        symbol: entry.symbol,
        walletAddress: walletAddr,
        entryPriceUsd: entry.entryPriceUsd,
        action: entry.action,
        dropProb4hPct: entry.dropProb4hPct,
        dropProb24hPct: entry.dropProb24hPct,
        upsideProb24hPct: entry.upsideProb24hPct,
        agreementCount: entry.agreementCount,
        convictionTier: entry.convictionTier,
        tp1Usd: entry.tp1Usd,
        slUsd: entry.slUsd,
        receiptSha256: entry.receiptSha256,
        memoTxSignature: sig,
      })
      setTrackRecord(updated.trackRecord)
      void triggerSuccessHaptic()
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        setMemoError(err instanceof Error ? err.message : 'Unable to lock prediction on-chain.')
      }
    } finally {
      setLockingId(null)
    }
  }

  const handleOpenSolscan = (sig: string) => {
    void WebBrowser.openBrowserAsync(`https://solscan.io/tx/${encodeURIComponent(sig)}`)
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
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.overline}>LIVE PROOF</Text>
              <Text style={styles.titleText}>Track Record</Text>
              <Text style={styles.subtitleText}>
                Timestamped forecasts graded automatically against live CoinGecko prices.
              </Text>
            </View>
            <GlassPill
              testID="track-record-refresh-btn"
              onPress={() => void loadTrackRecord(true)}
              style={styles.refreshBtn}
            >
              <Ionicons name="refresh" size={16} color={SUNLIT_COLORS.accent} />
            </GlassPill>
          </View>

          {/* Top Trust Header */}
          <GlassCard variant="elevated" testID="track-record-header" style={styles.trustCard}>
            <View style={styles.statsGrid}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Win Rate</Text>
                <Text testID="track-record-win-rate" style={styles.statValueHero}>
                  {trackRecord?.overallWinRatePct !== null &&
                  trackRecord?.overallWinRatePct !== undefined
                    ? `${Math.round(trackRecord.overallWinRatePct)}%`
                    : '--'}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Graded</Text>
                <Text testID="track-record-graded-count" style={styles.statValue}>
                  {String(gradedDisplayCount)}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Active</Text>
                <Text testID="track-record-active-count" style={styles.statValue}>
                  {String(activeTrackedCount)}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Total Checks</Text>
                <Text testID="track-record-total-count" style={styles.statValue}>
                  {String(trackRecord?.totalLocked ?? 0)}
                </Text>
              </View>
            </View>

            <View style={styles.horizonBreakdownRow}>
              <Text testID="track-record-horizon-breakdown" style={styles.horizonBreakdownText}>
                {`4h ${trackRecord?.hits4h ?? 0}/${trackRecord?.graded4hCount ?? 0} · 24h ${trackRecord?.hits24h ?? 0}/${trackRecord?.graded24hCount ?? 0}`}
              </Text>
            </View>
          </GlassCard>

          {/* Filter Pills */}
          <View style={styles.filterRow}>
            {(
              [
                { id: 'all', label: 'All', testID: 'track-filter-all' },
                { id: 'graded', label: 'Graded', testID: 'track-filter-graded' },
                { id: 'pending', label: 'Pending', testID: 'track-filter-pending' },
              ] as const
            ).map((item) => {
              const active = filter === item.id
              return (
                <GlassPill
                  key={item.id}
                  testID={item.testID}
                  tone={active ? 'accent' : 'neutral'}
                  active={active}
                  onPress={() => setFilter(item.id)}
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

          {memoError ? (
            <Text testID="track-record-memo-error" style={styles.errorText}>
              {memoError}
            </Text>
          ) : null}

          {loading && !trackRecord ? (
            <GlassCard style={styles.centerBox}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.loadingText}>Loading live predictions...</Text>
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
              <Text style={styles.emptyText}>No predictions in this view yet.</Text>
            </GlassCard>
          ) : (
            <View style={styles.rowsList}>
              {filteredEntries.map((entry) => {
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
                const grade4hMeta = entry.grade4h ? getGradeBadgeMeta(entry.grade4h.grade) : null
                const grade24hMeta = entry.grade24h ? getGradeBadgeMeta(entry.grade24h.grade) : null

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
                          <Text style={styles.rowTime}>{formatEntryDate(entry.lockedAt)}</Text>
                        </View>

                        <View
                          testID={`track-grade-${entry.id}`}
                          style={[styles.gradeBadge, { backgroundColor: badgeBg }]}
                        >
                          <Text style={[styles.gradeBadgeText, { color: badgeFg }]}>
                            {grade ? grade.grade : 'Tracking...'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.verdictRow}>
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

                        <View
                          testID={`track-agree-${entry.id}`}
                          style={[
                            styles.agreeChip,
                            isFullAgree ? styles.agreeChipStrong : styles.agreeChipNeutral,
                          ]}
                        >
                          <Text
                            style={[
                              styles.agreeChipText,
                              {
                                color: isFullAgree
                                  ? SUNLIT_COLORS.accent
                                  : SUNLIT_COLORS.textSecondary,
                              },
                            ]}
                          >
                            {`${entry.agreementCount}/3 Agree`}
                          </Text>
                        </View>
                      </View>

                      {entry.grade4h || entry.grade24h ? (
                        <View style={styles.horizonGradesRow}>
                          {entry.grade4h && grade4hMeta ? (
                            <View
                              testID={`track-grade-4h-${entry.id}`}
                              style={[
                                styles.horizonGradePill,
                                {
                                  backgroundColor: grade4hMeta.bg,
                                  borderColor: grade4hMeta.border,
                                },
                              ]}
                            >
                              <Text style={[styles.horizonGradeText, { color: grade4hMeta.fg }]}>
                                {`4h ${entry.grade4h.grade} · ${formatPct(entry.grade4h.realizedPct)} (${formatUsd(entry.grade4h.resolvedPriceUsd)})`}
                              </Text>
                            </View>
                          ) : null}

                          {entry.grade24h && grade24hMeta ? (
                            <View
                              testID={`track-grade-24h-${entry.id}`}
                              style={[
                                styles.horizonGradePill,
                                {
                                  backgroundColor: grade24hMeta.bg,
                                  borderColor: grade24hMeta.border,
                                },
                              ]}
                            >
                              <Text style={[styles.horizonGradeText, { color: grade24hMeta.fg }]}>
                                {`24h ${entry.grade24h.grade} · ${formatPct(entry.grade24h.realizedPct)} (${formatUsd(entry.grade24h.resolvedPriceUsd)})`}
                              </Text>
                            </View>
                          ) : entry.grade4h ? (
                            <View
                              testID={`track-grade-24h-pending-${entry.id}`}
                              style={[
                                styles.horizonGradePill,
                                {
                                  backgroundColor: SUNLIT_COLORS.recessedTrack,
                                  borderColor: SUNLIT_COLORS.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.horizonGradeText,
                                  { color: SUNLIT_COLORS.textSecondary },
                                ]}
                              >
                                24h Pending
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      ) : null}

                      <View style={styles.metricsLine}>
                        <Text style={styles.metricItem}>
                          {`Entry ${formatUsd(entry.entryPriceUsd)}`}
                        </Text>
                        <Text style={styles.metricItem}>
                          {`24h Drop ${Math.round(entry.dropProb24hPct)}%`}
                        </Text>
                        {grade ? (
                          <Text style={styles.metricRealized}>
                            {`Now ${formatUsd(grade.resolvedPriceUsd)} (${formatPct(grade.realizedPct)})`}
                          </Text>
                        ) : (
                          <Text style={styles.metricMuted}>
                            {`TP ${formatUsd(entry.tp1Usd)} · SL ${formatUsd(entry.slUsd)}`}
                          </Text>
                        )}
                      </View>
                    </SpringPressable>

                    <View style={styles.rowFooter}>
                      <View testID={`track-sha-${entry.id}`} style={styles.shaBadge}>
                        <Ionicons
                          name="finger-print-outline"
                          size={12}
                          color={SUNLIT_COLORS.textSecondary}
                        />
                        <Text style={styles.shaText}>
                          {`SHA-256 · ${entry.receiptSha256.slice(0, 8)}`}
                        </Text>
                      </View>

                      {entry.memoTxSignature ? (
                        <SpringPressable
                          testID={`track-solscan-${entry.id}`}
                          onPress={() => handleOpenSolscan(entry.memoTxSignature!)}
                          style={styles.solscanPill}
                        >
                          <Ionicons name="open-outline" size={12} color={SUNLIT_COLORS.safeFg} />
                          <Text style={styles.solscanText}>Solscan</Text>
                        </SpringPressable>
                      ) : (
                        <SpringPressable
                          testID={`track-lock-memo-${entry.id}`}
                          disabled={lockingId === entry.id}
                          onPress={() => void handleLockOnChain(entry)}
                          style={styles.lockMemoBtn}
                        >
                          {lockingId === entry.id ? (
                            <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                          ) : (
                            <Ionicons name="lock-closed-outline" size={12} color={SUNLIT_COLORS.accent} />
                          )}
                          <Text style={styles.lockMemoText}>Lock On-Chain (Solana Memo)</Text>
                        </SpringPressable>
                      )}
                    </View>
                  </GlassCard>
                )
              })}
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
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  overline: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: SUNLIT_COLORS.textMuted,
  },
  titleText: {
    fontSize: 24,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  subtitleText: {
    fontSize: 13,
    lineHeight: 18,
    color: SUNLIT_COLORS.textSecondary,
  },
  refreshBtn: {
    width: 38,
    height: 38,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  trustCard: {
    paddingVertical: 14,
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
  horizonBreakdownRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
    alignItems: 'center',
  },
  horizonBreakdownText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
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
  rowTime: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  gradeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
  },
  gradeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  verdictRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  actionBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  agreeChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  agreeChipStrong: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.28)',
  },
  agreeChipNeutral: {
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderColor: SUNLIT_COLORS.border,
  },
  agreeChipText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  horizonGradesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  horizonGradePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  horizonGradeText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  metricsLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  metricItem: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  metricRealized: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  metricMuted: {
    fontSize: 12,
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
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
  lockMemoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  lockMemoText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
})
