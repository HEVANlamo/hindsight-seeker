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
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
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

/**
 * Interactive sheet for connecting Seeker / MWA, verifying Seeker Genesis Token (SGT),
 * switching between Mainnet and Devnet clusters, and inspecting held tokens.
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

  const [holdingsLoading, setHoldingsLoading] = useState(false)
  const [shield, setShield] = useState<WalletShieldResponse | null>(null)
  const reqIdRef = useRef(0)

  const addressStr = wallet.account?.address ? String(wallet.account.address) : null
  const [prevAddressStr, setPrevAddressStr] = useState<string | null>(addressStr)
  if (addressStr !== prevAddressStr) {
    setPrevAddressStr(addressStr)
    setShield(null)
    setNotice(null)
    setErrorMessage(null)
    setCopiedNotice(false)
    if (!addressStr) {
      onVerificationChange(null)
    }
  }

  const loadHoldings = useCallback(async (targetAddress: string) => {
    const reqId = ++reqIdRef.current
    setHoldingsLoading(true)
    try {
      const res = await apiClient.getWalletShield(targetAddress)
      if (reqId === reqIdRef.current) {
        setShield(res)
      }
    } catch {
      if (reqId === reqIdRef.current) {
        setShield(null)
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setHoldingsLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!visible || !wallet.connected || !addressStr) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadHoldings(addressStr)
      }
    })
    return () => {
      cancelled = true
      reqIdRef.current += 1
    }
  }, [addressStr, loadHoldings, visible, wallet.connected])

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
        setNotice('Wallet connection cancelled — tap again whenever ready.')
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
        setNotice('SIWS verification cancelled in wallet. Tap to retry.')
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to verify Seeker SGT.')
      }
    } finally {
      setVerifyBusy(false)
    }
  }

  const handleSelectHolding = (mint: string) => {
    onSelectMint?.(mint)
    onClose()
  }

  const holdings = shield?.balances.available && shield.balances.items ? shield.balances.items : []

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Wallet & Seeker"
      subtitle="Connect Seeker / MWA, verify SGT, and switch network cluster"
      testID="wallet-seeker-sheet"
      maxHeightRatio={0.88}
      contentStyle={styles.sheetBody}
    >
      <LiquidSegmentedControl
        testID="wallet-cluster-segmented"
        accessibilityLabel={`Switch network cluster, active ${clusterLabel}`}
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
            <Text style={styles.cardTitle}>Connect Solana Wallet</Text>
            <Text style={styles.cardSubtitle}>
              Use Seeker Connect or Mobile Wallet Adapter for Safe Sell & SGT verification.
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
          <>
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
                  <Text style={styles.sgtLabel}>Seeker Genesis Token (SGT)</Text>
                  <Text style={styles.sgtValue}>
                    {effectiveVerification
                      ? effectiveVerification.hasSgt
                        ? `Verified (${effectiveVerification.tier === 'SEEKER_PRO' ? 'Seeker Pro' : 'Claimed'})`
                        : 'No SGT found'
                      : 'Not checked'}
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
                      ? 'Verifying SIWS...'
                      : effectiveVerification?.verified
                        ? 'Re-verify Seeker SGT'
                        : 'Verify Seeker SGT (SIWS)'}
                  </Text>
                </GlassPill>
              </View>
            </GlassCard>

            <GlassCard testID="wallet-sheet-holdings" style={styles.card}>
              <View style={styles.holdingsHeader}>
                <Text style={styles.sectionTitle}>Wallet Holdings</Text>
                {shield?.solBalance !== null && shield?.solBalance !== undefined ? (
                  <Text style={[styles.solBalanceText, TABULAR_NUMS_STYLE]}>
                    {shield.solBalance.toFixed(3)} SOL
                  </Text>
                ) : null}
              </View>

              {holdingsLoading ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                  <Text style={styles.loadingText}>Loading wallet tokens...</Text>
                </View>
              ) : holdings.length > 0 ? (
                holdings.slice(0, 8).map((item) => (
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
                ))
              ) : (
                <Text style={styles.emptyHoldingsText}>
                  {shield?.balances.available === false
                    ? 'Token balance list requires CoinGecko Analyst+ plan.'
                    : 'No SPL token holdings found for this wallet.'}
                </Text>
              )}
            </GlassCard>
          </>
        )}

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
  holdingsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  holdingLeft: {
    gap: 2,
  },
  holdingSymbol: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  holdingQty: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  holdingRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
