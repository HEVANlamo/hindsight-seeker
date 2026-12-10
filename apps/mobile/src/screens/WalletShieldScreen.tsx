import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import type { SeekerVerifyResponse, SolanaCluster, WalletShieldResponse } from '@tapcheck/shared'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import {
  AmbientBackdrop,
  GlassCard,
  GlassPill,
  LiquidGlassView,
} from '@/src/components/GlassSurface'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  getRiskPalette,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

const CLUSTER_OPTIONS: readonly LiquidSegmentOption<SolanaCluster>[] = [
  { value: 'devnet', label: 'Devnet', testID: 'cluster-option-devnet' },
  { value: 'mainnet-beta', label: 'Mainnet', testID: 'cluster-option-mainnet' },
]

export interface WalletShieldScreenProps {
  onVerificationUpdate?: (verification: SeekerVerifyResponse | null) => void
  onInspectMint?: (mint: string) => void
}

export function WalletShieldScreen({
  onVerificationUpdate,
  onInspectMint,
}: WalletShieldScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()
  const [connectingNotice, setConnectingNotice] = useState<string | null>(null)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [verification, setVerification] = useState<SeekerVerifyResponse | null>(null)
  const [verifyError, setVerifyError] = useState<ApiError | Error | null>(null)

  const [shieldLoading, setShieldLoading] = useState(false)
  const [shield, setShield] = useState<WalletShieldResponse | null>(null)
  const [shieldError, setShieldError] = useState<ApiError | null>(null)

  const addressStr = wallet.account ? String(wallet.account.address) : null
  const [prevAddressStr, setPrevAddressStr] = useState<string | null>(addressStr)
  const shieldRequestIdRef = useRef(0)

  if (addressStr !== prevAddressStr) {
    setPrevAddressStr(addressStr)
    setVerification(null)
    setVerifyError(null)
    setShield(null)
    setShieldError(null)
  }

  const clusterLabel = wallet.cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'

  const loadShield = useCallback(async (targetAddress: string) => {
    const reqId = ++shieldRequestIdRef.current
    setShieldLoading(true)
    setShieldError(null)
    try {
      const res = await apiClient.getWalletShield(targetAddress)
      if (reqId !== shieldRequestIdRef.current) {
        return
      }
      setShield(res)
    } catch (err) {
      if (reqId !== shieldRequestIdRef.current) {
        return
      }
      setShield(null)
      if (isApiError(err)) {
        setShieldError(err)
      }
    } finally {
      if (reqId === shieldRequestIdRef.current) {
        setShieldLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!addressStr) {
      shieldRequestIdRef.current += 1
      onVerificationUpdate?.(null)
      return
    }
    onVerificationUpdate?.(null)
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadShield(addressStr)
      }
    })
    return () => {
      cancelled = true
      shieldRequestIdRef.current += 1
    }
  }, [addressStr, loadShield, onVerificationUpdate])

  const effectiveShield =
    addressStr && shield?.address === addressStr ? shield : null
  const effectiveShieldError = addressStr ? shieldError : null
  const effectiveVerification =
    addressStr && verification?.address === addressStr ? verification : null
  const effectiveVerifyError = addressStr ? verifyError : null

  const handleConnect = async (transport: 'seeker' | 'mwa') => {
    setConnectingNotice(null)
    try {
      if (transport === 'seeker') {
        await wallet.connectWithSeeker()
      } else {
        await wallet.connectWithMwa()
      }
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setConnectingNotice('Wallet connection cancelled — tap again whenever ready.')
      } else {
        setConnectingNotice(err instanceof Error ? err.message : 'Unable to connect wallet.')
      }
    }
  }

  const handleCopyAddress = () => {
    if (!addressStr) return
    Clipboard.setString(addressStr)
    setCopiedNotice(true)
    setTimeout(() => {
      setCopiedNotice(false)
    }, 1800)
  }

  const handleVerifySeeker = async () => {
    setVerifyBusy(true)
    setVerifyError(null)
    setConnectingNotice(null)
    try {
      const noncePayload = await apiClient.requestSeekerNonce()
      const signed = await wallet.signIn(
        {
          domain: noncePayload.domain,
          uri: noncePayload.uri,
          statement: noncePayload.statement,
          version: noncePayload.version,
          chainId: noncePayload.chainId,
          nonce: noncePayload.nonce,
          issuedAt: noncePayload.issuedAt,
          expirationTime: noncePayload.expirationTime,
          address: addressStr ?? undefined,
        },
        wallet.activeTransport ?? undefined,
      )
      const verified = await apiClient.verifySeekerWallet({
        address: signed.address,
        nonce: noncePayload.nonce,
        signature: signed.signature,
        signedMessage: signed.signedMessage,
      })
      setVerification(verified)
      if (verified.verified) {
        void triggerSuccessHaptic()
      }
      onVerificationUpdate?.(verified)
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setConnectingNotice('SIWS verification cancelled in wallet. Tap to retry.')
      } else if (err instanceof Error) {
        setVerifyError(err)
      }
    } finally {
      setVerifyBusy(false)
    }
  }

  const isEmptyWallet =
    effectiveShield !== null &&
    effectiveShield.balances.available &&
    (effectiveShield.balances.items?.length ?? 0) === 0 &&
    (!effectiveShield.recentTrades.available ||
      (effectiveShield.recentTrades.trades?.length ?? 0) === 0)

  const transportLabel =
    wallet.activeTransport === 'seeker'
      ? 'Seeker'
      : wallet.activeTransport === 'mwa'
        ? 'MWA'
        : 'Wallet'

  return (
    <AmbientBackdrop moodStatus={effectiveVerification?.tier === 'SEEKER_PRO' ? 'SAFE' : null}>
      <SafeAreaView edges={['top']} testID="wallet-shield-screen" style={styles.screen}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 116 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            <View style={styles.headerTextCol}>
              <Text style={styles.title}>Portfolio &amp; Safety</Text>
              <Text style={styles.subtitle}>
                Seeker SGT/SKR verification, PnL shield &amp; risk flags
              </Text>
            </View>

            <LiquidSegmentedControl
              testID="cluster-toggle-pill"
              accessibilityLabel={`Switch network cluster, active ${clusterLabel}`}
              options={CLUSTER_OPTIONS}
              value={wallet.cluster}
              onChange={(nextCluster) => wallet.setCluster(nextCluster)}
              outerRadius={22}
              height={44}
              style={styles.clusterControl}
            />
          </View>

          <LiquidGlassView variant="elevated" style={styles.primaryWalletCard}>
            {!wallet.connected ? (
              <View style={styles.connectStack}>
                <Text style={styles.cardTitle}>Connect Solana Wallet</Text>
                <Text style={styles.cardSubtitle} numberOfLines={1}>
                  Seeker Connect or Mobile Wallet Adapter
                </Text>

                <SpringPressable
                  accessibilityRole="button"
                  disabled={wallet.isConnecting}
                  testID="seeker-connect-button"
                  onPress={() => void handleConnect('seeker')}
                  style={[
                    styles.seekerConnectButton,
                    wallet.isConnecting && styles.disabledBtn,
                  ]}
                >
                  <Text style={styles.seekerConnectText}>
                    {wallet.isConnecting ? 'Connecting Seeker...' : 'Connect with Seeker'}
                  </Text>
                </SpringPressable>

                <SpringPressable
                  accessibilityRole="button"
                  disabled={wallet.isConnecting}
                  testID="mwa-connect-button"
                  onPress={() => void handleConnect('mwa')}
                  style={[
                    styles.mwaConnectButton,
                    wallet.isConnecting && styles.disabledBtn,
                  ]}
                >
                  <Text style={styles.mwaConnectText}>Connect MWA / Phantom</Text>
                </SpringPressable>
              </View>
            ) : (
              <View style={styles.connectedStack}>
                <View style={styles.connectedTopRow}>
                  <View style={styles.connectedCol}>
                    <Text style={styles.cardTitle}>
                      {wallet.account?.label ?? shortenAddress(addressStr ?? '')}
                    </Text>

                    <View style={styles.walletMetaRow}>
                      <GlassPill
                        testID="copy-wallet-pill"
                        onPress={handleCopyAddress}
                        tone="neutral"
                        style={styles.compactPill}
                      >
                        <Text style={styles.monoAddress} numberOfLines={1}>
                          {copiedNotice ? 'Copied' : shortenAddress(addressStr ?? '')}
                        </Text>
                      </GlassPill>

                      <Text style={styles.transportLabel}>
                        {transportLabel} • {clusterLabel}
                      </Text>
                    </View>
                  </View>

                  <GlassPill
                    testID="wallet-disconnect-button"
                    tone="danger"
                    onPress={() => void wallet.disconnect()}
                    style={styles.disconnectPill}
                  >
                    <Text style={styles.disconnectText}>Disconnect</Text>
                  </GlassPill>
                </View>

                <View style={styles.verifyActionRow}>
                  <GlassPill
                    testID="seeker-tier-badge"
                    tone={effectiveVerification?.tier === 'SEEKER_PRO' ? 'safe' : 'neutral'}
                    active={effectiveVerification?.tier === 'SEEKER_PRO'}
                    style={styles.tierPill}
                  >
                    <Text
                      style={[
                        styles.tierBadgeText,
                        {
                          color:
                            effectiveVerification?.tier === 'SEEKER_PRO'
                              ? SUNLIT_COLORS.safeFg
                              : SUNLIT_COLORS.textSecondary,
                        },
                      ]}
                    >
                      {effectiveVerification?.tier ?? 'FREE'}
                    </Text>
                  </GlassPill>

                  {effectiveVerification?.verified ? (
                    <View style={styles.verifiedBadgeGroup}>
                      <View
                        testID="verified-status-badge"
                        style={[
                          styles.verifiedBadge,
                          effectiveVerification.tier === 'SEEKER_PRO'
                            ? styles.verifiedBadgePro
                            : styles.verifiedBadgeStandard,
                        ]}
                      >
                        <Text
                          style={[
                            styles.verifiedBadgeText,
                            {
                              color:
                                effectiveVerification.tier === 'SEEKER_PRO'
                                  ? SUNLIT_COLORS.safeFg
                                  : SUNLIT_COLORS.accent,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {effectiveVerification.tier === 'SEEKER_PRO'
                            ? '✓ Verified · Seeker Pro'
                            : '✓ Wallet Verified · Standard'}
                        </Text>
                      </View>
                      <SpringPressable
                        accessibilityRole="button"
                        accessibilityLabel="Re-check Seeker verification"
                        testID="reverify-seeker-icon"
                        disabled={verifyBusy}
                        onPress={() => void handleVerifySeeker()}
                        style={[styles.reverifyIconBtn, verifyBusy && styles.disabledBtn]}
                      >
                        {verifyBusy ? (
                          <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                        ) : (
                          <Ionicons
                            name="refresh"
                            size={16}
                            color={SUNLIT_COLORS.textSecondary}
                          />
                        )}
                      </SpringPressable>
                    </View>
                  ) : (
                    <GlassPill
                      testID="verify-seeker-button"
                      tone="accent"
                      active
                      disabled={verifyBusy}
                      onPress={() => void handleVerifySeeker()}
                      style={styles.verifyPillButton}
                    >
                      <Text style={styles.verifyButtonText}>
                        {verifyBusy ? 'Verifying SIWS...' : 'Verify Seeker SGT'}
                      </Text>
                    </GlassPill>
                  )}
                </View>
              </View>
            )}

            {connectingNotice ? (
              <View testID="wallet-cancelled-banner" style={styles.noticeBox}>
                <Text selectable style={styles.noticeText}>
                  {connectingNotice}
                </Text>
              </View>
            ) : null}
          </LiquidGlassView>

          {effectiveVerifyError ? (
            isApiError(effectiveVerifyError) && effectiveVerifyError.kind === 'RPC_UNAVAILABLE' ? (
              <ErrorStateCard
                kind="rpc_unavailable"
                message={effectiveVerifyError.message}
                onRetry={() => void handleVerifySeeker()}
              />
            ) : (
              <ErrorStateCard
                kind="generic"
                title="Seeker Verification Error"
                message={effectiveVerifyError.message}
                onRetry={() => void handleVerifySeeker()}
              />
            )
          ) : null}

          {effectiveVerification ? (
            <GlassCard testID="seeker-verification-card" style={styles.dataCard}>
              <View style={styles.verifyHeader}>
                <Text style={styles.sectionTitle}>Seeker Membership Status</Text>
                <Text style={styles.verifiedTag}>
                  {effectiveVerification.verified ? 'SIWS Verified' : 'Pending'}
                </Text>
              </View>

              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>SGT Ownership</Text>
                <Text style={styles.kvValue}>
                  {effectiveVerification.hasSgt
                    ? `Verified (${shortenAddress(effectiveVerification.primarySgtMint ?? '')})`
                    : 'No SGT found'}
                </Text>
              </View>
              <View style={styles.hairlineDivider} />
              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>SKR Balance</Text>
                <Text style={[styles.kvValue, TABULAR_NUMS_STYLE]}>
                  {effectiveVerification.skrBalance.toLocaleString()} SKR
                </Text>
              </View>

              {effectiveVerification.sgtAlreadyClaimedByOtherWallet ? (
                <View testID="sgt-sybil-warning" style={styles.sybilBox}>
                  <Text style={styles.sybilText} numberOfLines={2}>
                    Anti-Sybil: SGT claimed by another wallet • Tier stays FREE
                  </Text>
                </View>
              ) : null}
            </GlassCard>
          ) : null}

          {shieldLoading ? (
            <GlassCard style={styles.loadingCard}>
              <ActivityIndicator size="large" color={SUNLIT_COLORS.accent} />
              <Text style={styles.cardSubtitle}>Loading Portfolio &amp; Safety balances &amp; PnL...</Text>
            </GlassCard>
          ) : null}

          {!shieldLoading && effectiveShieldError ? (
            <ErrorStateCard
              kind={
                effectiveShieldError.kind === 'OFFLINE'
                  ? 'offline'
                  : effectiveShieldError.kind === 'RATE_LIMITED'
                    ? 'rate_limited'
                    : 'generic'
              }
              message={effectiveShieldError.message}
              retryAfterSeconds={effectiveShieldError.retryAfterSeconds}
              onRetry={addressStr ? () => void loadShield(addressStr) : undefined}
            />
          ) : null}

          {!shieldLoading && effectiveShield ? (
            <View style={styles.shieldStack}>
              <GlassCard style={styles.dataCard}>
                <View style={styles.verifyHeader}>
                  <Text style={styles.sectionTitle}>SOL Balance</Text>
                  <Text testID="wallet-sol-balance" style={styles.solValue}>
                    {effectiveShield.solBalance !== null
                      ? `${effectiveShield.solBalance.toFixed(4)} SOL`
                      : '--'}
                  </Text>
                </View>
                <Text style={styles.sourceText}>Source: {effectiveShield.dataSource}</Text>
              </GlassCard>

              {effectiveShield.riskFlags.length > 0 ? (
                <GlassCard testID="wallet-risk-flags" style={styles.dataCard}>
                  <Text style={styles.sectionTitle}>
                    Risk Flags ({effectiveShield.riskFlags.length})
                  </Text>
                  {effectiveShield.riskFlags.map((flag, idx) => {
                    const palette = getRiskPalette(flag.severity)
                    return (
                      <View
                        key={`${flag.mint}-${idx}`}
                        style={[
                          styles.flagRow,
                          { borderLeftColor: palette.border, backgroundColor: palette.bg },
                        ]}
                      >
                        <Text style={[styles.flagTitle, { color: palette.fg }]}>
                          {flag.severity} • {flag.symbol}
                        </Text>
                        <Text style={styles.flagReason}>{flag.reason}</Text>
                      </View>
                    )
                  })}
                </GlassCard>
              ) : null}

              {isEmptyWallet ? (
                <ErrorStateCard kind="empty_wallet" />
              ) : (
                <>
                  <GlassCard testID="wallet-balances-card" style={styles.dataCard}>
                    <Text style={styles.sectionTitle}>Token Balances</Text>
                    {effectiveShield.balances.available && effectiveShield.balances.items ? (
                      effectiveShield.balances.items.map((item) => (
                        <SpringPressable
                          key={item.mint}
                          testID={`wallet-balance-row-${item.mint}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Inspect ${item.symbol ?? item.mint} in Forecast`}
                          onPress={() => onInspectMint?.(item.mint)}
                          style={styles.balanceRow}
                        >
                          <View style={styles.balanceLeft}>
                            <Text style={styles.balanceSymbol}>
                              {item.symbol ?? shortenAddress(item.mint)}
                            </Text>
                            <Text style={styles.balanceAmount}>
                              {item.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                            </Text>
                          </View>
                          <View style={styles.balanceRight}>
                            <Text style={styles.balanceUsd}>{formatUsd(item.valueUsd)}</Text>
                            <Ionicons
                              name="chevron-forward"
                              size={14}
                              color={SUNLIT_COLORS.textMuted}
                            />
                          </View>
                        </SpringPressable>
                      ))
                    ) : (
                      <Text style={styles.analystNote}>
                        Requires CoinGecko Analyst+ key for full wallet token balances
                        {effectiveShield.balances.unavailableReason
                          ? ` (${effectiveShield.balances.unavailableReason})`
                          : '.'}
                      </Text>
                    )}
                  </GlassCard>

                  <GlassCard testID="wallet-pnl-card" style={styles.dataCard}>
                    <Text style={styles.sectionTitle}>PnL Shield</Text>
                    {effectiveShield.pnl.available ? (
                      <View style={styles.pnlStrip}>
                        <View style={styles.pnlColumn}>
                          <Text style={styles.kvLabel}>Realized</Text>
                          <Text style={styles.pnlValue}>
                            {formatCompactUsd(effectiveShield.pnl.realizedPnlUsd)}
                          </Text>
                        </View>
                        <View style={styles.pnlDivider} />
                        <View style={styles.pnlColumn}>
                          <Text style={styles.kvLabel}>Unrealized</Text>
                          <Text style={styles.pnlValue}>
                            {formatCompactUsd(effectiveShield.pnl.unrealizedPnlUsd)}
                          </Text>
                        </View>
                        <View style={styles.pnlDivider} />
                        <View style={styles.pnlColumn}>
                          <Text style={styles.kvLabel}>Win Rate</Text>
                          <Text style={styles.pnlValue}>
                            {formatPct(effectiveShield.pnl.winRatePct, false)}
                          </Text>
                        </View>
                      </View>
                    ) : (
                      <Text style={styles.analystNote}>
                        Requires CoinGecko Analyst+ key for wallet PnL analytics.
                      </Text>
                    )}
                  </GlassCard>

                  <GlassCard testID="wallet-trades-card" style={styles.dataCard}>
                    <Text style={styles.sectionTitle}>Recent DEX Trades</Text>
                    {effectiveShield.recentTrades.available &&
                    effectiveShield.recentTrades.trades &&
                    effectiveShield.recentTrades.trades.length > 0 ? (
                      effectiveShield.recentTrades.trades.slice(0, 6).map((t) => (
                        <View key={t.txHash} style={styles.tradeRow}>
                          <Text style={styles.tradeType}>
                            {t.type.toUpperCase()} {t.tokenSymbol ?? ''}
                          </Text>
                          <Text style={styles.tradeUsd}>{formatUsd(t.volumeUsd)}</Text>
                        </View>
                      ))
                    ) : (
                      <Text style={styles.cardSubtitle}>
                        {effectiveShield.recentTrades.available
                          ? 'No recent DEX trades found.'
                          : 'Recent DEX trades unavailable in current mode.'}
                      </Text>
                    )}
                  </GlassCard>
                </>
              )}
            </View>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>
      </SafeAreaView>
    </AmbientBackdrop>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: SUNLIT_COLORS.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  clusterControl: {
    minWidth: 150,
  },
  primaryWalletCard: {
    padding: 18,
    gap: 12,
  },
  dataCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    gap: 10,
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: SUNLIT_COLORS.hairline,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  cardSubtitle: {
    fontSize: 13,
    color: SUNLIT_COLORS.textSecondary,
  },
  connectStack: {
    gap: 10,
  },
  seekerConnectButton: {
    minHeight: 54,
    width: '100%',
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(10, 132, 255, 0.36)',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  seekerConnectText: {
    fontSize: 15,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  mwaConnectButton: {
    minHeight: 46,
    width: '100%',
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 11,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  mwaConnectText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  disabledBtn: {
    opacity: 0.45,
  },
  connectedStack: {
    gap: 12,
  },
  connectedTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  connectedCol: {
    flex: 1,
    gap: 6,
  },
  walletMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  compactPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  monoAddress: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.safeFg,
    fontWeight: '700',
  },
  transportLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  disconnectPill: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  disconnectText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
  },
  verifyActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tierPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  verifyPillButton: {
    flex: 1,
    minHeight: 44,
  },
  verifyButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  verifiedBadgeGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  verifiedBadge: {
    flexShrink: 1,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifiedBadgePro: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.34)',
  },
  verifiedBadgeStandard: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(10, 132, 255, 0.36)',
  },
  verifiedBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  reverifyIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  noticeBox: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.warnFg,
  },
  verifyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  verifiedTag: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  tierBadgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  kvLabel: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  kvValue: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  sybilBox: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  sybilText: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textPrimary,
  },
  loadingCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  shieldStack: {
    gap: 14,
  },
  solValue: {
    fontSize: 18,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
    ...TABULAR_NUMS_STYLE,
  },
  sourceText: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  flagRow: {
    borderLeftWidth: 3,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingLeft: 10,
    paddingRight: 10,
    paddingVertical: 8,
    gap: 2,
  },
  flagTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  flagReason: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textPrimary,
  },
  balanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  balanceLeft: {
    gap: 2,
  },
  balanceRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  balanceSymbol: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  balanceAmount: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  balanceUsd: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  analystNote: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.warnFg,
  },
  pnlStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 4,
  },
  pnlColumn: {
    flex: 1,
    gap: 4,
  },
  pnlDivider: {
    width: StyleSheet.hairlineWidth,
    height: 30,
    backgroundColor: SUNLIT_COLORS.hairline,
    marginHorizontal: 10,
  },
  pnlValue: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  tradeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  tradeType: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  tradeUsd: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
})
