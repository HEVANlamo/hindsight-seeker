import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  formatTicker,
  isValidSolanaAddress,
  type SeekerVerifyResponse,
  type SolanaCluster,
  type WalletShieldResponse,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient } from '@/src/services/apiClient'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import {
  fetchWalletTriage,
  looksLikeWalletOrSkrInput,
  type TriageHolding,
  type TriageUrgency,
  type WalletTriageResult,
} from '@/src/services/triageClient'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatUsd,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

const CLUSTER_OPTIONS: readonly LiquidSegmentOption<SolanaCluster>[] = [
  { value: 'mainnet-beta', label: 'Mainnet', testID: 'wallet-cluster-mainnet' },
  { value: 'devnet', label: 'Devnet', testID: 'wallet-cluster-devnet' },
]

export interface WalletSeekerSheetProps {
  visible: boolean
  onClose: () => void
  verification: SeekerVerifyResponse | null
  onVerificationChange: (verification: SeekerVerifyResponse | null) => void
  onSelectMint?: (mint: string) => void
}

function getActionBadgeColors(
  urgency: TriageUrgency,
  actionLabel: string,
): { bg: string; border: string; fg: string } {
  const normalized = actionLabel.toLowerCase()
  if (urgency === 'EXIT_NOW' || normalized.includes('exit risk')) {
    return {
      bg: SUNLIT_COLORS.dangerBg,
      border: 'rgba(220, 38, 38, 0.30)',
      fg: SUNLIT_COLORS.dangerFg,
    }
  }
  if (normalized.includes('take profit')) {
    return {
      bg: SUNLIT_COLORS.safeBg,
      border: 'rgba(22, 163, 74, 0.30)',
      fg: SUNLIT_COLORS.safeFg,
    }
  }
  if (urgency === 'TRIM_PROFIT' || normalized.includes('trim')) {
    return {
      bg: SUNLIT_COLORS.warnBg,
      border: 'rgba(217, 119, 6, 0.30)',
      fg: SUNLIT_COLORS.warnFg,
    }
  }
  if (urgency === 'WATCH_RISK') {
    return {
      bg: SUNLIT_COLORS.accentBg,
      border: 'rgba(0, 122, 255, 0.28)',
      fg: SUNLIT_COLORS.accent,
    }
  }
  return {
    bg: SUNLIT_COLORS.recessedTrack,
    border: SUNLIT_COLORS.border,
    fg: SUNLIT_COLORS.textSecondary,
  }
}

function getRiskPillColors(dropProb24hPct: number | null): {
  bg: string
  border: string
  fg: string
} {
  if (dropProb24hPct === null || !Number.isFinite(dropProb24hPct)) {
    return {
      bg: SUNLIT_COLORS.recessedTrack,
      border: SUNLIT_COLORS.border,
      fg: SUNLIT_COLORS.textMuted,
    }
  }
  if (dropProb24hPct >= 60) {
    return {
      bg: SUNLIT_COLORS.dangerBg,
      border: 'rgba(220, 38, 38, 0.30)',
      fg: SUNLIT_COLORS.dangerFg,
    }
  }
  if (dropProb24hPct >= 45) {
    return {
      bg: SUNLIT_COLORS.warnBg,
      border: 'rgba(217, 119, 6, 0.30)',
      fg: SUNLIT_COLORS.warnFg,
    }
  }
  return {
    bg: SUNLIT_COLORS.safeBg,
    border: 'rgba(22, 163, 74, 0.28)',
    fg: SUNLIT_COLORS.safeFg,
  }
}

/**
 * Interactive sheet for connecting Seeker / MWA, verifying Seeker Genesis Token (SGT),
 * scanning any watch-only `.skr` domain or Solana wallet, and prioritizing exits.
 */
export function WalletSeekerSheet({
  visible,
  onClose,
  verification,
  onVerificationChange,
  onSelectMint,
}: WalletSeekerSheetProps) {
  const wallet = useTapCheckWallet()
  const [connectBusy, setConnectBusy] = useState(false)
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [copiedNotice, setCopiedNotice] = useState(false)

  const [watchInput, setWatchInput] = useState('')
  const [activeWatchTarget, setActiveWatchTarget] = useState<string | null>(null)
  const [holdingsLoading, setHoldingsLoading] = useState(false)
  const [triage, setTriage] = useState<WalletTriageResult | null>(null)
  const [triageError, setTriageError] = useState<string | null>(null)
  const [shield, setShield] = useState<WalletShieldResponse | null>(null)
  const reqIdRef = useRef(0)

  const addressStr = wallet.account?.address ? String(wallet.account.address) : null
  const [prevAddressStr, setPrevAddressStr] = useState<string | null>(addressStr)
  if (addressStr !== prevAddressStr) {
    setPrevAddressStr(addressStr)
    if (!activeWatchTarget) {
      setShield(null)
      setTriage(null)
      setTriageError(null)
    }
    setNotice(null)
    setErrorMessage(null)
    setCopiedNotice(false)
    if (!addressStr) {
      onVerificationChange(null)
    }
  }

  const loadPortfolioRadar = useCallback(async (targetAddressOrSkr: string) => {
    const reqId = ++reqIdRef.current
    setHoldingsLoading(true)
    setTriageError(null)

    try {
      const triageResult = await fetchWalletTriage(targetAddressOrSkr)
      if (reqId === reqIdRef.current) {
        setTriage(triageResult)
        setShield(null)
        setTriageError(null)
      }
    } catch (triageErr) {
      if (isValidSolanaAddress(targetAddressOrSkr)) {
        try {
          const fallbackShield = await apiClient.getWalletShield(targetAddressOrSkr)
          if (reqId === reqIdRef.current) {
            setTriage(null)
            setShield(fallbackShield)
            setTriageError(null)
          }
          return
        } catch {
          // Fall through to error state below
        }
      }
      if (reqId === reqIdRef.current) {
        setTriage(null)
        setShield(null)
        setTriageError(
          triageErr instanceof Error ? triageErr.message : 'Unable to scan wallet holdings.',
        )
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setHoldingsLoading(false)
      }
    }
  }, [])

  const activeRadarTarget =
    activeWatchTarget ?? (wallet.connected && addressStr ? addressStr : null)

  useEffect(() => {
    if (!visible || !activeRadarTarget) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadPortfolioRadar(activeRadarTarget)
      }
    })
    return () => {
      cancelled = true
      reqIdRef.current += 1
    }
  }, [activeRadarTarget, loadPortfolioRadar, visible])

  const effectiveVerification =
    addressStr && verification?.address === addressStr ? verification : null

  const rawLabel = wallet.account?.label?.trim() ?? ''
  const skrDomain = rawLabel.toLowerCase().endsWith('.skr') ? rawLabel : null
  const displayName = skrDomain || rawLabel || (addressStr ? shortenAddress(addressStr) : 'Wallet')

  const transportLabel =
    wallet.activeTransport === 'seeker'
      ? 'Seeker'
      : wallet.activeTransport === 'mwa'
        ? 'MWA'
        : 'Wallet'
  const clusterLabel = wallet.cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'

  const handleConnect = async (transport: 'seeker' | 'mwa') => {
    setConnectBusy(true)
    setNotice(null)
    setErrorMessage(null)
    try {
      await wallet.connect(transport)
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setNotice('Connection cancelled.')
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to connect wallet.')
      }
    } finally {
      setConnectBusy(false)
    }
  }

  const handleDisconnect = async () => {
    setNotice(null)
    setErrorMessage(null)
    onVerificationChange(null)
    await wallet.disconnect()
  }

  const handleCopyAddress = () => {
    if (!addressStr) return
    Clipboard.setString(addressStr)
    setCopiedNotice(true)
    setTimeout(() => setCopiedNotice(false), 1800)
  }

  const handleVerifySgt = async () => {
    if (!addressStr) return
    setVerifyBusy(true)
    setNotice(null)
    setErrorMessage(null)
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
          address: addressStr,
        },
        wallet.activeTransport ?? undefined,
      )
      const verified = await apiClient.verifySeekerWallet({
        address: signed.address,
        nonce: noncePayload.nonce,
        signature: signed.signature,
        signedMessage: signed.signedMessage,
      })
      onVerificationChange(verified)
      if (verified.verified) {
        void triggerSuccessHaptic()
      }
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setNotice('Verification cancelled.')
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to verify Seeker SGT.')
      }
    } finally {
      setVerifyBusy(false)
    }
  }

  const handleScanWatchTarget = () => {
    const trimmed = watchInput.trim()
    if (!looksLikeWalletOrSkrInput(trimmed)) {
      setTriageError('Enter a valid Solana wallet address or .skr domain.')
      return
    }
    setTriageError(null)
    if (trimmed === activeWatchTarget) {
      void loadPortfolioRadar(trimmed)
      return
    }
    setActiveWatchTarget(trimmed)
  }

  const handleResetToConnectedWallet = () => {
    setWatchInput('')
    setActiveWatchTarget(null)
    setTriageError(null)
  }

  const handleSelectHolding = (mint: string) => {
    onSelectMint?.(mint)
    onClose()
  }

  const fallbackHoldings =
    shield?.balances.available && shield.balances.items ? shield.balances.items : []
  const triageHoldings: TriageHolding[] = triage?.holdings ?? []
  const showRadarCard =
    wallet.connected ||
    activeWatchTarget !== null ||
    triage !== null ||
    shield !== null ||
    holdingsLoading ||
    triageError !== null

  const radarTargetBadge = triage
    ? triage.resolvedFromSkr ?? shortenAddress(triage.walletAddress)
    : activeWatchTarget
      ? activeWatchTarget.toLowerCase().endsWith('.skr')
        ? activeWatchTarget
        : shortenAddress(activeWatchTarget)
      : shield?.solBalance !== null && shield?.solBalance !== undefined
        ? `${shield.solBalance.toFixed(3)} SOL`
        : null

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Wallet"
      subtitle="Solana wallet, watch-only radar, and SGT"
      testID="wallet-seeker-sheet"
      maxHeightRatio={0.88}
      contentStyle={styles.sheetBody}
    >
      <LiquidSegmentedControl
        testID="wallet-cluster-segmented"
        accessibilityLabel={`Switch network, active ${clusterLabel}`}
        options={CLUSTER_OPTIONS}
        value={wallet.cluster}
        onChange={(nextCluster) => wallet.setCluster(nextCluster)}
        outerRadius={20}
        height={40}
      />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollBody}
      >
        {notice ? (
          <View testID="wallet-sheet-notice" style={styles.noticeBanner}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View testID="wallet-sheet-error" style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {!wallet.connected ? (
          <GlassCard style={styles.card}>
            <Text style={styles.cardTitle}>Connect Wallet</Text>
            <Text style={styles.cardSubtitle}>
              Seeker or Mobile Wallet Adapter.
            </Text>

            <View style={styles.connectButtons}>
              <GlassPill
                testID="wallet-sheet-connect-seeker"
                tone="accent"
                active
                disabled={connectBusy || wallet.isConnecting}
                onPress={() => void handleConnect('seeker')}
                style={styles.flexPill}
              >
                <Text style={styles.accentBtnText}>
                  {connectBusy || wallet.isConnecting ? 'Connecting...' : 'Connect Seeker'}
                </Text>
              </GlassPill>

              <GlassPill
                testID="wallet-sheet-connect-mwa"
                tone="neutral"
                disabled={connectBusy || wallet.isConnecting}
                onPress={() => void handleConnect('mwa')}
                style={styles.flexPill}
              >
                <Text style={styles.secondaryBtnText}>Connect MWA</Text>
              </GlassPill>
            </View>
          </GlassCard>
        ) : (
          <GlassCard style={styles.card}>
            <View style={styles.connectedHeader}>
              <View style={styles.identityCol}>
                <View style={styles.identityTitleRow}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {displayName}
                  </Text>
                  {effectiveVerification?.hasSgt ? (
                    <View testID="wallet-sheet-sgt-badge" style={styles.sgtBadge}>
                      <Text style={styles.sgtBadgeText}>Seeker SGT</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.addressMetaRow}>
                  <GlassPill
                    testID="wallet-sheet-copy-address"
                    tone="neutral"
                    onPress={handleCopyAddress}
                    style={styles.addressPill}
                  >
                    <Text style={styles.monoText}>
                      {copiedNotice ? 'Copied' : shortenAddress(addressStr ?? '')}
                    </Text>
                  </GlassPill>
                  <Text style={styles.metaText}>
                    {transportLabel} • {clusterLabel}
                  </Text>
                </View>
              </View>

              <GlassPill
                testID="wallet-sheet-disconnect"
                tone="danger"
                onPress={() => void handleDisconnect()}
                style={styles.disconnectPill}
              >
                <Text style={styles.dangerBtnText}>Disconnect</Text>
              </GlassPill>
            </View>

            <View style={styles.sgtSection}>
              <View style={styles.sgtInfoRow}>
                <Text style={styles.sgtLabel}>Seeker SGT</Text>
                <Text style={styles.sgtValue}>
                  {effectiveVerification
                    ? effectiveVerification.hasSgt
                      ? effectiveVerification.tier === 'SEEKER_PRO'
                        ? 'Verified · Pro'
                        : 'Verified'
                      : 'Not found'
                    : 'Not verified'}
                </Text>
              </View>

              {effectiveVerification ? (
                <View style={styles.sgtInfoRow}>
                  <Text style={styles.sgtLabel}>SKR Balance</Text>
                  <Text style={[styles.sgtValue, TABULAR_NUMS_STYLE]}>
                    {effectiveVerification.skrBalance.toLocaleString()} SKR
                  </Text>
                </View>
              ) : null}

              <GlassPill
                testID="wallet-sheet-verify-sgt"
                tone={effectiveVerification?.hasSgt ? 'safe' : 'accent'}
                active
                disabled={verifyBusy}
                onPress={() => void handleVerifySgt()}
                style={styles.fullPill}
              >
                <Text
                  style={
                    effectiveVerification?.hasSgt ? styles.safeBtnText : styles.accentBtnText
                  }
                >
                  {verifyBusy
                    ? 'Verifying...'
                    : effectiveVerification?.verified
                      ? 'Re-verify SGT'
                      : 'Verify Seeker SGT'}
                </Text>
              </GlassPill>
            </View>
          </GlassCard>
        )}

        <GlassCard testID="wallet-watch-only-card" style={styles.card}>
          <Text style={styles.sectionTitle}>Watch-Only Radar</Text>
          <Text style={styles.cardSubtitle}>
            Scan any .skr domain or Solana wallet without connecting.
          </Text>

          <View style={styles.watchInputRow}>
            <TextInput
              testID="wallet-watch-input"
              value={watchInput}
              onChangeText={(next) => {
                setWatchInput(next)
                if (triageError) setTriageError(null)
              }}
              onSubmitEditing={handleScanWatchTarget}
              placeholder="name.skr or Solana address"
              placeholderTextColor={SUNLIT_COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.watchTextInput}
            />
            <GlassPill
              testID="wallet-watch-scan-btn"
              tone="accent"
              active
              disabled={holdingsLoading}
              onPress={handleScanWatchTarget}
              style={styles.scanPill}
            >
              <Text style={styles.accentBtnText}>Scan</Text>
            </GlassPill>
          </View>

          {activeWatchTarget && wallet.connected && addressStr ? (
            <GlassPill
              testID="wallet-watch-reset-btn"
              tone="neutral"
              onPress={handleResetToConnectedWallet}
              style={styles.resetWatchPill}
            >
              <Text style={styles.resetWatchText}>Back to Connected Wallet</Text>
            </GlassPill>
          ) : null}
        </GlassCard>

        {showRadarCard ? (
          <GlassCard testID="wallet-sheet-holdings" style={styles.card}>
            <View style={styles.holdingsHeader}>
              <Text style={styles.sectionTitle}>Portfolio Exit Radar</Text>
              {radarTargetBadge ? (
                <Text style={[styles.solBalanceText, TABULAR_NUMS_STYLE]}>
                  {radarTargetBadge}
                </Text>
              ) : null}
            </View>

            {holdingsLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                <Text style={styles.loadingText}>Scanning exit risk...</Text>
              </View>
            ) : triageError ? (
              <Text testID="wallet-triage-error" style={styles.errorText}>
                {triageError}
              </Text>
            ) : triage ? (
              <>
                <View testID="wallet-triage-summary" style={styles.triageSummaryRow}>
                  <View style={styles.triageStatBox}>
                    <Text style={styles.triageStatLabel}>Total Value</Text>
                    <Text
                      testID="wallet-triage-total-value"
                      style={[styles.triageStatValue, TABULAR_NUMS_STYLE]}
                    >
                      {formatCompactUsd(triage.totalValueUsd)}
                    </Text>
                  </View>

                  <View style={styles.triageStatBox}>
                    <Text style={styles.triageStatLabel}>USD at Risk</Text>
                    <Text
                      testID="wallet-triage-at-risk"
                      style={[
                        styles.triageStatValue,
                        TABULAR_NUMS_STYLE,
                        triage.atRiskValueUsd > 0 ? { color: SUNLIT_COLORS.dangerFg } : null,
                      ]}
                    >
                      {formatCompactUsd(triage.atRiskValueUsd)}
                    </Text>
                  </View>

                  <View style={styles.triageStatBox}>
                    <Text style={styles.triageStatLabel}>Urgent Bags</Text>
                    <Text
                      testID="wallet-triage-urgent-count"
                      style={[
                        styles.triageStatValue,
                        TABULAR_NUMS_STYLE,
                        triage.urgentCount > 0 ? { color: SUNLIT_COLORS.warnFg } : null,
                      ]}
                    >
                      {triage.urgentCount}
                    </Text>
                  </View>
                </View>

                <Text testID="wallet-triage-headline" style={styles.triageHeadline}>
                  {triage.headline}
                </Text>

                {triageHoldings.length > 0 ? (
                  triageHoldings.slice(0, 8).map((item) => {
                    const actionColors = getActionBadgeColors(item.urgency, item.actionLabel)
                    const riskColors = getRiskPillColors(item.dropProb24hPct)
                    const riskLabel =
                      item.dropProb24hPct !== null && Number.isFinite(item.dropProb24hPct)
                        ? `${Math.round(item.dropProb24hPct)}% 24h`
                        : '-- 24h'

                    return (
                      <SpringPressable
                        key={item.mint}
                        testID={`wallet-holding-row-${item.mint}`}
                        accessibilityRole="button"
                        onPress={() => handleSelectHolding(item.mint)}
                        style={styles.holdingRow}
                      >
                        <View style={styles.triageHoldingLeft}>
                          <View style={styles.triageSymbolRow}>
                            <Text style={styles.holdingSymbol}>
                              {formatTicker(item.symbol || shortenAddress(item.mint))}
                            </Text>
                            <View
                              testID={`wallet-holding-action-${item.mint}`}
                              style={[
                                styles.actionBadge,
                                {
                                  backgroundColor: actionColors.bg,
                                  borderColor: actionColors.border,
                                },
                              ]}
                            >
                              <Text style={[styles.actionBadgeText, { color: actionColors.fg }]}>
                                {item.actionLabel}
                              </Text>
                            </View>
                          </View>

                          <Text style={[styles.holdingQty, TABULAR_NUMS_STYLE]}>
                            {item.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })} ·{' '}
                            {formatUsd(item.valueUsd)}
                          </Text>

                          <Text style={styles.holdingReason} numberOfLines={1}>
                            {item.reason}
                          </Text>
                        </View>

                        <View style={styles.holdingRight}>
                          <View
                            testID={`wallet-holding-risk-${item.mint}`}
                            style={[
                              styles.riskPill,
                              {
                                backgroundColor: riskColors.bg,
                                borderColor: riskColors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.riskPillText,
                                TABULAR_NUMS_STYLE,
                                { color: riskColors.fg },
                              ]}
                            >
                              {riskLabel}
                            </Text>
                          </View>
                          <Ionicons
                            name="chevron-forward"
                            size={14}
                            color={SUNLIT_COLORS.textMuted}
                          />
                        </View>
                      </SpringPressable>
                    )
                  })
                ) : (
                  <Text style={styles.emptyHoldingsText}>
                    No non-stable token positions above $5 found.
                  </Text>
                )}
              </>
            ) : fallbackHoldings.length > 0 ? (
              <>
                <Text testID="wallet-holdings-fallback-note" style={styles.fallbackNote}>
                  Live exit radar unavailable — showing wallet balances.
                </Text>
                {fallbackHoldings.slice(0, 8).map((item) => (
                  <SpringPressable
                    key={item.mint}
                    testID={`wallet-holding-row-${item.mint}`}
                    accessibilityRole="button"
                    onPress={() => handleSelectHolding(item.mint)}
                    style={styles.holdingRow}
                  >
                    <View style={styles.holdingLeft}>
                      <Text style={styles.holdingSymbol}>
                        {item.symbol ?? shortenAddress(item.mint)}
                      </Text>
                      <Text style={[styles.holdingQty, TABULAR_NUMS_STYLE]}>
                        {item.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                      </Text>
                    </View>
                    <View style={styles.holdingRight}>
                      <Text style={[styles.holdingUsd, TABULAR_NUMS_STYLE]}>
                        {formatUsd(item.valueUsd)}
                      </Text>
                      <Ionicons
                        name="chevron-forward"
                        size={14}
                        color={SUNLIT_COLORS.textMuted}
                      />
                    </View>
                  </SpringPressable>
                ))}
              </>
            ) : (
              <Text style={styles.emptyHoldingsText}>
                {shield?.balances.available === false
                  ? 'Token balances unavailable on current API plan.'
                  : 'No token balances found.'}
              </Text>
            )}
          </GlassCard>
        ) : null}

        <CoinGeckoAttribution compact />
      </ScrollView>
    </InteractiveLiquidSheet>
  )
}

const styles = StyleSheet.create({
  sheetBody: {
    gap: 12,
  },
  scrollBody: {
    gap: 12,
    paddingBottom: 12,
  },
  card: {
    gap: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  cardSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  connectButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  flexPill: {
    flex: 1,
    minHeight: 46,
  },
  fullPill: {
    width: '100%',
    minHeight: 44,
  },
  connectedHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  identityCol: {
    flex: 1,
    gap: 6,
  },
  identityTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sgtBadge: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sgtBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  addressMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  addressPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  monoText: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textPrimary,
  },
  metaText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  disconnectPill: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  sgtSection: {
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
    paddingTop: 10,
    gap: 8,
  },
  sgtInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sgtLabel: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  sgtValue: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  watchInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  watchTextInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    fontSize: 13,
    color: SUNLIT_COLORS.textPrimary,
  },
  scanPill: {
    minHeight: 42,
    paddingHorizontal: 16,
  },
  resetWatchPill: {
    alignSelf: 'flex-start',
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  resetWatchText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  holdingsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  solBalanceText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  triageSummaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  triageStatBox: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  triageStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  triageStatValue: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  triageHeadline: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  fallbackNote: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  loadingText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  holdingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  holdingLeft: {
    gap: 2,
  },
  triageHoldingLeft: {
    flex: 1,
    gap: 3,
  },
  triageSymbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  holdingSymbol: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  actionBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  holdingQty: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  holdingReason: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  holdingRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  riskPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  riskPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  holdingUsd: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  emptyHoldingsText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  noticeBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    padding: 10,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  errorBanner: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
    borderColor: 'rgba(220, 38, 38, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    padding: 10,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  accentBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  safeBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
  },
  dangerBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
})
