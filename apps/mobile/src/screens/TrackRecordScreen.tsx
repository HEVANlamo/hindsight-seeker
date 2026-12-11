import { Ionicons } from '@expo/vector-icons'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  buildPredictionReceiptHash,
  type EnsembleAction,
  formatTicker,
  type PredictionHorizonGrade,
  type PredictionLedgerEntry,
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
import { triggerSuccessHaptic } from '@/src/services/haptics'
import { buildPredictionLockMemoText } from '@/src/services/solanaTx'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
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

function formatPlainOutcome(
  action: EnsembleAction,
  grade: PredictionHorizonGrade['grade'],
  realizedPct: number,
): string {
  if (grade === 'NEUTRAL') {
    return 'Flat move (Neutral)'
  }
  const absMove = Math.abs(realizedPct).toFixed(1)
  const movePhrase =
    realizedPct < 0
      ? `fell ${absMove}%`
      : realizedPct > 0
        ? `rose ${absMove}%`
        : 'stayed flat'
  const verdictWord = grade === 'HIT' ? 'Right' : 'Missed'
  if (BEARISH_ACTIONS.has(action)) {
    return `Warned of drop → ${movePhrase} (${verdictWord})`
  }
  if (action === 'HOLD') {
    return `Expected rise → ${movePhrase} (${verdictWord})`
  }
  return `Flat move (${verdictWord})`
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
        label: 'Take profit',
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
  const [showAll, setShowAll] = useState(false)
  const [lockingId, setLockingId] = useState<string | null>(null)
  const [memoError, setMemoError] = useState<string | null>(null)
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
        memoCluster: wallet.cluster,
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
              : `${count} / ${MIN_SAMPLE_FOR_HEADLINE_PCT} graded`}
        </Text>
        <Text style={styles.accuracySubText}>
          {trackRecord == null
            ? 'Loading'
            : showHeadlinePct
              ? `${safeHits}/${count} right (N=${count})`
              : `${safeHits}/${count} right · N=${count}`}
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
            <GlassPill
              testID="track-record-refresh-btn"
              onPress={() => void loadTrackRecord(true)}
              style={styles.refreshBtn}
            >
              <Ionicons name="refresh" size={16} color={SUNLIT_COLORS.accent} />
            </GlassPill>
          </View>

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
                <Text style={styles.statLabel}>Graded</Text>
                <Text testID="track-record-graded-count" style={styles.statValue}>
                  {String(gradedDisplayCount)}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Pending</Text>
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

          {memoError ? (
            <Text testID="track-record-memo-error" style={styles.errorText}>
              {memoError}
            </Text>
          ) : null}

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
                const grade4hMeta = entry.grade4h ? getGradeBadgeMeta(entry.grade4h.grade) : null
                const grade24hMeta = entry.grade24h ? getGradeBadgeMeta(entry.grade24h.grade) : null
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
                            {grade
                              ? formatPlainOutcome(entry.action, grade.grade, grade.realizedPct)
                              : 'Tracking'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.metaLine}>
                        <Text style={styles.metaText} numberOfLines={1}>
                          {`Entry ${formatUsd(entry.entryPriceUsd)} · 24h Dip ${Math.round(entry.dropProb24hPct)}% · ${formatEntryDate(entry.lockedAt)}`}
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

                      {entry.grade4h || entry.grade24h ? (
                        <View style={styles.horizonStrip}>
                          {entry.grade4h && grade4hMeta ? (
                            <View
                              testID={`track-grade-4h-${entry.id}`}
                              style={[styles.horizonTag, { backgroundColor: grade4hMeta.bg }]}
                            >
                              <Text style={[styles.horizonTagText, { color: grade4hMeta.fg }]}>
                                {`4h · ${formatPlainOutcome(entry.action, entry.grade4h.grade, entry.grade4h.realizedPct)}`}
                              </Text>
                            </View>
                          ) : null}

                          {entry.grade24h && grade24hMeta ? (
                            <View
                              testID={`track-grade-24h-${entry.id}`}
                              style={[styles.horizonTag, { backgroundColor: grade24hMeta.bg }]}
                            >
                              <Text style={[styles.horizonTagText, { color: grade24hMeta.fg }]}>
                                {`24h · ${formatPlainOutcome(entry.action, entry.grade24h.grade, entry.grade24h.realizedPct)}`}
                              </Text>
                            </View>
                          ) : entry.grade4h ? (
                            <View
                              testID={`track-grade-24h-pending-${entry.id}`}
                              style={[
                                styles.horizonTag,
                                { backgroundColor: SUNLIT_COLORS.recessedTrack },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.horizonTagText,
                                  { color: SUNLIT_COLORS.textSecondary },
                                ]}
                              >
                                24h Pending
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      ) : null}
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
                        <Text style={styles.verifyToggleText}>Verify receipt</Text>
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
                          <Text style={styles.lockMemoText}>Lock Memo</Text>
                        </SpringPressable>
                      )}
                    </View>

                    {receiptExpanded ? (
                      <View testID={`track-receipt-panel-${entry.id}`} style={styles.receiptPanel}>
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
                            ? 'Receipt verified (SHA-256 match)'
                            : 'Receipt mismatch'}
                        </Text>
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
  horizonStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  horizonTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
  },
  horizonTagText: {
    fontSize: 11,
    fontWeight: '700',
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
    gap: 3,
    padding: 8,
    borderRadius: 10,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  receiptStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
})
