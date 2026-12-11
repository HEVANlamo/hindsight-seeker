import { AppConfig } from '@/constants/app-config'
import Clipboard from '@react-native-clipboard/clipboard'
import { type Address, createSolanaRpc } from '@solana/kit'
import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import {
  type ActiveTriggerOrder,
  cancelAndSignTriggerOrder,
  type CancelTriggerExecutionResult,
  computeTriggerExpiryUnixSec,
  createAndSignTriggerOrder,
  fetchActiveTriggerOrders,
  formatAtomicAmountUi,
  resolveTriggerTokenDecimals,
  type TriggerExecutionResult,
  type TriggerOrderExpiryPreset,
} from '@/src/services/triggerOrders'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatUsd,
  getRiskPalette,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type PreTradeMode = 'mainnet_swap' | 'auto_tp' | 'devnet_memo'
export type SellOutputChoice = 'USDC' | 'SOL'

const PRETRADE_MODE_OPTIONS: readonly LiquidSegmentOption<PreTradeMode>[] = [
  { value: 'mainnet_swap', label: 'Sell', testID: 'tab-mainnet-swap' },
  { value: 'auto_tp', label: 'Auto TP', testID: 'tab-auto-tp' },
  { value: 'devnet_memo', label: 'Devnet Test', testID: 'tab-devnet-memo' },
]

const MIN_DEVNET_LAMPORTS = 1_000_000n
const FALLBACK_AIRDROP_LAMPORTS = 500_000_000n

const SELL_SIZE_PRESETS = [
  { pct: 0.25, label: '25%', testID: 'sell-size-25' },
  { pct: 0.5, label: '50%', testID: 'sell-size-50' },
  { pct: 1, label: '100%', testID: 'sell-size-100' },
] as const

const AUTO_TP_SIZE_PRESETS = [
  { pct: 0.25, label: '25%', testID: 'auto-tp-size-25' },
  { pct: 0.5, label: '50%', testID: 'auto-tp-size-50' },
  { pct: 1, label: '100%', testID: 'auto-tp-size-100' },
] as const

const AUTO_TP_TARGET_PRESETS = [
  { pct: 10, label: '+10%', testID: 'auto-tp-preset-10' },
  { pct: 25, label: '+25%', testID: 'auto-tp-preset-25' },
  { pct: 50, label: '+50%', testID: 'auto-tp-preset-50' },
] as const

const AUTO_TP_EXPIRY_PRESETS: readonly {
  value: TriggerOrderExpiryPreset
  label: string
  testID: string
}[] = [
  { value: '24h', label: '24h', testID: 'auto-tp-expiry-24h' },
  { value: '7d', label: '7d', testID: 'auto-tp-expiry-7d' },
  { value: '30d', label: '30d', testID: 'auto-tp-expiry-30d' },
]

export interface PreTradeGuardSheetProps {
  visible: boolean
  mint: string
  symbol: string
  riskScore: number
  decimals?: number | null
  priceUsd?: number | null
  suggestedTargetUsd?: number | null
  onClose: () => void
}

function formatTokenQuantityInput(value: number, tokenDecimals: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  const precision =
    value < 1e-6 && tokenDecimals > 6
      ? Math.min(tokenDecimals, Math.max(6, Math.floor(-Math.log10(value)) + 3))
      : Math.min(tokenDecimals, value >= 100 ? 2 : value >= 1 ? 4 : 6)
  const fixed = value.toFixed(precision)
  return fixed.replace(/\.?0+$/, '') || '0'
}

function computeDefaultSellAmountInput(
  mint: string,
  tokenDecimals: number,
  priceUsd?: number | null,
): string {
  if (typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
    return formatTokenQuantityInput(100 / priceUsd, tokenDecimals)
  }
  return mint === SAMPLE_MINTS.SOL ? '0.5' : '100'
}

export function formatTargetUsdInput(price: number): string {
  if (!Number.isFinite(price) || price <= 0) {
    return ''
  }
  if (price >= 1) {
    const decimals = price >= 100 ? 2 : 4
    const fixed = price.toFixed(decimals)
    if (fixed.includes('.')) {
      const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '')
      return trimmed.includes('.') && trimmed.split('.')[1].length === 1 ? `${trimmed}0` : trimmed
    }
    return fixed
  }
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(price)))
  const decimals = Math.min(18, Math.max(4, leadingZeros + 4))
  return price.toFixed(decimals).replace(/\.?0+$/, '') || price.toFixed(decimals)
}

function formatDisplayPriceUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--'
  }
  if (Math.abs(value) >= 0.0001 || value === 0) {
    return formatUsd(value)
  }
  return `${value < 0 ? '-' : ''}$${formatTargetUsdInput(Math.abs(value))}`
}

function computeDefaultTargetPriceInput(
  priceUsd?: number | null,
  suggestedTargetUsd?: number | null,
): string {
  if (
    typeof suggestedTargetUsd === 'number' &&
    Number.isFinite(suggestedTargetUsd) &&
    suggestedTargetUsd > 0 &&
    (typeof priceUsd !== 'number' || !Number.isFinite(priceUsd) || priceUsd <= 0 || suggestedTargetUsd > priceUsd)
  ) {
    return formatTargetUsdInput(suggestedTargetUsd)
  }
  if (typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
    return formatTargetUsdInput(priceUsd * 1.15)
  }
  return ''
}

function parsePositiveUsdInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, '')
  if (!cleaned) return null
  const num = Number(cleaned)
  return Number.isFinite(num) && num > 0 ? num : null
}

function formatTriggerOutputLabel(mint: string): string {
  if (mint === SAMPLE_MINTS.USDC) return 'USDC'
  if (mint === SAMPLE_MINTS.SOL) return 'SOL'
  if (mint === SAMPLE_MINTS.USDT) return 'USDT'
  if (mint === SAMPLE_MINTS.BONK) return 'BONK'
  if (mint === SAMPLE_MINTS.JUP) return 'JUP'
  if (mint === SAMPLE_MINTS.LONG_TAIL_SAMPLE) return 'MNGO'
  return shortenAddress(mint)
}

export function parseTokenAmountToAtomic(raw: string, tokenDecimals: number): string | null {
  const cleaned = raw.trim().replace(/,/g, '')
  if (!cleaned) {
    return null
  }
  const match = cleaned.match(/^(\d*)(?:\.(\d*))?$/)
  if (!match) {
    return null
  }
  const wholePart = match[1] ?? ''
  const fracPart = match[2] ?? ''
  if (wholePart.length === 0 && fracPart.length === 0) {
    return null
  }
  const safeDecimals = Math.max(0, Math.min(18, Math.floor(tokenDecimals)))
  const paddedFrac = fracPart.slice(0, safeDecimals).padEnd(safeDecimals, '0')
  const scale = 10n ** BigInt(safeDecimals)
  const wholeBig = wholePart ? BigInt(wholePart) : 0n
  const fracBig = paddedFrac ? BigInt(paddedFrac) : 0n
  const atomic = wholeBig * scale + fracBig
  if (atomic <= 0n) {
    return null
  }
  return atomic.toString()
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
  symbol: string,
): { message: string; isInsufficientFunds: boolean } {
  if (isApiError(error)) {
    const cleanedApiMsg = stripSolanaDecoderHint(error.message)
    const insufficient = isInsufficientFundsError(cleanedApiMsg)
    if (
      insufficient &&
      !/rent|balance/i.test(cleanedApiMsg)
    ) {
      return {
        isInsufficientFunds: true,
        message:
          targetMode === 'auto_tp'
            ? `Not enough ${symbol} or SOL for order rent and network fees.`
            : `Insufficient ${symbol} or SOL balance to cover this sell and network fees.`,
      }
    }
    return {
      message: cleanedApiMsg,
      isInsufficientFunds: insufficient,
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
          : targetMode === 'auto_tp'
            ? `Not enough ${symbol} or SOL for order rent and network fees.`
            : `Insufficient ${symbol} or SOL balance to cover this sell and network fees.`,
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
  decimals,
  priceUsd,
  suggestedTargetUsd,
  onClose,
}: PreTradeGuardSheetProps) {
  const wallet = useTapCheckWallet()
  const sellDecimals = resolveTriggerTokenDecimals(mint, decimals)

  const [mode, setMode] = useState<PreTradeMode>('mainnet_swap')
  const [sellOutputChoice, setSellOutputChoice] = useState<SellOutputChoice>(
    mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC',
  )
  const [amountInput, setAmountInput] = useState(() =>
    computeDefaultSellAmountInput(mint, sellDecimals, priceUsd),
  )
  const [targetPriceInput, setTargetPriceInput] = useState(() =>
    computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd),
  )
  const [amountDirty, setAmountDirty] = useState(false)
  const [targetDirty, setTargetDirty] = useState(false)
  const [expiryPreset, setExpiryPreset] = useState<TriggerOrderExpiryPreset>('7d')
  const [tokenBalance, setTokenBalance] = useState<number | null>(null)
  const [tokenBalanceLoading, setTokenBalanceLoading] = useState(false)
  const [quoteSizeNote, setQuoteSizeNote] = useState<string | null>(null)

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

  const [triggerResult, setTriggerResult] = useState<TriggerExecutionResult | null>(null)
  const [cancelResult, setCancelResult] = useState<CancelTriggerExecutionResult | null>(null)
  const [activeOrders, setActiveOrders] = useState<ActiveTriggerOrder[]>([])
  const [activeOrdersLoading, setActiveOrdersLoading] = useState(false)
  const [activeOrdersNote, setActiveOrdersNote] = useState<string | null>(null)
  const [cancellingOrderKey, setCancellingOrderKey] = useState<string | null>(null)

  const balanceReqIdRef = useRef(0)
  const ordersReqIdRef = useRef(0)

  const walletAddress = wallet.account?.address
  const walletAddressKey = walletAddress ? String(walletAddress) : null
  const [prevAddressKey, setPrevAddressKey] = useState<string | null>(walletAddressKey)
  if (walletAddressKey !== prevAddressKey) {
    setPrevAddressKey(walletAddressKey)
    setDevnetBalanceLamports(null)
    setNeedsDevnetSol(false)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    setTokenBalance(null)
    setActiveOrders([])
    setActiveOrdersNote(null)
    setTriggerResult(null)
    setCancelResult(null)
  }

  const [prevMintKey, setPrevMintKey] = useState<string>(mint)
  const [prevVisible, setPrevVisible] = useState<boolean>(visible)
  const [prevPriceUsd, setPrevPriceUsd] = useState<number | null | undefined>(priceUsd)
  const [prevSuggestedTargetUsd, setPrevSuggestedTargetUsd] = useState<number | null | undefined>(
    suggestedTargetUsd,
  )
  const [prevSellDecimals, setPrevSellDecimals] = useState<number>(sellDecimals)

  const mintChanged = mint !== prevMintKey
  const reopened = visible && !prevVisible
  const closedNow = !visible && prevVisible

  if (mintChanged || reopened) {
    setPrevMintKey(mint)
    setPrevVisible(visible)
    setPrevPriceUsd(priceUsd)
    setPrevSuggestedTargetUsd(suggestedTargetUsd)
    setPrevSellDecimals(sellDecimals)
    setSellOutputChoice(mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC')
    setAmountInput(computeDefaultSellAmountInput(mint, sellDecimals, priceUsd))
    setTargetPriceInput(computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd))
    setAmountDirty(false)
    setTargetDirty(false)
    if (mintChanged) {
      setTokenBalance(null)
    }
    setQuoteSizeNote(null)
    setGuardResult(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setTriggerResult(null)
    setCancelResult(null)
    setMemoResult(null)
    setErrorMessage(null)
    setCancelledNotice(null)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
  } else if (closedNow) {
    setPrevVisible(visible)
    setQuoteSizeNote(null)
    setGuardResult(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setTriggerResult(null)
    setCancelResult(null)
    setMemoResult(null)
    setErrorMessage(null)
    setCancelledNotice(null)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
  } else {
    if (priceUsd !== prevPriceUsd) setPrevPriceUsd(priceUsd)
    if (suggestedTargetUsd !== prevSuggestedTargetUsd) {
      setPrevSuggestedTargetUsd(suggestedTargetUsd)
    }
    if (sellDecimals !== prevSellDecimals) setPrevSellDecimals(sellDecimals)

    if (visible) {
      if (
        !targetDirty &&
        (priceUsd !== prevPriceUsd || suggestedTargetUsd !== prevSuggestedTargetUsd)
      ) {
        setTargetPriceInput(computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd))
      }
      if (!amountDirty && (priceUsd !== prevPriceUsd || sellDecimals !== prevSellDecimals)) {
        setAmountInput(computeDefaultSellAmountInput(mint, sellDecimals, priceUsd))
      }
    }
  }

  const isInputSol = mint === SAMPLE_MINTS.SOL
  const isInputUsdc = mint === SAMPLE_MINTS.USDC
  const outputLabel: SellOutputChoice = isInputSol
    ? 'USDC'
    : isInputUsdc
      ? 'SOL'
      : sellOutputChoice
  const outputMint =
    outputLabel === 'SOL' && !isInputSol ? SAMPLE_MINTS.SOL : SAMPLE_MINTS.USDC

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
    if (!visible || !wallet.connected || !walletAddress || mode !== 'devnet_memo') {
      return
    }
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      setBalanceChecking(true)
      try {
        const rpc = createSolanaRpc(AppConfig.getRpcUrl('devnet'))
        const result = await rpc.getBalance(walletAddress).send()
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
  }, [walletAddress, mode, visible, wallet.connected])

  useEffect(() => {
    if (!visible || !wallet.connected || !walletAddressKey) {
      return
    }
    const reqId = ++balanceReqIdRef.current
    let cancelled = false

    void Promise.resolve().then(async () => {
      if (cancelled || reqId !== balanceReqIdRef.current) return
      setTokenBalanceLoading(true)
      try {
        const shield = await apiClient.getWalletShield(walletAddressKey)
        if (cancelled || reqId !== balanceReqIdRef.current) return

        let matchedBalance: number | null = null
        if (mint === SAMPLE_MINTS.SOL) {
          matchedBalance =
            typeof shield.solBalance === 'number' && Number.isFinite(shield.solBalance)
              ? shield.solBalance
              : null
        } else if (shield.balances?.available && Array.isArray(shield.balances.items)) {
          const item = shield.balances.items.find((entry) => entry.mint === mint)
          if (item && typeof item.amount === 'number' && Number.isFinite(item.amount)) {
            matchedBalance = item.amount
          }
        }
        setTokenBalance(matchedBalance)
      } catch {
        if (!cancelled && reqId === balanceReqIdRef.current) {
          setTokenBalance(null)
        }
      } finally {
        if (!cancelled && reqId === balanceReqIdRef.current) {
          setTokenBalanceLoading(false)
        }
      }
    })

    return () => {
      cancelled = true
      balanceReqIdRef.current += 1
    }
  }, [mint, visible, wallet.connected, walletAddressKey])

  const refreshActiveTriggerOrders = useCallback(async (addr: string) => {
    const reqId = ++ordersReqIdRef.current
    setActiveOrdersLoading(true)
    setActiveOrdersNote(null)
    try {
      const res = await fetchActiveTriggerOrders(addr)
      if (reqId !== ordersReqIdRef.current) return
      setActiveOrders(res.orders)
      if (!res.available) {
        setActiveOrdersNote(res.reason ?? 'Unable to load open orders right now.')
      }
    } catch {
      if (reqId === ordersReqIdRef.current) {
        setActiveOrders([])
        setActiveOrdersNote('Unable to load open orders right now.')
      }
    } finally {
      if (reqId === ordersReqIdRef.current) {
        setActiveOrdersLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!visible || !wallet.connected || !walletAddressKey || mode !== 'auto_tp') {
      return
    }
    const reqId = ++ordersReqIdRef.current
    let cancelled = false

    void Promise.resolve().then(async () => {
      if (cancelled || reqId !== ordersReqIdRef.current) return
      setActiveOrdersLoading(true)
      setActiveOrdersNote(null)
      try {
        const res = await fetchActiveTriggerOrders(walletAddressKey)
        if (cancelled || reqId !== ordersReqIdRef.current) return
        setActiveOrders(res.orders)
        if (!res.available) {
          setActiveOrdersNote(res.reason ?? 'Unable to load open orders right now.')
        }
      } catch {
        if (!cancelled && reqId === ordersReqIdRef.current) {
          setActiveOrders([])
          setActiveOrdersNote('Unable to load open orders right now.')
        }
      } finally {
        if (!cancelled && reqId === ordersReqIdRef.current) {
          setActiveOrdersLoading(false)
        }
      }
    })

    return () => {
      cancelled = true
      ordersReqIdRef.current += 1
    }
  }, [mode, visible, wallet.connected, walletAddressKey])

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

  const handleSelectOutputChoice = (nextOutput: SellOutputChoice) => {
    if (nextOutput === 'SOL' && isInputSol) return
    if (nextOutput === 'USDC' && isInputUsdc) return
    setSellOutputChoice(nextOutput)
    setGuardResult(null)
    setOverrideWarn(false)
    setTriggerResult(null)
    setErrorMessage(null)
  }

  const handleApplySellPreset = (pct: number) => {
    setAmountDirty(true)
    setErrorMessage(null)
    setGuardResult(null)
    setOverrideWarn(false)
    setTriggerResult(null)

    if (tokenBalance !== null && tokenBalance > 0) {
      const sized = pct >= 1 ? tokenBalance : tokenBalance * pct
      setAmountInput(formatTokenQuantityInput(sized, sellDecimals))
      setQuoteSizeNote(null)
      return
    }

    const fallbackAmount =
      typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0
        ? (1000 * pct) / priceUsd
        : isInputSol
          ? pct
          : 100 * pct
    setAmountInput(formatTokenQuantityInput(fallbackAmount, sellDecimals))
    setQuoteSizeNote(
      wallet.connected
        ? `No ${symbol} balance found — previewing quote.`
        : 'Connect wallet for balance sizing.',
    )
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
        if (swipeLeft) {
          if (mode === 'mainnet_swap') switchMode('auto_tp')
          else if (mode === 'auto_tp') switchMode('devnet_memo')
        } else {
          if (mode === 'devnet_memo') switchMode('auto_tp')
          else if (mode === 'auto_tp') switchMode('mainnet_swap')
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
    setTriggerResult(null)
    setCancelResult(null)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    setQuoteSizeNote(null)
    onClose()
  }

  const amountAtomic = useMemo(
    () => parseTokenAmountToAtomic(amountInput, sellDecimals),
    [amountInput, sellDecimals],
  )

  const enteredQuantity = useMemo(() => {
    const cleaned = amountInput.trim().replace(/,/g, '')
    if (!cleaned) return null
    const parsed = Number(cleaned)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }, [amountInput])

  const effectiveUnitPriceUsd = useMemo(() => {
    if (
      guardResult?.jupiterImpliedPriceUsd !== null &&
      guardResult?.jupiterImpliedPriceUsd !== undefined &&
      Number.isFinite(guardResult.jupiterImpliedPriceUsd) &&
      guardResult.jupiterImpliedPriceUsd > 0
    ) {
      return guardResult.jupiterImpliedPriceUsd
    }
    if (
      guardResult?.coingeckoPriceUsd !== null &&
      guardResult?.coingeckoPriceUsd !== undefined &&
      Number.isFinite(guardResult.coingeckoPriceUsd) &&
      guardResult.coingeckoPriceUsd > 0
    ) {
      return guardResult.coingeckoPriceUsd
    }
    return typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0
      ? priceUsd
      : null
  }, [guardResult, priceUsd])

  const estimatedGrossUsd =
    enteredQuantity !== null && effectiveUnitPriceUsd !== null
      ? enteredQuantity * effectiveUnitPriceUsd
      : null

  const estimatedNetProceedsUsd =
    estimatedGrossUsd !== null &&
    guardResult?.priceImpactPct !== null &&
    guardResult?.priceImpactPct !== undefined &&
    Number.isFinite(guardResult.priceImpactPct)
      ? estimatedGrossUsd * Math.max(0, 1 - Math.abs(guardResult.priceImpactPct) / 100)
      : null

  const handleConnect = async (preferred: 'seeker' | 'mwa') => {
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    try {
      await wallet.connect(preferred)
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Wallet connection cancelled.')
      } else {
        setErrorMessage(formatSignError(err, mode, symbol).message)
      }
    } finally {
      setBusy(false)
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
        setCancelledNotice('Signing cancelled.')
      } else {
        const formatted = formatSignError(err, 'devnet_memo', symbol)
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
      setErrorMessage(`Enter a valid ${symbol} amount greater than 0.`)
      return
    }
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    setOverrideWarn(false)
    try {
      const guard = await precheckTradeGuard(
        {
          inputMint: mint,
          outputMint,
          amountAtomic,
          slippageBps: 100,
        },
        apiClient,
      )
      setGuardResult(guard)
    } catch (err) {
      setErrorMessage(formatSignError(err, 'mainnet_swap', symbol).message)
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
      setErrorMessage(`Enter a valid ${symbol} amount greater than 0.`)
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
        inputMint: mint,
        outputMint,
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
        setCancelledNotice('Sell cancelled. No funds moved.')
      } else if (isApiError(err) && err.guard) {
        setGuardResult(err.guard)
        setErrorMessage(stripSolanaDecoderHint(err.message))
      } else {
        setErrorMessage(formatSignError(err, 'mainnet_swap', symbol).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const parsedTargetPriceUsd = useMemo(
    () => parsePositiveUsdInput(targetPriceInput),
    [targetPriceInput],
  )

  const autoTpSpotUsd = effectiveUnitPriceUsd
  const isTargetBelowOrEqualSpot =
    parsedTargetPriceUsd !== null &&
    autoTpSpotUsd !== null &&
    parsedTargetPriceUsd <= autoTpSpotUsd

  const targetGainPct =
    parsedTargetPriceUsd !== null && autoTpSpotUsd !== null && autoTpSpotUsd > 0
      ? ((parsedTargetPriceUsd - autoTpSpotUsd) / autoTpSpotUsd) * 100
      : null

  const estimatedAutoTpProceedsUsd =
    enteredQuantity !== null && parsedTargetPriceUsd !== null
      ? enteredQuantity * parsedTargetPriceUsd
      : null

  const selectedExpiryOption =
    AUTO_TP_EXPIRY_PRESETS.find((item) => item.value === expiryPreset) ?? AUTO_TP_EXPIRY_PRESETS[1]

  const canSubmitAutoTp =
    Boolean(wallet.account) &&
    Boolean(amountAtomic) &&
    parsedTargetPriceUsd !== null &&
    !isTargetBelowOrEqualSpot &&
    !busy

  const handleApplyTargetPreset = (pct: number) => {
    setTargetDirty(true)
    setErrorMessage(null)
    setTriggerResult(null)
    if (autoTpSpotUsd === null || autoTpSpotUsd <= 0) return
    setTargetPriceInput(formatTargetUsdInput(autoTpSpotUsd * (1 + pct / 100)))
  }

  const handleCreateAutoTpOrder = async () => {
    if (!wallet.account) {
      setErrorMessage('Connect a wallet first.')
      return
    }
    if (!amountAtomic) {
      setErrorMessage(`Enter a valid ${symbol} amount greater than 0.`)
      return
    }
    if (parsedTargetPriceUsd === null) {
      setErrorMessage('Enter a valid target price in USD.')
      return
    }
    if (isTargetBelowOrEqualSpot && autoTpSpotUsd !== null) {
      setErrorMessage(
        `Target must be above spot (${formatDisplayPriceUsd(autoTpSpotUsd)}).`,
      )
      return
    }

    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    setTriggerResult(null)
    setCancelResult(null)
    try {
      if (wallet.cluster !== 'mainnet-beta') {
        wallet.setCluster('mainnet-beta')
      }
      const res = await createAndSignTriggerOrder({
        maker: String(wallet.account.address),
        inputMint: mint,
        outputMint,
        makingAmountAtomic: amountAtomic,
        targetPriceUsd: parsedTargetPriceUsd,
        inputDecimals: sellDecimals,
        currentPriceUsd: autoTpSpotUsd ?? undefined,
        expiredAt: computeTriggerExpiryUnixSec(expiryPreset),
        signAndSendTransactionBytes: wallet.signAndSendTransactionBytes,
      })
      setTriggerResult(res)
      void triggerSuccessHaptic()
      void refreshActiveTriggerOrders(String(wallet.account.address))
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Limit order cancelled. No funds moved.')
      } else {
        setErrorMessage(formatSignError(err, 'auto_tp', symbol).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleCancelAutoTpOrder = async (orderKey: string) => {
    if (!wallet.account) {
      setErrorMessage('Connect a wallet first.')
      return
    }
    setCancellingOrderKey(orderKey)
    setErrorMessage(null)
    setCancelledNotice(null)
    setCancelResult(null)
    try {
      if (wallet.cluster !== 'mainnet-beta') {
        wallet.setCluster('mainnet-beta')
      }
      const res = await cancelAndSignTriggerOrder({
        maker: String(wallet.account.address),
        order: orderKey,
        signAndSendTransactionBytes: wallet.signAndSendTransactionBytes,
      })
      setCancelResult(res)
      void triggerSuccessHaptic()
      void refreshActiveTriggerOrders(String(wallet.account.address))
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Cancel request dismissed.')
      } else {
        setErrorMessage(formatSignError(err, 'auto_tp', symbol).message)
      }
    } finally {
      setCancellingOrderKey(null)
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

  const sheetTitle =
    mode === 'devnet_memo'
      ? 'Devnet Test'
      : mode === 'auto_tp'
        ? `Auto TP · ${symbol}`
        : `Sell ${symbol}`

  const sheetSubtitle =
    mode === 'devnet_memo'
      ? 'Solana Devnet memo'
      : mode === 'auto_tp'
        ? `Jupiter Limit · ${outputLabel} · Mainnet`
        : `Jupiter · ${outputLabel} · Mainnet`

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={handleClose}
      title={sheetTitle}
      subtitle={sheetSubtitle}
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
              <Text style={styles.connectTitle}>Connect Wallet</Text>
              <Text style={styles.connectHint}>
                Connect Seeker or MWA to sign.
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
                {shortenAddress(String(wallet.account?.address ?? ''))} · {transportLabel} · {clusterLabel}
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
                <Text style={styles.panelTitle}>Devnet Test</Text>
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
                0 Mainnet SOL. Signs a test memo on Devnet.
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
                    Free Devnet SOL for memo fee.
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
                  {busy ? 'Signing...' : 'Sign Devnet Memo'}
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
            </GlassCard>
          ) : mode === 'auto_tp' ? (
            <GlassCard testID="auto-tp-panel" style={styles.panel}>
              <View style={styles.outputRow}>
                <Text style={styles.inputLabel}>Receive</Text>
                <View style={styles.outputPills}>
                  <GlassPill
                    testID="auto-tp-output-usdc"
                    tone={outputLabel === 'USDC' ? 'accent' : 'neutral'}
                    active={outputLabel === 'USDC'}
                    disabled={isInputUsdc || busy}
                    onPress={() => handleSelectOutputChoice('USDC')}
                    style={styles.compactTogglePill}
                  >
                    <Text
                      style={
                        outputLabel === 'USDC'
                          ? styles.accentToggleText
                          : styles.secondaryBtnText
                      }
                    >
                      USDC
                    </Text>
                  </GlassPill>
                  <GlassPill
                    testID="auto-tp-output-sol"
                    tone={outputLabel === 'SOL' ? 'accent' : 'neutral'}
                    active={outputLabel === 'SOL'}
                    disabled={isInputSol || busy}
                    onPress={() => handleSelectOutputChoice('SOL')}
                    style={styles.compactTogglePill}
                  >
                    <Text
                      style={
                        outputLabel === 'SOL'
                          ? styles.accentToggleText
                          : styles.secondaryBtnText
                      }
                    >
                      SOL
                    </Text>
                  </GlassPill>
                </View>
              </View>

              <View style={styles.balanceRow}>
                <Text style={styles.balanceHintText}>
                  {wallet.connected
                    ? tokenBalanceLoading
                      ? 'Checking balance...'
                      : tokenBalance !== null
                        ? `Balance: ${formatTokenQuantityInput(tokenBalance, sellDecimals)} ${symbol}${autoTpSpotUsd !== null ? ` (~${formatUsd(tokenBalance * autoTpSpotUsd)})` : ''}`
                        : `Balance unavailable (${symbol})`
                    : `Amount (${symbol})`}
                </Text>
              </View>

              <View style={styles.sizePresetRow}>
                {AUTO_TP_SIZE_PRESETS.map((preset) => {
                  const presetMatches =
                    tokenBalance !== null &&
                    tokenBalance > 0 &&
                    amountInput.trim() ===
                      formatTokenQuantityInput(
                        preset.pct >= 1 ? tokenBalance : tokenBalance * preset.pct,
                        sellDecimals,
                      )
                  return (
                    <GlassPill
                      key={preset.testID}
                      testID={preset.testID}
                      tone={presetMatches ? 'accent' : 'neutral'}
                      active={presetMatches}
                      disabled={busy}
                      onPress={() => handleApplySellPreset(preset.pct)}
                      style={styles.sizePresetPill}
                    >
                      <Text
                        style={[
                          styles.sizePresetText,
                          presetMatches ? styles.sizePresetTextActive : undefined,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </GlassPill>
                  )
                })}
              </View>

              {quoteSizeNote ? (
                <Text style={styles.quoteNoteText}>{quoteSizeNote}</Text>
              ) : null}

              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Sell ({symbol})</Text>
                <TextInput
                  testID="auto-tp-amount-input"
                  value={amountInput}
                  onChangeText={(val) => {
                    setAmountDirty(true)
                    setAmountInput(val)
                    setQuoteSizeNote(null)
                    setTriggerResult(null)
                    setErrorMessage(null)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="100"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              <View style={styles.balanceRow}>
                <Text style={styles.inputLabel}>Target Price (USD)</Text>
                {autoTpSpotUsd !== null ? (
                  <Text style={styles.balanceHintText}>
                    Spot: {formatDisplayPriceUsd(autoTpSpotUsd)}
                  </Text>
                ) : null}
              </View>

              <View style={styles.sizePresetRow}>
                {AUTO_TP_TARGET_PRESETS.map((preset) => {
                  const presetTarget =
                    autoTpSpotUsd !== null
                      ? formatTargetUsdInput(autoTpSpotUsd * (1 + preset.pct / 100))
                      : null
                  const presetMatches =
                    presetTarget !== null && targetPriceInput.trim() === presetTarget
                  return (
                    <GlassPill
                      key={preset.testID}
                      testID={preset.testID}
                      tone={presetMatches ? 'accent' : 'neutral'}
                      active={presetMatches}
                      disabled={busy || autoTpSpotUsd === null}
                      onPress={() => handleApplyTargetPreset(preset.pct)}
                      style={styles.sizePresetPill}
                    >
                      <Text
                        style={[
                          styles.sizePresetText,
                          presetMatches ? styles.sizePresetTextActive : undefined,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </GlassPill>
                  )
                })}
              </View>

              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Trigger ($)</Text>
                <TextInput
                  testID="auto-tp-target-input"
                  value={targetPriceInput}
                  onChangeText={(val) => {
                    setTargetDirty(true)
                    setTargetPriceInput(val)
                    setTriggerResult(null)
                    setErrorMessage(null)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              {isTargetBelowOrEqualSpot && autoTpSpotUsd !== null ? (
                <View testID="auto-tp-target-warning" style={styles.noticeBanner}>
                  <Text style={styles.noticeText}>
                    Target must be above spot ({formatDisplayPriceUsd(autoTpSpotUsd)}).
                  </Text>
                </View>
              ) : null}

              <View style={styles.outputRow}>
                <Text style={styles.inputLabel}>Expiry</Text>
                <View style={styles.outputPills}>
                  {AUTO_TP_EXPIRY_PRESETS.map((opt) => {
                    const active = expiryPreset === opt.value
                    return (
                      <GlassPill
                        key={opt.testID}
                        testID={opt.testID}
                        tone={active ? 'accent' : 'neutral'}
                        active={active}
                        disabled={busy}
                        onPress={() => {
                          setExpiryPreset(opt.value)
                          setTriggerResult(null)
                        }}
                        style={styles.expiryPill}
                      >
                        <Text
                          style={
                            active ? styles.accentToggleText : styles.secondaryBtnText
                          }
                        >
                          {opt.label}
                        </Text>
                      </GlassPill>
                    )
                  })}
                </View>
              </View>

              <View testID="auto-tp-preview-card" style={styles.previewCard}>
                <Text testID="auto-tp-preview-target" style={styles.previewLinePrimary}>
                  {parsedTargetPriceUsd !== null
                    ? `Target ${formatDisplayPriceUsd(parsedTargetPriceUsd)}${targetGainPct !== null ? ` (${targetGainPct >= 0 ? '+' : ''}${targetGainPct.toFixed(1)}%)` : ''} · Exp ${selectedExpiryOption.label}`
                    : `Target -- · Exp ${selectedExpiryOption.label}`}
                </Text>
                <Text testID="auto-tp-estimated-proceeds" style={styles.previewLineSecondary}>
                  {estimatedAutoTpProceedsUsd !== null
                    ? `Est. Proceeds ~${formatUsd(estimatedAutoTpProceedsUsd)} ${outputLabel}`
                    : 'Est. Proceeds --'}
                </Text>
              </View>

              <GlassPill
                testID="create-auto-tp-button"
                tone="accent"
                active
                disabled={!canSubmitAutoTp}
                onPress={() => void handleCreateAutoTpOrder()}
                style={styles.fullPill}
              >
                <Text style={styles.accentBtnText}>
                  {busy ? 'Signing Limit Order...' : `Set Auto TP for ${symbol}`}
                </Text>
              </GlassPill>

              {triggerResult ? (
                <View testID="auto-tp-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Auto TP Order Active on Mainnet</Text>
                  <Text selectable style={styles.monoText} numberOfLines={1}>
                    Sig: {triggerResult.signature}
                  </Text>
                  {triggerResult.order ? (
                    <Text selectable style={styles.monoText} numberOfLines={1}>
                      Order: {triggerResult.order}
                    </Text>
                  ) : null}
                  <SpringPressable
                    accessibilityRole="link"
                    testID="auto-tp-solscan-link"
                    onPress={() =>
                      void Linking.openURL(triggerResult.explorerUrl).catch(() => undefined)
                    }
                    style={styles.linkBtn}
                  >
                    <Text style={styles.linkText}>View on Solscan</Text>
                  </SpringPressable>
                </View>
              ) : null}

              {cancelResult ? (
                <View testID="auto-tp-cancel-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Limit Order Cancelled</Text>
                  <Text selectable style={styles.monoText} numberOfLines={1}>
                    Sig: {cancelResult.signature}
                  </Text>
                  <SpringPressable
                    accessibilityRole="link"
                    testID="auto-tp-cancel-solscan-link"
                    onPress={() =>
                      void Linking.openURL(cancelResult.explorerUrl).catch(() => undefined)
                    }
                    style={styles.linkBtn}
                  >
                    <Text style={styles.linkText}>View on Solscan</Text>
                  </SpringPressable>
                </View>
              ) : null}

              {wallet.connected ? (
                <View testID="auto-tp-open-orders" style={styles.openOrdersCard}>
                  <View style={styles.panelTitleRow}>
                    <Text style={styles.openOrdersTitle}>Active Limit Orders</Text>
                    {activeOrdersLoading ? (
                      <Text style={styles.balanceHintText}>Loading...</Text>
                    ) : null}
                  </View>

                  {activeOrdersNote ? (
                    <Text style={styles.quoteNoteText}>{activeOrdersNote}</Text>
                  ) : activeOrders.length === 0 && !activeOrdersLoading ? (
                    <Text style={styles.quoteNoteText}>
                      No active on-chain limit orders for this wallet.
                    </Text>
                  ) : (
                    activeOrders.map((ord) => {
                      const isCancelling = cancellingOrderKey === ord.orderKey
                      const inLabel =
                        ord.inputMint === mint ? symbol : formatTriggerOutputLabel(ord.inputMint)
                      const outLabel = formatTriggerOutputLabel(ord.outputMint)
                      const inDecimalsForOrder =
                        ord.inputMint === mint
                          ? sellDecimals
                          : resolveTriggerTokenDecimals(ord.inputMint)
                      const outDecimalsForOrder = resolveTriggerTokenDecimals(ord.outputMint)
                      const formattedIn = formatAtomicAmountUi(
                        ord.makingAmountAtomic,
                        inDecimalsForOrder,
                      )
                      const formattedOut = formatAtomicAmountUi(
                        ord.takingAmountAtomic,
                        outDecimalsForOrder,
                      )
                      return (
                        <View
                          key={ord.orderKey}
                          testID={`auto-tp-order-row-${ord.orderKey}`}
                          style={styles.openOrderRow}
                        >
                          <View style={styles.openOrderInfo}>
                            <Text style={styles.openOrderPrimary}>
                              {formattedIn} {inLabel} -&gt; {formattedOut} {outLabel}
                            </Text>
                            <Text style={styles.openOrderMeta} numberOfLines={1}>
                              Order {shortenAddress(ord.orderKey)}
                              {ord.expiresAtIso
                                ? ` · Exp ${ord.expiresAtIso.slice(0, 10)}`
                                : ''}
                            </Text>
                          </View>
                          <GlassPill
                            testID={`auto-tp-cancel-${ord.orderKey}`}
                            tone="danger"
                            disabled={Boolean(cancellingOrderKey) || busy}
                            onPress={() => void handleCancelAutoTpOrder(ord.orderKey)}
                            style={styles.cancelOrderPill}
                          >
                            <Text style={styles.dangerBtnText}>
                              {isCancelling ? '...' : 'Cancel'}
                            </Text>
                          </GlassPill>
                        </View>
                      )
                    })
                  )}
                </View>
              ) : null}
            </GlassCard>
          ) : (
            <GlassCard style={styles.panel}>
              <View style={styles.outputRow}>
                <Text style={styles.inputLabel}>Receive</Text>
                <View style={styles.outputPills}>
                  <GlassPill
                    testID="sell-output-usdc"
                    tone={outputLabel === 'USDC' ? 'accent' : 'neutral'}
                    active={outputLabel === 'USDC'}
                    disabled={isInputUsdc || busy}
                    onPress={() => handleSelectOutputChoice('USDC')}
                    style={styles.compactTogglePill}
                  >
                    <Text
                      style={
                        outputLabel === 'USDC'
                          ? styles.accentToggleText
                          : styles.secondaryBtnText
                      }
                    >
                      USDC
                    </Text>
                  </GlassPill>
                  <GlassPill
                    testID="sell-output-sol"
                    tone={outputLabel === 'SOL' ? 'accent' : 'neutral'}
                    active={outputLabel === 'SOL'}
                    disabled={isInputSol || busy}
                    onPress={() => handleSelectOutputChoice('SOL')}
                    style={styles.compactTogglePill}
                  >
                    <Text
                      style={
                        outputLabel === 'SOL'
                          ? styles.accentToggleText
                          : styles.secondaryBtnText
                      }
                    >
                      SOL
                    </Text>
                  </GlassPill>
                </View>
              </View>

              <View style={styles.balanceRow}>
                <Text style={styles.balanceHintText}>
                  {wallet.connected
                    ? tokenBalanceLoading
                      ? 'Checking balance...'
                      : tokenBalance !== null
                        ? `Balance: ${formatTokenQuantityInput(tokenBalance, sellDecimals)} ${symbol}${typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0 ? ` (~${formatUsd(tokenBalance * priceUsd)})` : ''}`
                        : `Balance unavailable (${symbol})`
                    : `Amount (${symbol})`}
                </Text>
              </View>

              <View style={styles.sizePresetRow}>
                {SELL_SIZE_PRESETS.map((preset) => {
                  const presetMatches =
                    tokenBalance !== null &&
                    tokenBalance > 0 &&
                    amountInput.trim() ===
                      formatTokenQuantityInput(
                        preset.pct >= 1 ? tokenBalance : tokenBalance * preset.pct,
                        sellDecimals,
                      )
                  return (
                    <GlassPill
                      key={preset.testID}
                      testID={preset.testID}
                      tone={presetMatches ? 'accent' : 'neutral'}
                      active={presetMatches}
                      disabled={busy}
                      onPress={() => handleApplySellPreset(preset.pct)}
                      style={styles.sizePresetPill}
                    >
                      <Text
                        style={[
                          styles.sizePresetText,
                          presetMatches ? styles.sizePresetTextActive : undefined,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </GlassPill>
                  )
                })}
              </View>

              {quoteSizeNote ? (
                <Text style={styles.quoteNoteText}>{quoteSizeNote}</Text>
              ) : null}

              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Sell ({symbol})</Text>
                <TextInput
                  testID="swap-amount-input"
                  value={amountInput}
                  onChangeText={(val) => {
                    setAmountDirty(true)
                    setAmountInput(val)
                    setQuoteSizeNote(null)
                    setGuardResult(null)
                    setOverrideWarn(false)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="100"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              <Text testID="sell-estimated-usd" style={styles.estimatedUsdText}>
                {estimatedNetProceedsUsd !== null
                  ? `Est. Receive: ~${formatUsd(estimatedNetProceedsUsd)} (${outputLabel})`
                  : estimatedGrossUsd !== null
                    ? `Est. Sell Value: ~${formatUsd(estimatedGrossUsd)} -> ${outputLabel}`
                    : `Enter ${symbol} amount to quote ${outputLabel}.`}
              </Text>

              <GlassPill
                testID="run-trade-guard-button"
                tone="neutral"
                disabled={busy}
                onPress={() => void handleRunGuardCheck()}
                style={styles.fullPill}
              >
                <Text style={styles.secondaryBtnText}>
                  {busy ? 'Quoting...' : 'Get Quote'}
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
                    <View
                      testID="trade-guard-severity-pill"
                      style={[
                        styles.guardSeverityPill,
                        { backgroundColor: guardPalette.bg, borderColor: guardPalette.border },
                      ]}
                    >
                      <Text style={[styles.guardBadge, { color: guardPalette.fg }]}>
                        {guardResult.severity}
                      </Text>
                    </View>
                    <Text style={styles.guardMetric}>
                      {`Spread: ${guardResult.deviationBps !== null ? `${(guardResult.deviationBps / 100).toFixed(2)}%` : '--'} · Impact: ${guardResult.priceImpactPct !== null ? `${guardResult.priceImpactPct.toFixed(2)}%` : '--'}`}
                    </Text>
                  </View>
                  {estimatedNetProceedsUsd !== null ? (
                    <Text testID="trade-guard-net-proceeds" style={styles.guardProceedsText}>
                      {`Est. Receive: ~${formatUsd(estimatedNetProceedsUsd)} (${outputLabel})`}
                    </Text>
                  ) : null}
                  <Text style={styles.guardDetail}>
                    {estimatedNetProceedsUsd !== null
                      ? `Min ~${formatUsd(estimatedNetProceedsUsd * 0.99)} · Spot ${formatDisplayPriceUsd(guardResult.coingeckoPriceUsd)}`
                      : `Spot ${formatDisplayPriceUsd(guardResult.coingeckoPriceUsd)}`}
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
                    Accept spread warning and continue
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
                    ? 'Blocked (>3% spread)'
                    : busy
                      ? 'Signing...'
                      : `Sell ${symbol} for ${outputLabel}`}
                </Text>
              </GlassPill>

              {swapResult ? (
                <View testID="mainnet-swap-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Sold on Mainnet</Text>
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
                    <Text style={styles.linkText}>View on Solscan</Text>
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
  panelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
  outputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  outputPills: {
    flexDirection: 'row',
    gap: 8,
  },
  compactTogglePill: {
    minWidth: 74,
    minHeight: 36,
    paddingHorizontal: 14,
  },
  accentToggleText: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  balanceHintText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  sizePresetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sizePresetPill: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 10,
  },
  sizePresetText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  sizePresetTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  estimatedUsdText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
  quoteNoteText: {
    fontSize: 11,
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
    gap: 8,
  },
  guardSeverityPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  guardBadge: {
    fontSize: 11,
    fontWeight: '800',
  },
  guardProceedsText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  guardMetric: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  guardDetail: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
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
  expiryPill: {
    minWidth: 54,
    minHeight: 36,
    paddingHorizontal: 12,
  },
  previewCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
    gap: 4,
  },
  previewLinePrimary: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  previewLineSecondary: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  openOrdersCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
    gap: 8,
  },
  openOrdersTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  openOrderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  openOrderInfo: {
    flex: 1,
    gap: 2,
  },
  openOrderPrimary: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  openOrderMeta: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  cancelOrderPill: {
    minWidth: 68,
    minHeight: 34,
    paddingHorizontal: 12,
  },
})
