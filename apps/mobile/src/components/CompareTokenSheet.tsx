import { Ionicons } from '@expo/vector-icons'
import {
  extractSolanaMintFromInput,
  SAMPLE_MINTS,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import * as Sharing from 'expo-sharing'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { captureRef } from 'react-native-view-shot'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import {
  buildCompareRows,
  CompareShareCard,
} from '@/src/components/CompareShareCard'
import { GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { apiClient, isApiError } from '@/src/services/apiClient'
import { getCachedTokenAudit } from '@/src/services/auditCache'
import {
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface CompareTokenSheetProps {
  visible: boolean
  baseAudit: TokenAuditResponse
  onClose: () => void
}

const BENCHMARKS = [
  { symbol: 'JUP', mint: SAMPLE_MINTS.JUP },
  { symbol: 'SOL', mint: SAMPLE_MINTS.SOL },
  { symbol: 'BONK', mint: SAMPLE_MINTS.BONK },
] as const

export function CompareTokenSheet({
  visible,
  baseAudit,
  onClose,
}: CompareTokenSheetProps) {
  const defaultTargetMint: string =
    baseAudit.mint === SAMPLE_MINTS.JUP ? SAMPLE_MINTS.SOL : SAMPLE_MINTS.JUP

  const [mintInput, setMintInput] = useState<string>(defaultTargetMint)
  const [targetMint, setTargetMint] = useState<string>(defaultTargetMint)
  const [rightAudit, setRightAudit] = useState<TokenAuditResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareNotice, setShareNotice] = useState<string | null>(null)

  const sessionCacheRef = useRef(new Map<string, TokenAuditResponse>())
  const inFlightMintRef = useRef<string | null>(null)
  const requestIdRef = useRef<number>(0)
  const rightAuditRef = useRef<TokenAuditResponse | null>(null)
  const loadingRef = useRef<boolean>(false)
  const fetchErrorRef = useRef<string | null>(null)
  const shareCardRef = useRef<React.ComponentRef<typeof View> | null>(null)

  useEffect(() => {
    if (baseAudit?.mint) {
      sessionCacheRef.current.set(baseAudit.mint, baseAudit)
    }
  }, [baseAudit])

  const commitRightAudit = useCallback((next: TokenAuditResponse | null) => {
    rightAuditRef.current = next
    setRightAudit(next)
  }, [])

  const commitLoading = useCallback((next: boolean) => {
    loadingRef.current = next
    setLoading(next)
  }, [])

  const commitFetchError = useCallback((next: string | null) => {
    fetchErrorRef.current = next
    setFetchError(next)
  }, [])

  const loadComparisonToken = useCallback(
    async (rawInput: string) => {
      setInputError(null)
      setShareNotice(null)

      const extracted = extractSolanaMintFromInput(rawInput)
      if (!extracted) {
        setInputError('Enter a valid Solana mint, Solana Pay URI, or DEX URL.')
        return
      }
      if (extracted === baseAudit.mint) {
        setInputError('Select a different token to compare against.')
        return
      }

      setTargetMint(extracted)
      setMintInput(extracted)

      // Same-mint no-op (only when idle so A -> B (slow) -> A cancels in-flight B)
      if (
        extracted === rightAuditRef.current?.mint &&
        !fetchErrorRef.current &&
        !loadingRef.current &&
        inFlightMintRef.current === null
      ) {
        return
      }

      // In-flight no-op (covers both active loading and pre-network persistent-cache check)
      if (
        (loadingRef.current && extracted === inFlightMintRef.current) ||
        inFlightMintRef.current === extracted
      ) {
        return
      }

      // Session cache hit (0ms render)
      const sessionHit = sessionCacheRef.current.get(extracted)
      if (sessionHit) {
        ++requestIdRef.current
        inFlightMintRef.current = null
        commitFetchError(null)
        commitLoading(false)
        commitRightAudit(sessionHit)
        return
      }

      // Synchronous claim before async persistent cache lookup
      const reqId = ++requestIdRef.current
      inFlightMintRef.current = extracted
      commitFetchError(null)

      try {
        const cached = await getCachedTokenAudit(extracted)
        if (reqId !== requestIdRef.current) return

        if (cached?.audit) {
          sessionCacheRef.current.set(extracted, cached.audit)
          inFlightMintRef.current = null
          commitLoading(false)
          commitRightAudit(cached.audit)
          return
        }

        commitLoading(true)
        const result = await apiClient.getTokenAudit(extracted)
        if (reqId !== requestIdRef.current) return

        sessionCacheRef.current.set(extracted, result)
        commitRightAudit(result)
      } catch (err) {
        if (reqId !== requestIdRef.current) return
        commitRightAudit(null)
        if (isApiError(err)) {
          commitFetchError(err.message)
        } else {
          commitFetchError(
            err instanceof Error ? err.message : 'Unable to fetch token for comparison.',
          )
        }
      } finally {
        if (reqId === requestIdRef.current) {
          inFlightMintRef.current = null
          commitLoading(false)
        }
      }
    },
    [baseAudit.mint, commitFetchError, commitLoading, commitRightAudit],
  )

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    const nextDefault =
      baseAudit.mint === SAMPLE_MINTS.JUP ? SAMPLE_MINTS.SOL : SAMPLE_MINTS.JUP
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadComparisonToken(nextDefault)
      }
    })
    return () => {
      cancelled = true
    }
  }, [baseAudit.mint, loadComparisonToken, visible])

  const leftSymbol = (baseAudit.token?.symbol ?? baseAudit.mint.slice(0, 6)).toUpperCase()
  const rightSymbol = rightAudit
    ? (rightAudit.token?.symbol ?? rightAudit.mint.slice(0, 6)).toUpperCase()
    : '---'

  const rows = useMemo(() => {
    if (!rightAudit) return []
    return buildCompareRows(baseAudit, rightAudit)
  }, [baseAudit, rightAudit])

  const handleShareCompareCard = async () => {
    if (!rightAudit || shareBusy) return
    setShareBusy(true)
    setShareNotice(null)
    const summary = `Hindsight Token Compare: $${leftSymbol} (${baseAudit.riskScore.totalScore}/100) vs $${rightSymbol} (${rightAudit.riskScore.totalScore}/100) | Data powered by CoinGecko`

    try {
      let uri: string | undefined
      if (shareCardRef.current) {
        try {
          const captured = await captureRef(shareCardRef as never, {
            format: 'png',
            quality: 1,
            result: 'tmpfile',
            width: 1080,
            height: 1350,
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
          const canShare = await Sharing.isAvailableAsync()
          if (canShare) {
            await Sharing.shareAsync(uri, {
              mimeType: 'image/png',
              dialogTitle: `Share ${leftSymbol} vs ${rightSymbol}`,
              UTI: 'public.png',
            })
            setShareNotice('VS Battle card PNG shared.')
            return
          }
        } catch {
          // Fall through to Share.share text summary
        }
      }

      await Share.share({
        message: summary,
        title: `Hindsight Token Compare: $${leftSymbol} vs $${rightSymbol}`,
      })
      setShareNotice('VS Battle summary shared.')
    } catch {
      setShareNotice('Unable to share VS Battle card right now.')
    } finally {
      setShareBusy(false)
    }
  }

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Compare Tokens"
      subtitle={`$${leftSymbol} (${shortenAddress(baseAudit.mint)}) vs benchmark or custom mint`}
      testID="compare-token-sheet"
      maxHeightRatio={0.9}
      contentStyle={styles.sheetBody}
    >
      <View style={styles.benchmarkRow}>
        {BENCHMARKS.map((bench) => {
          const isSelf = bench.mint === baseAudit.mint
          const isActive = targetMint === bench.mint && !isSelf
          return (
            <GlassPill
              key={bench.symbol}
              testID={`compare-benchmark-${bench.symbol}`}
              tone={isActive ? 'accent' : 'neutral'}
              active={isActive}
              disabled={isSelf}
              accessibilityState={{ selected: isActive, disabled: isSelf }}
              onPress={() => void loadComparisonToken(bench.mint)}
              style={[
                styles.benchmarkPill,
                isActive ? styles.benchmarkPillActive : undefined,
              ]}
            >
              <Text
                style={[
                  styles.benchmarkText,
                  isActive ? styles.benchmarkTextActive : undefined,
                  isSelf ? styles.benchmarkTextMuted : undefined,
                ]}
              >
                {isSelf ? `${bench.symbol} (Active)` : `vs ${bench.symbol}`}
              </Text>
            </GlassPill>
          )
        })}
      </View>

      <View style={styles.inputRow}>
        <TextInput
          testID="compare-mint-input"
          value={mintInput}
          onChangeText={(text) => {
            setMintInput(text)
            if (inputError) setInputError(null)
          }}
          onSubmitEditing={() => void loadComparisonToken(mintInput)}
          placeholder="Paste mint address or DEX URL..."
          placeholderTextColor={SUNLIT_COLORS.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.mintInput}
        />
        <GlassPill
          testID="compare-fetch-button"
          tone="accent"
          active
          onPress={() => void loadComparisonToken(mintInput)}
          style={styles.fetchBtn}
        >
          <Text style={styles.fetchBtnText}>Compare</Text>
        </GlassPill>
      </View>

      {inputError ? (
        <View testID="compare-input-error" style={styles.errorBanner}>
          <Text selectable style={styles.errorText}>
            {inputError}
          </Text>
        </View>
      ) : null}

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.bodyScroll}
      >
        {loading ? (
          <View testID="compare-loading" style={styles.loadingBox}>
            <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
            <Text style={styles.loadingText}>Auditing opponent token...</Text>
          </View>
        ) : null}

        {!loading && fetchError ? (
          <View testID="compare-fetch-error" style={styles.fetchErrorBox}>
            <Text selectable style={styles.fetchErrorText}>
              {fetchError}
            </Text>
            <GlassPill
              testID="compare-retry-button"
              tone="accent"
              active
              onPress={() => void loadComparisonToken(targetMint)}
              style={styles.retryPill}
            >
              <Text style={styles.fetchBtnText}>Retry</Text>
            </GlassPill>
          </View>
        ) : null}

        {!loading && rightAudit ? (
          <View style={styles.tableContainer}>
            <View style={styles.tableHeaderRow}>
              <Text style={styles.colHeaderLeft} numberOfLines={1}>
                ${leftSymbol}
              </Text>
              <Text style={styles.colHeaderCenter}>METRIC</Text>
              <Text style={styles.colHeaderRight} numberOfLines={1}>
                ${rightSymbol}
              </Text>
            </View>

            {rows.map((row) => (
              <View key={row.key} style={styles.tableRow}>
                <View style={styles.cellLeft}>
                  {row.winner === 'left' ? (
                    <View
                      testID={`compare-winner-left-${row.key}`}
                      style={styles.winnerDot}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.cellValue,
                      row.winner === 'left' ? styles.cellValueWinner : undefined,
                    ]}
                    numberOfLines={1}
                  >
                    {row.leftValue}
                  </Text>
                </View>

                <Text style={styles.metricCenterLabel} numberOfLines={1}>
                  {row.label}
                </Text>

                <View style={styles.cellRight}>
                  <Text
                    style={[
                      styles.cellValue,
                      row.winner === 'right' ? styles.cellValueWinner : undefined,
                    ]}
                    numberOfLines={1}
                  >
                    {row.rightValue}
                  </Text>
                  {row.winner === 'right' ? (
                    <View
                      testID={`compare-winner-right-${row.key}`}
                      style={styles.winnerDot}
                    />
                  ) : null}
                </View>
              </View>
            ))}

            <GlassPill
              testID="share-compare-card-button"
              tone="accent"
              active
              disabled={shareBusy}
              onPress={() => void handleShareCompareCard()}
              style={styles.shareBtn}
            >
              <Ionicons name="share-outline" size={16} color={SUNLIT_COLORS.accent} />
              <Text style={styles.fetchBtnText}>
                {shareBusy ? 'Rendering 1080×1350 PNG...' : 'Share VS Card'}
              </Text>
            </GlassPill>

            {shareNotice ? (
              <Text testID="compare-share-notice" style={styles.shareNotice}>
                {shareNotice}
              </Text>
            ) : null}
          </View>
        ) : null}

        <CoinGeckoAttribution compact />
      </ScrollView>

      {rightAudit ? (
        <View pointerEvents="none" collapsable={false} style={styles.offscreenCapture}>
          <CompareShareCard
            ref={shareCardRef}
            leftAudit={baseAudit}
            rightAudit={rightAudit}
          />
        </View>
      ) : null}
    </InteractiveLiquidSheet>
  )
}

const styles = StyleSheet.create({
  sheetBody: {
    gap: 10,
  },
  benchmarkRow: {
    flexDirection: 'row',
    gap: 8,
  },
  benchmarkPill: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  benchmarkPillActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: SUNLIT_COLORS.accent,
  },
  benchmarkText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  benchmarkTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  benchmarkTextMuted: {
    color: SUNLIT_COLORS.textMuted,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mintInput: {
    flex: 1,
    minHeight: 42,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  fetchBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
  },
  fetchBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  errorBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  bodyScroll: {
    gap: 12,
    paddingBottom: 6,
  },
  loadingBox: {
    paddingVertical: 28,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  fetchErrorBox: {
    padding: 14,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(220, 38, 38, 0.32)',
    backgroundColor: SUNLIT_COLORS.dangerBg,
    gap: 10,
    alignItems: 'flex-start',
  },
  fetchErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  retryPill: {
    minHeight: 36,
    paddingHorizontal: 16,
  },
  tableContainer: {
    gap: 2,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SUNLIT_COLORS.hairline,
  },
  colHeaderLeft: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  colHeaderCenter: {
    width: 96,
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    letterSpacing: 0.6,
  },
  colHeaderRight: {
    flex: 1,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SUNLIT_COLORS.hairline,
    gap: 6,
  },
  cellLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cellRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
  },
  winnerDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: SUNLIT_COLORS.safe,
  },
  metricCenterLabel: {
    width: 96,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  cellValue: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  cellValueWinner: {
    color: SUNLIT_COLORS.textPrimary,
  },
  shareBtn: {
    marginTop: 12,
    minHeight: 46,
    width: '100%',
    gap: 6,
  },
  shareNotice: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
    textAlign: 'center',
  },
  offscreenCapture: {
    position: 'absolute',
    left: -9999,
    top: 0,
  },
})
