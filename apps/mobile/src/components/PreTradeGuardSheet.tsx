import { AppConfig } from '@/constants/app-config'
import Clipboard from '@react-native-clipboard/clipboard'
import { type Address, createSolanaRpc } from '@solana/kit'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, isApiError } from '@/src/services/apiClient'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import {
  buildRiskAttestationMemoText,
  type DevnetRiskMemoResult,
  executeMainnetSafeSwap,
  isDevnetFaucetFallbackError,
  type MainnetSafeSwapResult,
  precheckTradeGuard,
  requestDevnetAirdropSol,
  sendDevnetRiskAttestationMemo,
  SOLANA_FAUCET_URL,
} from '@/src/services/solanaTx'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatUsd,
  getRiskPalette,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type PreTradeMode = 'devnet_memo' | 'mainnet_swap'

const PRETRADE_MODE_OPTIONS: readonly LiquidSegmentOption<PreTradeMode>[] = [
  { value: 'devnet_memo', label: 'Devnet Memo (0 SOL)', testID: 'tab-devnet-memo' },
  { value: 'mainnet_swap', label: 'Mainnet Safe Swap', testID: 'tab-mainnet-swap' },
]

const MIN_DEVNET_LAMPORTS = 1_000_000n
const FALLBACK_AIRDROP_LAMPORTS = 500_000_000n

export interface PreTradeGuardSheetProps {
  visible: boolean
  mint: string
  symbol: string
  riskScore: number
  onClose: () => void
}

function parseSolToLamports(raw: string): string | null {
  const num = Number(raw.trim())
  if (!Number.isFinite(num) || num <= 0) {
    return null
  }
  const lamports = Math.round(num * 1_000_000_000)
  if (lamports <= 0) {
    return null
  }
  return String(lamports)
}

function stripSolanaDecoderHint(message: string): string {
  return message
    .replace(/[:;\s]*Decode this error by running\s+`?(?:npx\s+)?@solana\/errors[^]*$/i, '')
    .trim()
}

function safeStringifyContext(ctx: unknown): string {
  try {
    return JSON.stringify(ctx, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value,
    )
  } catch {
    return ''
  }
}

function collectErrorChainDiagnostics(error: unknown, maxDepth = 5): string {
  const parts: string[] = []
  const seen = new Set<unknown>()
  let current: unknown = error
  let depth = 0

  while (current !== null && current !== undefined && depth < maxDepth) {
    if (typeof current === 'object') {
      if (seen.has(current)) {
        break
      }
      seen.add(current)

      const errObj = current as {
        message?: unknown
        code?: unknown
        context?: { __code?: unknown } & Record<string, unknown>
        cause?: unknown
      }

      if (typeof errObj.message === 'string' && errObj.message.length > 0) {
        parts.push(errObj.message)
      }
      if (errObj.code !== undefined && errObj.code !== null) {
        parts.push(String(errObj.code))
      }
      if (errObj.context !== undefined && errObj.context !== null) {
        if (errObj.context.__code !== undefined && errObj.context.__code !== null) {
          parts.push(String(errObj.context.__code))
        }
        const serialized = safeStringifyContext(errObj.context)
        if (serialized) {
          parts.push(serialized)
        }
      }

      current = errObj.cause
    } else {
      parts.push(String(current))
      break
    }
    depth += 1
  }

  return parts.join(' | ')
}

function isInsufficientFundsError(raw: string): boolean {
  return /#?-32002|#?7050003|#?7050005|AccountNotFound|Attempt to debit an account|insufficient|0x1\b|lamports/i.test(
    raw,
  )
}

function formatSignError(
  error: unknown,
  targetMode: PreTradeMode,
): { message: string; isInsufficientFunds: boolean } {
  if (isApiError(error)) {
    return {
      message: stripSolanaDecoderHint(error.message),
      isInsufficientFunds: false,
    }
  }
  const diagnostics = collectErrorChainDiagnostics(error)
  const rawMessage = error instanceof Error ? error.message : String(error)
  if (isInsufficientFundsError(diagnostics || rawMessage)) {
    return {
      isInsufficientFunds: true,
      message:
        targetMode === 'devnet_memo'
          ? 'Your wallet has 0 Devnet SOL for transaction fees. Tap "Get Free Devnet SOL" above or use the Solana Faucet.'
          : 'Insufficient SOL balance to cover this swap and network fees.',
    }
  }
  const cleaned = stripSolanaDecoderHint(rawMessage)
  return {
    isInsufficientFunds: false,
    message: cleaned || 'Transaction failed. Please try again.',
  }
}

export function PreTradeGuardSheet({
  visible,
  mint,
  symbol,
  riskScore,
  onClose,
}: PreTradeGuardSheetProps) {
  const wallet = useTapCheckWallet()
  const [mode, setMode] = useState<PreTradeMode>('devnet_memo')
  const [solAmountInput, setSolAmountInput] = useState('0.05')
  const [busy, setBusy] = useState(false)
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [devnetBalanceLamports, setDevnetBalanceLamports] = useState<bigint | null>(null)
  const [balanceChecking, setBalanceChecking] = useState(false)
  const [needsDevnetSol, setNeedsDevnetSol] = useState(false)
  const [airdropBusy, setAirdropBusy] = useState(false)
  const [airdropNotice, setAirdropNotice] = useState<{
    tone: 'success' | 'warn'
    text: string
  } | null>(null)
  const [faucetCopiedAddress, setFaucetCopiedAddress] = useState<string | null>(null)

  const [memoResult, setMemoResult] = useState<DevnetRiskMemoResult | null>(null)
  const [guardResult, setGuardResult] = useState<TradeGuardResponse | null>(null)
  const [overrideWarn, setOverrideWarn] = useState(false)
  const [swapResult, setSwapResult] = useState<MainnetSafeSwapResult | null>(null)

  const devnetAddress = wallet.account?.address
  const devnetAddressKey = devnetAddress ? String(devnetAddress) : null
  const [prevAddressKey, setPrevAddressKey] = useState<string | null>(devnetAddressKey)
  if (devnetAddressKey !== prevAddressKey) {
    setPrevAddressKey(devnetAddressKey)
    setDevnetBalanceLamports(null)
    setNeedsDevnetSol(false)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
  }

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
    if (!visible || !wallet.connected || !devnetAddress || mode !== 'devnet_memo') {
      return
    }
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      setBalanceChecking(true)
      try {
        const rpc = createSolanaRpc(AppConfig.getRpcUrl('devnet'))
        const result = await rpc.getBalance(devnetAddress).send()
        if (cancelled) return
        const rawVal = (result as { value?: unknown } | null | undefined)?.value
        if (typeof rawVal === 'bigint') {
          setDevnetBalanceLamports(rawVal)
        } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
          setDevnetBalanceLamports(BigInt(Math.trunc(rawVal)))
        } else {
          setDevnetBalanceLamports(null)
        }
      } catch {
        if (!cancelled) {
          setDevnetBalanceLamports(null)
        }
      } finally {
        if (!cancelled) {
          setBalanceChecking(false)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [devnetAddress, mode, visible, wallet.connected])

  const isTargetSol = mint === SAMPLE_MINTS.SOL
  const inputMint = isTargetSol ? SAMPLE_MINTS.USDC : SAMPLE_MINTS.SOL
  const inputLabel = isTargetSol ? 'USDC' : 'SOL'
  const clusterLabel = wallet.cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'

  const previewMemo = useMemo(
    () => buildRiskAttestationMemoText(mint, riskScore),
    [mint, riskScore],
  )

  const switchMode = (nextMode: PreTradeMode) => {
    setMode(nextMode)
    setErrorMessage(null)
    setCancelledNotice(null)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
  }

  const subTabPanGesture = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .runOnJS(true)
    .onEnd((event) => {
      if (Math.abs(event.translationX) > 48 || Math.abs(event.velocityX) > 380) {
        const swipeLeft =
          event.translationX < 0 ||
          (Math.abs(event.translationX) < 8 && event.velocityX < 0)
        if (swipeLeft && mode === 'devnet_memo') {
          switchMode('mainnet_swap')
        } else if (!swipeLeft && mode === 'mainnet_swap') {
          switchMode('devnet_memo')
        }
      }
    })

  const handleClose = () => {
    setCancelledNotice(null)
    setErrorMessage(null)
    setMemoResult(null)
    setGuardResult(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    onClose()
  }

  const amountAtomic = useMemo(() => {
    if (isTargetSol) {
      const usdc = Number(solAmountInput.trim())
      if (!Number.isFinite(usdc) || usdc <= 0) return null
      const atomic = Math.round(usdc * 1_000_000)
      return atomic > 0 ? String(atomic) : null
    }
    return parseSolToLamports(solAmountInput)
  }, [isTargetSol, solAmountInput])

  const handleConnect = async (preferred: 'seeker' | 'mwa') => {
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    try {
      await wallet.connect(preferred)
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Wallet connection cancelled. Tap to retry anytime.')
      } else {
        setErrorMessage(formatSignError(err, mode).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRequestDevnetAirdrop = async () => {
    if (!wallet.account?.address) return
    const walletAddress = String(wallet.account.address)
    setAirdropBusy(true)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    setErrorMessage(null)
    try {
      const res = await requestDevnetAirdropSol(walletAddress)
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
        Clipboard.setString(walletAddress)
        setFaucetCopiedAddress(walletAddress)
        setAirdropNotice({
          tone: 'warn',
          text: 'Devnet RPC faucet is busy — your wallet address has been copied. Paste it into the Solana Faucet below.',
        })
      } else {
        setAirdropNotice({
          tone: 'warn',
          text:
            err instanceof Error && err.message
              ? err.message
              : 'Devnet RPC faucet is busy — your wallet address has been copied. Paste it into the Solana Faucet below.',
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
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    setMemoResult(null)
    try {
      if (wallet.cluster !== 'devnet') {
        wallet.setCluster('devnet')
      }
      const result = await sendDevnetRiskAttestationMemo({
        mint,
        score: riskScore,
        sendInstructions: wallet.sendInstructions,
      })
      setMemoResult(result)
      setNeedsDevnetSol(false)
      void triggerSuccessHaptic()
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Signing cancelled in wallet. Tap "Sign Devnet Memo" to retry.')
      } else {
        const formatted = formatSignError(err, 'devnet_memo')
        if (formatted.isInsufficientFunds) {
          setNeedsDevnetSol(true)
        }
        setErrorMessage(formatted.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRunGuardCheck = async () => {
    if (!amountAtomic) {
      setErrorMessage(`Enter a valid ${inputLabel} amount greater than 0.`)
      return
    }
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    setOverrideWarn(false)
    try {
      const guard = await precheckTradeGuard(
        {
          inputMint,
          outputMint: mint,
          amountAtomic,
          slippageBps: 100,
        },
        apiClient,
      )
      setGuardResult(guard)
    } catch (err) {
      setErrorMessage(formatSignError(err, 'mainnet_swap').message)
    } finally {
      setBusy(false)
    }
  }

  const handleExecuteMainnetSwap = async () => {
    if (!wallet.account) {
      setErrorMessage('Connect a wallet first.')
      return
    }
    if (!amountAtomic) {
      setErrorMessage(`Enter a valid ${inputLabel} amount greater than 0.`)
      return
    }
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    setSwapResult(null)
    try {
      if (wallet.cluster !== 'mainnet-beta') {
        wallet.setCluster('mainnet-beta')
      }
      const res = await executeMainnetSafeSwap({
        userPublicKey: String(wallet.account.address),
        inputMint,
        outputMint: mint,
        amountAtomic,
        slippageBps: 100,
        overrideWarn,
        signAndSendTransactionBytes: wallet.signAndSendTransactionBytes,
        api: apiClient,
      })
      setGuardResult(res.guard)
      setSwapResult(res)
      void triggerSuccessHaptic()
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Swap cancelled in wallet. No funds moved — tap to retry.')
      } else if (isApiError(err) && err.guard) {
        setGuardResult(err.guard)
        setErrorMessage(stripSolanaDecoderHint(err.message))
      } else {
        setErrorMessage(formatSignError(err, 'mainnet_swap').message)
      }
    } finally {
      setBusy(false)
    }
  }

  const showDevnetAirdropCta =
    wallet.connected &&
    ((devnetBalanceLamports !== null && devnetBalanceLamports < MIN_DEVNET_LAMPORTS) ||
      needsDevnetSol)

  const guardSeverity = guardResult?.severity ?? null
  const isBlocked =
    guardResult !== null &&
    (!guardResult.available || guardResult.severity === 'BLOCK' || !guardResult.allowed)
  const needsWarnOverride = guardSeverity === 'WARN' && !overrideWarn
  const canSubmitSwap =
    Boolean(wallet.account) &&
    Boolean(guardResult) &&
    !isBlocked &&
    !needsWarnOverride &&
    !busy

  const guardPalette =
    guardSeverity === 'BLOCK'
      ? getRiskPalette('DANGER')
      : guardSeverity === 'WARN'
        ? getRiskPalette('WARN')
        : getRiskPalette('SAFE')

  const transportLabel =
    wallet.activeTransport === 'seeker'
      ? 'Seeker'
      : wallet.activeTransport === 'mwa'
        ? 'MWA'
        : 'Wallet'

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={handleClose}
      title="Pre-Trade Guard"
      subtitle={`${symbol} (${shortenAddress(mint)}) • Risk ${riskScore}/100`}
      testID="pretrade-guard-sheet"
      maxHeightRatio={0.9}
      contentStyle={styles.sheetBody}
    >
      <LiquidSegmentedControl
        testID="pretrade-mode-segmented"
        accessibilityLabel="Choose signing mode"
        options={PRETRADE_MODE_OPTIONS}
        value={mode}
        onChange={switchMode}
        outerRadius={20}
        height={40}
      />

      <GestureDetector gesture={subTabPanGesture}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollBody}
        >
          {!wallet.connected ? (
            <GlassCard style={styles.connectBox}>
              <Text style={styles.connectTitle}>Wallet Required to Sign</Text>
              <Text style={styles.connectHint}>
                Connect Seeker or an MWA wallet to sign on Solana.
              </Text>
              <View style={styles.connectButtons}>
                <GlassPill
                  testID="sheet-connect-seeker"
                  tone="accent"
                  active
                  disabled={busy}
                  onPress={() => void handleConnect('seeker')}
                  style={styles.flexPill}
                >
                  <Text style={styles.accentBtnText}>Connect Seeker</Text>
                </GlassPill>
                <GlassPill
                  testID="sheet-connect-mwa"
                  tone="neutral"
                  disabled={busy}
                  onPress={() => void handleConnect('mwa')}
                  style={styles.flexPill}
                >
                  <Text style={styles.secondaryBtnText}>Connect MWA</Text>
                </GlassPill>
              </View>
            </GlassCard>
          ) : (
            <View style={styles.walletPill}>
              <Text style={styles.walletPillText}>
                Connected: {shortenAddress(String(wallet.account?.address ?? ''))} ({transportLabel}) • Cluster: {clusterLabel}
              </Text>
            </View>
          )}

          {cancelledNotice ? (
            <View testID="wallet-cancelled-notice" style={styles.noticeBanner}>
              <Text selectable style={styles.noticeText}>
                {cancelledNotice}
              </Text>
            </View>
          ) : null}

          {errorMessage ? (
            <View testID="pretrade-error-banner" style={styles.errorBanner}>
              <Text selectable style={styles.errorText}>
                {errorMessage}
              </Text>
            </View>
          ) : null}

          {mode === 'devnet_memo' ? (
            <GlassCard style={styles.panel}>
              <View style={styles.panelHeaderRow}>
                <Text style={styles.panelTitle}>Devnet Risk Attestation Memo</Text>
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

              <Text style={styles.panelDesc} numberOfLines={2}>
                0 SOL Mainnet risk — records TapCheck audit on Solana Devnet.
              </Text>

              {showDevnetAirdropCta ? (
                <View style={styles.airdropCard}>
                  <GlassPill
                    testID="request-devnet-airdrop-button"
                    tone="warn"
                    active
                    disabled={airdropBusy || busy}
                    onPress={() => void handleRequestDevnetAirdrop()}
                    style={styles.fullPill}
                  >
                    <Text style={styles.warnBtnText}>
                      {airdropBusy ? 'Requesting Devnet SOL...' : 'Get Free Devnet SOL'}
                    </Text>
                  </GlassPill>
                  <Text style={styles.airdropHint}>
                    Requests free Devnet SOL for 0-cost memo attestation.
                  </Text>
                </View>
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
                  testID="pretrade-open-faucet-btn"
                  tone="accent"
                  active
                  frosted
                  onPress={() => void handleOpenWebFaucet()}
                  style={styles.fullPill}
                >
                  <Text style={styles.accentBtnText}>Open Solana Faucet (Address Copied)</Text>
                </GlassPill>
              ) : null}

              <View style={styles.codeBox}>
                <Text selectable style={styles.codeText}>
                  {previewMemo}
                </Text>
              </View>

              <GlassPill
                testID="sign-devnet-memo-button"
                tone="accent"
                active
                disabled={!wallet.connected || busy}
                onPress={() => void handleSendDevnetMemo()}
                style={styles.fullPill}
              >
                <Text style={styles.accentBtnText}>
                  {busy ? 'Signing & Confirming...' : 'Sign Devnet Memo'}
                </Text>
              </GlassPill>

              {memoResult ? (
                <View testID="devnet-memo-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Confirmed on Solana Devnet</Text>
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
                    <Text style={styles.linkText}>View on Solscan (Devnet)</Text>
                  </SpringPressable>
                </View>
              ) : null}
            </GlassCard>
          ) : (
            <GlassCard style={styles.panel}>
              <Text style={styles.panelTitle}>
                Guarded Mainnet Swap ({inputLabel} → {symbol})
              </Text>
              <Text style={styles.panelDesc} numberOfLines={2}>
                Verifies Jupiter quote vs CoinGecko spot • Blocks &gt;300 bps or &gt;5% impact.
              </Text>

              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Amount ({inputLabel})</Text>
                <TextInput
                  testID="swap-amount-input"
                  value={solAmountInput}
                  onChangeText={(val) => {
                    setSolAmountInput(val)
                    setGuardResult(null)
                    setOverrideWarn(false)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="0.05"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              <GlassPill
                testID="run-trade-guard-button"
                tone="neutral"
                disabled={busy}
                onPress={() => void handleRunGuardCheck()}
                style={styles.fullPill}
              >
                <Text style={styles.secondaryBtnText}>
                  {busy ? 'Checking Spread...' : 'Check Pre-Trade Price Guard'}
                </Text>
              </GlassPill>

              {guardResult ? (
                <View
                  testID="trade-guard-result"
                  style={[
                    styles.guardCard,
                    {
                      borderColor: guardPalette.border,
                      backgroundColor: SUNLIT_COLORS.surface,
                    },
                  ]}
                >
                  <View style={styles.guardHeader}>
                    <Text style={[styles.guardBadge, { color: guardPalette.fg }]}>
                      GUARD: {guardResult.severity}
                    </Text>
                    <Text style={styles.guardMetric}>
                      Deviation:{' '}
                      {guardResult.deviationBps !== null
                        ? `${guardResult.deviationBps} bps`
                        : '--'}
                    </Text>
                  </View>
                  <Text style={styles.guardDetail}>
                    CoinGecko Spot: {formatUsd(guardResult.coingeckoPriceUsd)} • Jupiter Implied:{' '}
                    {formatUsd(guardResult.jupiterImpliedPriceUsd)}
                  </Text>
                  <Text style={styles.guardDetail}>
                    Est. Impact:{' '}
                    {guardResult.priceImpactPct !== null
                      ? `${guardResult.priceImpactPct.toFixed(2)}%`
                      : '--'}
                  </Text>
                  {guardResult.reasons.map((r, i) => (
                    <Text key={`${i}-${r}`} style={styles.guardReason}>
                      • {r}
                    </Text>
                  ))}
                </View>
              ) : null}

              {guardSeverity === 'WARN' ? (
                <SpringPressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: overrideWarn }}
                  testID="override-warn-checkbox"
                  onPress={() => setOverrideWarn((v) => !v)}
                  style={styles.overrideRow}
                >
                  <View
                    style={[
                      styles.checkbox,
                      overrideWarn ? styles.checkboxChecked : undefined,
                    ]}
                  >
                    {overrideWarn ? <Text style={styles.checkmark}>✓</Text> : null}
                  </View>
                  <Text style={styles.overrideText}>
                    Override & Swap Anyway (acknowledge moderate spread warning)
                  </Text>
                </SpringPressable>
              ) : null}

              <GlassPill
                testID="execute-mainnet-swap-button"
                tone={isBlocked ? 'danger' : 'accent'}
                active={!isBlocked}
                disabled={!canSubmitSwap}
                onPress={() => void handleExecuteMainnetSwap()}
                style={styles.fullPill}
              >
                <Text style={isBlocked ? styles.dangerBtnText : styles.accentBtnText}>
                  {isBlocked
                    ? 'Blocked by Price Guard (>300 bps)'
                    : busy
                      ? 'Building & Signing...'
                      : 'Sign & Swap on Mainnet'}
                </Text>
              </GlassPill>

              {swapResult ? (
                <View testID="mainnet-swap-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Confirmed on Solana Mainnet</Text>
                  <Text selectable style={styles.monoText} numberOfLines={1}>
                    Sig: {swapResult.signature}
                  </Text>
                  <SpringPressable
                    accessibilityRole="link"
                    testID="mainnet-solscan-link"
                    onPress={() =>
                      void Linking.openURL(swapResult.explorerUrl).catch(() => undefined)
                    }
                    style={styles.linkBtn}
                  >
                    <Text style={styles.linkText}>View on Solscan (Mainnet)</Text>
                  </SpringPressable>
                </View>
              ) : null}
            </GlassCard>
          )}

          <CoinGeckoAttribution compact />
        </ScrollView>
      </GestureDetector>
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
  connectBox: {
    gap: 8,
  },
  connectTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  connectHint: {
    fontSize: 12,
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
    minHeight: 46,
  },
  walletPill: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  walletPillText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  noticeBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  airdropCard: {
    gap: 6,
  },
  airdropHint: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  airdropSuccessBanner: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  airdropSuccessText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  errorBanner: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
    borderColor: 'rgba(220, 38, 38, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  panel: {
    gap: 10,
  },
  panelHeaderRow: {
    gap: 2,
  },
  panelTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  balanceLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.accent,
  },
  panelDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  codeBox: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  codeText: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.safeFg,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
  },
  amountInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 14,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
  guardCard: {
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
    gap: 4,
  },
  guardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  guardBadge: {
    fontSize: 13,
    fontWeight: '800',
  },
  guardMetric: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  guardDetail: {
    fontSize: 12,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  guardReason: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  overrideRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: SUNLIT_COLORS.warn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: SUNLIT_COLORS.warn,
  },
  checkmark: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.elevated,
  },
  overrideText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  accentBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  warnBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.warnFg,
  },
  dangerBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.dangerFg,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  successBox: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.32)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
    gap: 6,
  },
  successTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  monoText: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textPrimary,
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
