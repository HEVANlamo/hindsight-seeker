import { AppConfig } from '@/constants/app-config'
import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import { type Address, createSolanaRpc } from '@solana/kit'
import {
  formatTicker,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type SeekerVerifyResponse,
  type SolanaCluster,
  type WalletShieldResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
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
  buildRiskAttestationMemoText,
  type DevnetRiskMemoResult,
  isDevnetFaucetFallbackError,
  requestDevnetAirdropSol,
  sendDevnetRiskAttestationMemo,
  SOLANA_FAUCET_URL,
} from '@/src/services/solanaTx'
import {
  fetchWalletTriage,
  formatTriageErrorMessage,
  isTriageAbortError,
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

const MIN_DEVNET_LAMPORTS = 1_000_000n
const FALLBACK_AIRDROP_LAMPORTS = 500_000_000n

export interface WalletSeekerSheetProps {
  visible: boolean
  onClose: () => void
  verification: SeekerVerifyResponse | null
  onVerificationChange: (verification: SeekerVerifyResponse | null) => void
  onSelectMint?: (mint: string) => void
}

function formatHeroHoldingVerdict(item: TriageHolding): string {
  switch (item.action) {
    case 'STOP_LOSS_RISK':
      return 'Sell now'
    case 'TAKE_PROFIT':
      return 'Take profit'
    case 'SCALE_OUT':
      return 'Sell some'
    case 'HOLD':
      return 'Hold'
    case 'WAIT_NO_EDGE':
      return 'Wait'
    default:
      break
  }

  const normalized = item.actionLabel.trim().toLowerCase()
  if (normalized.includes('exit risk') || normalized === 'sell now') return 'Sell now'
  if (normalized.includes('take profit')) return 'Take profit'
  if (normalized.includes('trim') || normalized === 'sell some') return 'Sell some'
  if (normalized === 'hold') return 'Hold'
  if (normalized === 'wait') return 'Wait'

  switch (item.urgency) {
    case 'EXIT_NOW':
      return 'Sell now'
    case 'TRIM_PROFIT':
      return 'Sell some'
    case 'WATCH_RISK':
      return 'Sell some'
    case 'HOLD':
    default:
      return 'Hold'
  }
}

function getActionBadgeColors(
  urgency: TriageUrgency,
  actionLabel: string,
): { bg: string; border: string; fg: string } {
  const normalized = actionLabel.toLowerCase()
  if (urgency === 'EXIT_NOW' || normalized.includes('exit risk') || normalized.includes('sell now')) {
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
  if (
    urgency === 'TRIM_PROFIT' ||
    normalized.includes('trim') ||
    normalized.includes('sell some')
  ) {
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

function getRiskTextColor(dropProb24hPct: number | null): string {
  if (dropProb24hPct === null || !Number.isFinite(dropProb24hPct)) {
    return SUNLIT_COLORS.textMuted
  }
  if (dropProb24hPct >= 60) {
    return SUNLIT_COLORS.dangerFg
  }
  if (dropProb24hPct >= 45) {
    return SUNLIT_COLORS.warnFg
  }
  return SUNLIT_COLORS.safeFg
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
  const [devToolsOpen, setDevToolsOpen] = useState(false)

  const [devnetBalanceLamports, setDevnetBalanceLamports] = useState<bigint | null>(null)
  const [balanceChecking, setBalanceChecking] = useState(false)
  const [needsDevnetSol, setNeedsDevnetSol] = useState(false)
  const [airdropBusy, setAirdropBusy] = useState(false)
  const [airdropNotice, setAirdropNotice] = useState<{
    tone: 'success' | 'warn'
    text: string
  } | null>(null)
  const [faucetCopiedAddress, setFaucetCopiedAddress] = useState<string | null>(null)
  const [memoBusy, setMemoBusy] = useState(false)
  const [memoResult, setMemoResult] = useState<DevnetRiskMemoResult | null>(null)

  const [watchInput, setWatchInput] = useState('')
  const [activeWatchTarget, setActiveWatchTarget] = useState<string | null>(null)
  const [holdingsLoading, setHoldingsLoading] = useState(false)
  const [triage, setTriage] = useState<WalletTriageResult | null>(null)
  const [triageError, setTriageError] = useState<string | null>(null)
  const [shield, setShield] = useState<WalletShieldResponse | null>(null)
  const reqIdRef = useRef(0)
  const activeAbortRef = useRef<AbortController | null>(null)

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
    setDevnetBalanceLamports(null)
    setNeedsDevnetSol(false)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    setMemoResult(null)
  }

  const prevConnectedAddressRef = useRef<string | null>(addressStr)
  useEffect(() => {
    const prev = prevConnectedAddressRef.current
    prevConnectedAddressRef.current = addressStr
    if (prev && !addressStr) {
      onVerificationChange(null)
    }
  }, [addressStr, onVerificationChange])

  const loadPortfolioRadar = useCallback(async (targetAddressOrSkr: string) => {
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller
    const reqId = ++reqIdRef.current
    setHoldingsLoading(true)
    setTriageError(null)

    try {
      const triageResult = await fetchWalletTriage(targetAddressOrSkr, {
        signal: controller.signal,
      })
      if (controller.signal.aborted || reqId !== reqIdRef.current) return
      setTriage(triageResult)
      setShield(null)
      setTriageError(null)
    } catch (triageErr) {
      if (
        controller.signal.aborted ||
        reqId !== reqIdRef.current ||
        isTriageAbortError(triageErr)
      ) {
        return
      }
      if (isValidSolanaAddress(targetAddressOrSkr)) {
        try {
          const fallbackShield = await apiClient.getWalletShield(targetAddressOrSkr)
          if (controller.signal.aborted || reqId !== reqIdRef.current) return
          setTriage(null)
          setShield(fallbackShield)
          setTriageError(null)
          return
        } catch {
          // Fall through to error state below
        }
      }
      if (controller.signal.aborted || reqId !== reqIdRef.current) return
      setTriage(null)
      setShield(null)
      setTriageError(
        formatTriageErrorMessage(triageErr, targetAddressOrSkr).replace(/\s+or\s+\.skr\s+domain/i, ''),
      )
    } finally {
      if (reqId === reqIdRef.current) {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null
        }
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
      activeAbortRef.current?.abort()
      activeAbortRef.current = null
      reqIdRef.current += 1
    }
  }, [activeRadarTarget, loadPortfolioRadar, visible])

  const effectiveVerification =
    addressStr && verification?.address === addressStr ? verification : null

  const rawLabel = wallet.account?.label?.trim() ?? ''
  const skrDomain = rawLabel.toLowerCase().endsWith('.skr') ? rawLabel : null
  const displayName = skrDomain || rawLabel || (addressStr ? shortenAddress(addressStr) : 'Wallet')

  const clusterLabel = wallet.cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'
  const connectionStatusLabel = wallet.cluster === 'devnet' ? 'Connected · Test network' : 'Connected'

  const refreshDevnetBalance = useCallback(async (addr: Address): Promise<bigint | null> => {
    setBalanceChecking(true)
    try {
      const rpc = createSolanaRpc(AppConfig.getRpcUrl('devnet'))
      const result = await rpc.getBalance(addr).send()
      const rawVal = (result as { value?: unknown } | null | undefined)?.value
      if (typeof rawVal === 'bigint') {
        setDevnetBalanceLamports(rawVal)
        return rawVal
      }
      if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        const lamports = BigInt(Math.trunc(rawVal))
        setDevnetBalanceLamports(lamports)
        return lamports
      }
      setDevnetBalanceLamports(null)
      return null
    } catch {
      setDevnetBalanceLamports(null)
      return null
    } finally {
      setBalanceChecking(false)
    }
  }, [])

  useEffect(() => {
    const addr = wallet.account?.address
    if (!visible || !devToolsOpen || !wallet.connected || !addr) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      await refreshDevnetBalance(addr)
    })
    return () => {
      cancelled = true
    }
  }, [devToolsOpen, refreshDevnetBalance, visible, wallet.account?.address, wallet.connected])

  const handleConnect = async () => {
    setConnectBusy(true)
    setNotice(null)
    setErrorMessage(null)
    try {
      await wallet.connect()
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

  const handleRequestDevnetAirdrop = async () => {
    if (!wallet.account?.address) return
    const walletAddr = String(wallet.account.address)
    setAirdropBusy(true)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    setErrorMessage(null)
    try {
      const res = await requestDevnetAirdropSol(walletAddr)
      const updatedBalance = await refreshDevnetBalance(wallet.account.address)
      if (updatedBalance === null || updatedBalance < MIN_DEVNET_LAMPORTS) {
        setDevnetBalanceLamports(FALLBACK_AIRDROP_LAMPORTS)
      }
      setNeedsDevnetSol(false)
      setAirdropNotice({
        tone: 'success',
        text: `Added Devnet SOL (${res.signature.slice(0, 8)}...) — ready to sign.`,
      })
    } catch (err) {
      if (isDevnetFaucetFallbackError(err)) {
        Clipboard.setString(walletAddr)
        setFaucetCopiedAddress(walletAddr)
        setAirdropNotice({
          tone: 'warn',
          text: 'Devnet faucet is busy — your wallet address has been copied. Paste it into the Solana Faucet below.',
        })
      } else {
        setAirdropNotice({
          tone: 'warn',
          text:
            err instanceof Error && err.message
              ? err.message
              : 'Devnet faucet is busy — your wallet address has been copied. Paste it into the Solana Faucet below.',
        })
      }
    } finally {
      setAirdropBusy(false)
    }
  }

  const handleOpenWebFaucet = async () => {
    const addressToCopy =
      faucetCopiedAddress ?? (wallet.account?.address ? String(wallet.account.address) : null)
    if (addressToCopy) {
      Clipboard.setString(addressToCopy)
    }
    await WebBrowser.openBrowserAsync(SOLANA_FAUCET_URL)
  }

  const handleSendDevnetMemo = async () => {
    setMemoBusy(true)
    setErrorMessage(null)
    setNotice(null)
    setMemoResult(null)
    try {
      if (wallet.cluster !== 'devnet') {
        wallet.setCluster('devnet')
      }
      const result = await sendDevnetRiskAttestationMemo({
        mint: SAMPLE_MINTS.JUP,
        score: 86,
        sendInstructions: wallet.sendInstructions,
      })
      setMemoResult(result)
      setNeedsDevnetSol(false)
      void triggerSuccessHaptic()
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setNotice('Signing cancelled.')
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to send Devnet test memo.'
        if (/insufficient|lamports|AccountNotFound|0x1\b|-32002|7050003|7050005/i.test(msg)) {
          setNeedsDevnetSol(true)
          setErrorMessage('Your wallet has 0 Devnet SOL for transaction fees.')
        } else {
          setErrorMessage(msg)
        }
      }
    } finally {
      setMemoBusy(false)
    }
  }

  const handleDisconnect = async () => {
    activeAbortRef.current?.abort()
    activeAbortRef.current = null
    reqIdRef.current += 1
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
      setTriageError('Enter a valid Solana wallet address.')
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
    activeAbortRef.current?.abort()
    activeAbortRef.current = null
    reqIdRef.current += 1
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

  const showDevnetAirdropCta =
    wallet.connected &&
    ((devnetBalanceLamports !== null && devnetBalanceLamports < MIN_DEVNET_LAMPORTS) ||
      needsDevnetSol)
  const devnetPreviewMemo = buildRiskAttestationMemoText(SAMPLE_MINTS.JUP, 86)

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Wallet"
      subtitle="Wallet & Holdings"
      testID="wallet-seeker-sheet"
      maxHeightRatio={0.88}
      contentStyle={styles.sheetBody}
    >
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
              Connect your Solana wallet to check holdings and sell.
            </Text>

            <GlassPill
              testID="wallet-sheet-connect"
              tone="accent"
              active
              disabled={connectBusy || wallet.isConnecting}
              onPress={() => void handleConnect()}
              style={styles.fullPill}
            >
              <Text style={styles.accentBtnText}>
                {connectBusy || wallet.isConnecting ? 'Connecting...' : 'Connect Wallet'}
              </Text>
            </GlassPill>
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
                      <Text style={styles.sgtBadgeText}>Verified</Text>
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
                  <Text style={styles.metaText}>{connectionStatusLabel}</Text>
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
          </GlassCard>
        )}

        <GlassCard testID="wallet-watch-only-card" style={styles.card}>
          <Text style={styles.sectionTitle}>Check Any Wallet</Text>

          <View style={styles.watchInputRow}>
            <TextInput
              testID="wallet-watch-input"
              value={watchInput}
              onChangeText={(next) => {
                setWatchInput(next)
                if (triageError) setTriageError(null)
              }}
              onSubmitEditing={handleScanWatchTarget}
              placeholder="Paste a Solana wallet address"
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
              disabled={holdingsLoading && watchInput.trim() === activeWatchTarget}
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
              <Text style={styles.sectionTitle}>Holdings</Text>
              {radarTargetBadge ? (
                <Text style={[styles.solBalanceText, TABULAR_NUMS_STYLE]}>
                  {radarTargetBadge}
                </Text>
              ) : null}
            </View>

            {holdingsLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                <Text style={styles.loadingText}>Checking holdings...</Text>
              </View>
            ) : triageError ? (
              <Text testID="wallet-triage-error" style={styles.errorText}>
                {triageError}
              </Text>
            ) : triage ? (
              <>
                <View testID="wallet-triage-summary" style={styles.triageSummaryRow}>
                  <View style={styles.triageStatBox}>
                    <Text style={styles.triageStatLabel}>Total</Text>
                    <Text
                      testID="wallet-triage-total-value"
                      style={[styles.triageStatValue, TABULAR_NUMS_STYLE]}
                    >
                      {formatCompactUsd(triage.totalValueUsd)}
                    </Text>
                  </View>

                  <View style={styles.triageStatBox}>
                    <Text style={styles.triageStatLabel}>At Risk</Text>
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
                    <Text style={styles.triageStatLabel}>Urgent</Text>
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

                <Text
                  testID="wallet-triage-headline"
                  style={styles.triageHeadline}
                  numberOfLines={1}
                >
                  {triage.headline}
                </Text>

                {triageHoldings.length > 0 ? (
                  triageHoldings.slice(0, 8).map((item) => {
                    const heroActionLabel = formatHeroHoldingVerdict(item)
                    const actionColors = getActionBadgeColors(item.urgency, heroActionLabel)
                    const riskColor = getRiskTextColor(item.dropProb24hPct)
                    const riskLabel =
                      item.dropProb24hPct !== null && Number.isFinite(item.dropProb24hPct)
                        ? `${Math.round(item.dropProb24hPct)}% 24h`
                        : '-- 24h'
                    const isUnroutable =
                      item.exitSlippagePct === null &&
                      (item.estimatedNetExitUsd === null ||
                        item.estimatedNetExitUsd === 0 ||
                        (item.valueUsd !== null && item.estimatedNetExitUsd === item.valueUsd))
                    const valueLine = isUnroutable
                      ? item.valueUsd !== null
                        ? `${formatUsd(item.valueUsd)} · No live exit route`
                        : 'No live exit route'
                      : item.valueUsd !== null &&
                          item.estimatedNetExitUsd !== null &&
                          Math.abs(item.valueUsd - item.estimatedNetExitUsd) >= 1
                        ? `${formatUsd(item.valueUsd)} -> ${formatUsd(item.estimatedNetExitUsd)} net`
                        : formatUsd(item.valueUsd ?? item.estimatedNetExitUsd)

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
                                {heroActionLabel}
                              </Text>
                            </View>
                          </View>

                          <Text style={[styles.holdingQty, TABULAR_NUMS_STYLE]} numberOfLines={1}>
                            {valueLine}
                          </Text>
                        </View>

                        <View style={styles.holdingRight}>
                          <View testID={`wallet-holding-risk-${item.mint}`}>
                            <Text
                              style={[
                                styles.riskReadoutText,
                                TABULAR_NUMS_STYLE,
                                { color: riskColor },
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
                    No coins above $5 found.
                  </Text>
                )}
              </>
            ) : fallbackHoldings.length > 0 ? (
              <>
                <Text testID="wallet-holdings-fallback-note" style={styles.fallbackNote}>
                  Live check unavailable — showing wallet balances.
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

        <GlassCard style={styles.card}>
          <SpringPressable
            testID="wallet-dev-tools-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: devToolsOpen }}
            onPress={() => setDevToolsOpen((prev) => !prev)}
            style={styles.devToolsToggle}
          >
            <Text style={styles.sectionTitle}>Developer &amp; Judge Tools</Text>
            <Ionicons
              name={devToolsOpen ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={SUNLIT_COLORS.textSecondary}
            />
          </SpringPressable>

          {devToolsOpen ? (
            <View testID="wallet-dev-tools-panel" style={styles.devToolsPanel}>
              <LiquidSegmentedControl
                testID="wallet-cluster-segmented"
                accessibilityLabel={`Switch network, active ${clusterLabel}`}
                options={CLUSTER_OPTIONS}
                value={wallet.cluster}
                onChange={(nextCluster) => wallet.setCluster(nextCluster)}
                outerRadius={20}
                height={40}
              />

              <View style={styles.devSection}>
                <View style={styles.holdingsHeader}>
                  <Text style={styles.devSubTitle}>Devnet Test</Text>
                  {wallet.connected ? (
                    <Text testID="devnet-balance-label" style={styles.balanceLabel}>
                      {balanceChecking
                        ? 'Checking Devnet SOL...'
                        : devnetBalanceLamports !== null
                          ? `Devnet Balance: ${(Number(devnetBalanceLamports) / 1_000_000_000).toFixed(4)} SOL`
                          : ''}
                    </Text>
                  ) : null}
                </View>

                <Text style={styles.cardSubtitle}>
                  0 Mainnet SOL. Signs a test memo on Devnet.
                </Text>

                {showDevnetAirdropCta ? (
                  <GlassPill
                    testID="request-devnet-airdrop-button"
                    tone="warn"
                    active
                    disabled={airdropBusy || memoBusy}
                    onPress={() => void handleRequestDevnetAirdrop()}
                    style={styles.fullPill}
                  >
                    <Text style={styles.warnBtnText}>
                      {airdropBusy ? 'Requesting Devnet SOL...' : 'Get Free Devnet SOL'}
                    </Text>
                  </GlassPill>
                ) : null}

                {airdropNotice ? (
                  <View
                    testID="airdrop-notice-banner"
                    style={
                      airdropNotice.tone === 'success'
                        ? styles.airdropSuccessBanner
                        : styles.noticeBanner
                    }
                  >
                    <Text
                      selectable
                      style={
                        airdropNotice.tone === 'success'
                          ? styles.airdropSuccessText
                          : styles.noticeText
                      }
                    >
                      {airdropNotice.text}
                    </Text>
                  </View>
                ) : null}

                {faucetCopiedAddress ? (
                  <GlassPill
                    testID="wallet-open-faucet-btn"
                    tone="accent"
                    active
                    onPress={() => void handleOpenWebFaucet()}
                    style={styles.fullPill}
                  >
                    <Text style={styles.accentBtnText}>Open Solana Faucet (Address Copied)</Text>
                  </GlassPill>
                ) : null}

                <View style={styles.codeBox}>
                  <Text selectable style={styles.codeText}>
                    {devnetPreviewMemo}
                  </Text>
                </View>

                <GlassPill
                  testID="sign-devnet-memo-button"
                  tone="accent"
                  active
                  disabled={!wallet.connected || memoBusy}
                  onPress={() => void handleSendDevnetMemo()}
                  style={styles.fullPill}
                >
                  <Text style={styles.accentBtnText}>
                    {memoBusy ? 'Signing...' : 'Sign Devnet Memo'}
                  </Text>
                </GlassPill>

                {memoResult ? (
                  <View testID="devnet-memo-success" style={styles.successBox}>
                    <Text style={styles.successTitle}>Confirmed on Devnet</Text>
                    <Text selectable style={styles.monoText} numberOfLines={1}>
                      Sig: {memoResult.signature}
                    </Text>
                    <SpringPressable
                      accessibilityRole="link"
                      testID="devnet-solscan-link"
                      onPress={() =>
                        void Linking.openURL(memoResult.explorerUrl).catch(() => undefined)
                      }
                      style={styles.linkBtn}
                    >
                      <Text style={styles.linkText}>View on Solscan</Text>
                    </SpringPressable>
                  </View>
                ) : null}
              </View>

              <View style={styles.sgtSection}>
                <Text style={styles.devSubTitle}>Seeker Verification</Text>
                {wallet.connected ? (
                  <>
                    <View style={styles.sgtInfoRow}>
                      <Text style={styles.sgtLabel}>Seeker Status</Text>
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
                            ? 'Re-verify Seeker'
                            : 'Verify Seeker'}
                      </Text>
                    </GlassPill>
                  </>
                ) : (
                  <Text style={styles.cardSubtitle}>
                    Connect a wallet above to verify Seeker or test Devnet.
                  </Text>
                )}
              </View>
            </View>
          ) : null}
        </GlassCard>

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
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  holdingRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  riskReadoutText: {
    fontSize: 12,
    fontWeight: '700',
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
  devToolsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 36,
  },
  devToolsPanel: {
    gap: 12,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  devSection: {
    gap: 8,
  },
  devSubTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  balanceLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.accent,
  },
  warnBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.warnFg,
  },
  airdropSuccessBanner: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    padding: 10,
  },
  airdropSuccessText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  codeBox: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    padding: 10,
  },
  codeText: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.safeFg,
  },
  successBox: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    padding: 12,
    gap: 6,
  },
  successTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  linkBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  linkText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
    textDecorationLine: 'underline',
  },
})
