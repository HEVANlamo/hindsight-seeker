import { SAMPLE_MINTS, type TradeGuardResponse } from '@tapcheck/shared'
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
import { SignCard } from '@/src/components/SignCard'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, isApiError } from '@/src/services/apiClient'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import {
  executeMainnetSafeSwap,
  type MainnetSafeSwapResult,
  precheckTradeGuard,
  QuoteWorsenedError,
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
import {
  buildCancelSignCard,
  buildSignCard,
  CANT_CHECK,
  createCardGatedSigner,
  type SignCardData,
} from '@/src/services/signCard'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatUsd,
  getRiskPalette,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type PreTradeMode = 'mainnet_swap' | 'auto_tp'
export type PreTradeSide = 'buy' | 'sell'
export type SellOutputChoice = 'USDC' | 'SOL'

const PRETRADE_MODE_OPTIONS: readonly LiquidSegmentOption<PreTradeMode>[] = [
  { value: 'mainnet_swap', label: 'Sell Now', testID: 'tab-mainnet-swap' },
  { value: 'auto_tp', label: 'Auto-Sell at Target', testID: 'tab-auto-tp' },
]

const BUY_USDC_PRESETS = [
  { amount: '25', label: '$25', testID: 'buy-size-25' },
  { amount: '100', label: '$100', testID: 'buy-size-100' },
  { amount: '250', label: '$250', testID: 'buy-size-250' },
] as const

const BUY_SOL_PRESETS = [
  { amount: '0.25', label: '0.25 SOL', testID: 'buy-size-25' },
  { amount: '1', label: '1 SOL', testID: 'buy-size-100' },
  { amount: '2', label: '2 SOL', testID: 'buy-size-250' },
] as const

const AUTO_QUOTE_DEBOUNCE_MS = 300
const QUOTE_STALENESS_MS = 30_000
const SOL_FEE_RESERVE = 0.005

const MAJOR_MINTS: ReadonlySet<string> = new Set([
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
  SAMPLE_MINTS.JUP,
])

const MAJOR_SYMBOLS: ReadonlySet<string> = new Set(['SOL', 'USDC', 'USDT', 'JUP'])

const PRICE_BUFFER_OPTIONS = [50, 100, 200] as const

function getDefaultPriceBufferBps(mint: string, symbol: string): number {
  if (MAJOR_MINTS.has(mint) || MAJOR_SYMBOLS.has(symbol.trim().toUpperCase())) {
    return 50
  }
  return 100
}

function formatPriceBufferPct(bps: number): string {
  const pct = bps / 100
  return Number.isInteger(pct) ? `${pct}%` : `${pct}%`
}

function computePresetSellAmount(balance: number, pct: number, isSol: boolean): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0
  if (isSol) {
    const maxSellable = Math.max(0, balance - SOL_FEE_RESERVE)
    return pct >= 1 ? maxSellable : Math.min(balance * pct, maxSellable)
  }
  return pct >= 1 ? balance : balance * pct
}

const SELL_SIZE_PRESETS = [
  { pct: 0.25, label: '25%', testID: 'sell-size-25' },
  { pct: 0.5, label: '50%', testID: 'sell-size-50' },
  { pct: 1, label: 'Max', testID: 'sell-size-100' },
] as const

const AUTO_TP_SIZE_PRESETS = [
  { pct: 0.25, label: '25%', testID: 'auto-tp-size-25' },
  { pct: 0.5, label: '50%', testID: 'auto-tp-size-50' },
  { pct: 1, label: 'Max', testID: 'auto-tp-size-100' },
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
  initialPositionUsd?: number | null
  initialSide?: PreTradeSide
  isOffline?: boolean
  onClose: () => void
}

function sanitizeGuardReason(reason: string): string {
  return reason
    .replace(/(\d+(?:\.\d+)?)\s*bps\b/gi, (_match, rawNum: string) => {
      const num = Number(rawNum)
      if (!Number.isFinite(num)) return ''
      return `${(num / 100).toFixed(2)}%`
    })
    .replace(/\bslippage\b/gi, 'price buffer')
}

function isFastPriceMoveError(error: unknown, message: string): boolean {
  if (error instanceof QuoteWorsenedError) return true
  return /price moved|0x1771|\b6001\b|slippage|wider price buffer/i.test(message)
}

function parsePositiveAtomicString(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return /^[1-9][0-9]*$/.test(trimmed) ? trimmed : null
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return String(Math.floor(raw))
  }
  return null
}

function computeMinimumReceiveUsd(
  guard: TradeGuardResponse | null,
  outputMint: string,
  outputLabel: SellOutputChoice,
  estimatedNetProceedsUsd: number | null,
): number | null {
  const quoteObj =
    guard?.quote && typeof guard.quote === 'object'
      ? (guard.quote as Record<string, unknown>)
      : null
  const thresholdAtomic = parsePositiveAtomicString(quoteObj?.otherAmountThreshold)
  if (!thresholdAtomic) return null
  const outDecimals = resolveTriggerTokenDecimals(outputMint)
  const minUnits = Number(BigInt(thresholdAtomic)) / 10 ** outDecimals
  if (!Number.isFinite(minUnits) || minUnits <= 0) return null
  if (outputLabel === 'USDC') return minUnits
  const outAtomic = parsePositiveAtomicString(quoteObj?.outAmount)
  if (!outAtomic || estimatedNetProceedsUsd === null || estimatedNetProceedsUsd <= 0) return null
  const outUnits = Number(BigInt(outAtomic)) / 10 ** outDecimals
  if (!Number.isFinite(outUnits) || outUnits <= 0) return null
  const minUsd = estimatedNetProceedsUsd * (minUnits / outUnits)
  return Number.isFinite(minUsd) && minUsd > 0 ? minUsd : null
}

/** Swap fee the quote itself reports (0 when it reports none); null when it cannot be priced. */
function computeQuoteFeeUsd(
  guard: TradeGuardResponse | null,
  outputMint: string,
  estimatedNetProceedsUsd: number | null,
): number | null {
  const quoteObj =
    guard?.quote && typeof guard.quote === 'object'
      ? (guard.quote as Record<string, unknown>)
      : null
  const platformFee = quoteObj?.platformFee
  if (!platformFee || typeof platformFee !== 'object') return 0
  const feeAtomic = parsePositiveAtomicString((platformFee as Record<string, unknown>).amount)
  if (!feeAtomic) return 0
  const outAtomic = parsePositiveAtomicString(quoteObj?.outAmount)
  if (!outAtomic || estimatedNetProceedsUsd === null || estimatedNetProceedsUsd <= 0) return null
  const feeUsd = estimatedNetProceedsUsd * (Number(BigInt(feeAtomic)) / Number(BigInt(outAtomic)))
  return Number.isFinite(feeUsd) ? feeUsd : null
}

function buildSwapSignCard(input: {
  guard: TradeGuardResponse | null
  fresh: boolean
  outputMint: string
  outputLabel: SellOutputChoice
  giveUsd: number | null
  netUsd: number | null
}): SignCardData {
  const { guard } = input
  const usable =
    input.fresh &&
    guard !== null &&
    guard.available &&
    guard.allowed &&
    guard.severity !== 'BLOCK'
  const feeUsd = usable ? computeQuoteFeeUsd(guard, input.outputMint, input.netUsd) : null
  return buildSignCard({
    kind: 'swap',
    hasFreshQuote: usable && feeUsd !== null,
    giveUsd: input.giveUsd,
    getUsd: input.netUsd,
    quoteFeeUsd: feeUsd,
    worstCaseUsd: computeMinimumReceiveUsd(guard, input.outputMint, input.outputLabel, input.netUsd),
  })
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
  initialPositionUsd?: number | null,
): string {
  if (
    typeof initialPositionUsd !== 'number' ||
    !Number.isFinite(initialPositionUsd) ||
    initialPositionUsd <= 0
  ) {
    return ''
  }
  if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) {
    return formatTokenQuantityInput(initialPositionUsd, tokenDecimals)
  }
  if (typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
    return formatTokenQuantityInput(initialPositionUsd / priceUsd, tokenDecimals)
  }
  return ''
}

function computeEffectiveUnitPriceUsd(
  guard: TradeGuardResponse | null,
  isInputStable: boolean,
  priceUsd?: number | null,
): number | null {
  if (isInputStable) {
    return 1
  }
  if (
    guard?.coingeckoPriceUsd !== null &&
    guard?.coingeckoPriceUsd !== undefined &&
    Number.isFinite(guard.coingeckoPriceUsd) &&
    guard.coingeckoPriceUsd > 0
  ) {
    return guard.coingeckoPriceUsd
  }
  if (typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
    return priceUsd
  }
  if (
    guard?.jupiterImpliedPriceUsd !== null &&
    guard?.jupiterImpliedPriceUsd !== undefined &&
    Number.isFinite(guard.jupiterImpliedPriceUsd) &&
    guard.jupiterImpliedPriceUsd > 0
  ) {
    return guard.jupiterImpliedPriceUsd
  }
  return null
}

function computeEstimatedNetProceedsUsd(params: {
  guard: TradeGuardResponse | null
  outputMint: string
  outputLabel: SellOutputChoice
  isInputStable: boolean
  sellDecimals: number
  enteredQuantity: number | null
  estimatedGrossUsd: number | null
}): number | null {
  const { guard, outputMint, outputLabel, isInputStable, sellDecimals, enteredQuantity, estimatedGrossUsd } =
    params
  if (!guard) {
    return null
  }
  const quoteObj =
    guard.quote && typeof guard.quote === 'object'
      ? (guard.quote as Record<string, unknown>)
      : null
  const outAtomic = parsePositiveAtomicString(quoteObj?.outAmount)
  const outDecimals = resolveTriggerTokenDecimals(outputMint)

  if (outAtomic) {
    const outUi = Number(BigInt(outAtomic)) / 10 ** outDecimals
    if (Number.isFinite(outUi) && outUi > 0) {
      if (outputLabel === 'USDC') {
        return outUi
      }
      let solPriceUsd: number | null = null
      if (isInputStable) {
        if (
          typeof guard.coingeckoPriceUsd === 'number' &&
          Number.isFinite(guard.coingeckoPriceUsd) &&
          guard.coingeckoPriceUsd > 0
        ) {
          solPriceUsd = guard.coingeckoPriceUsd
        } else if (
          typeof guard.jupiterImpliedPriceUsd === 'number' &&
          Number.isFinite(guard.jupiterImpliedPriceUsd) &&
          guard.jupiterImpliedPriceUsd > 0
        ) {
          solPriceUsd = guard.jupiterImpliedPriceUsd
        }
      } else {
        const inAtomic = parsePositiveAtomicString(quoteObj?.inAmount)
        const inUi = inAtomic
          ? Number(BigInt(inAtomic)) / 10 ** sellDecimals
          : enteredQuantity
        if (
          inUi !== null &&
          Number.isFinite(inUi) &&
          inUi > 0 &&
          typeof guard.jupiterImpliedPriceUsd === 'number' &&
          Number.isFinite(guard.jupiterImpliedPriceUsd) &&
          guard.jupiterImpliedPriceUsd > 0
        ) {
          solPriceUsd = (guard.jupiterImpliedPriceUsd * inUi) / outUi
        }
      }
      if (solPriceUsd !== null && Number.isFinite(solPriceUsd) && solPriceUsd > 0) {
        return outUi * solPriceUsd
      }
    }
  }

  if (enteredQuantity !== null) {
    let fallbackUsd: number | null = null
    if (isInputStable) {
      fallbackUsd = enteredQuantity
    } else if (
      typeof guard.jupiterImpliedPriceUsd === 'number' &&
      Number.isFinite(guard.jupiterImpliedPriceUsd) &&
      guard.jupiterImpliedPriceUsd > 0
    ) {
      fallbackUsd = enteredQuantity * guard.jupiterImpliedPriceUsd
    } else if (estimatedGrossUsd !== null) {
      fallbackUsd = estimatedGrossUsd
    }
    if (fallbackUsd !== null && outputLabel === 'USDC') {
      const thresholdAtomic = parsePositiveAtomicString(quoteObj?.otherAmountThreshold)
      if (thresholdAtomic) {
        const minUsd = Number(BigInt(thresholdAtomic)) / 10 ** outDecimals
        if (Number.isFinite(minUsd) && minUsd > fallbackUsd) {
          return minUsd
        }
      }
    }
    return fallbackUsd
  }

  return null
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

function stripOrderRentCopy(text: string): string {
  return text.replace(/order rent\s*(?:&|and)\s*/gi, '').replace(/\s{2,}/g, ' ').trim()
}

function formatSignError(
  error: unknown,
  targetMode: PreTradeMode,
  symbol: string,
  side: PreTradeSide = 'sell',
): { message: string; isInsufficientFunds: boolean } {
  if (isApiError(error)) {
    const cleanedApiMsg = stripOrderRentCopy(stripSolanaDecoderHint(error.message))
    const insufficient = isInsufficientFundsError(cleanedApiMsg)
    if (
      insufficient &&
      !/balance/i.test(cleanedApiMsg)
    ) {
      return {
        isInsufficientFunds: true,
        message:
          targetMode === 'auto_tp'
            ? `Not enough ${symbol} or SOL for network fees.`
            : side === 'buy'
              ? 'Insufficient balance to cover this buy and network fees.'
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
        targetMode === 'auto_tp'
          ? `Not enough ${symbol} or SOL for network fees.`
          : side === 'buy'
            ? 'Insufficient balance to cover this buy and network fees.'
            : `Insufficient ${symbol} or SOL balance to cover this sell and network fees.`,
    }
  }
  const cleaned = stripOrderRentCopy(stripSolanaDecoderHint(rawMessage))
  return {
    isInsufficientFunds: false,
    message: cleaned || "Didn't go through",
  }
}

export function PreTradeGuardSheet({
  visible,
  mint,
  symbol,
  riskScore: _riskScore,
  decimals,
  priceUsd,
  suggestedTargetUsd,
  initialPositionUsd,
  initialSide = 'sell',
  isOffline,
  onClose,
}: PreTradeGuardSheetProps) {
  const wallet = useTapCheckWallet()
  const sellDecimals = resolveTriggerTokenDecimals(mint, decimals)
  const makeGatedSigner = (card: SignCardData) => {
    let pending: SignCardData | null = card
    return createCardGatedSigner(wallet.signAndSendTransactionBytes, () => {
      const taken = pending
      pending = null
      return taken
    })
  }

  const [tradeSide, setTradeSide] = useState<PreTradeSide>(initialSide)
  const [mode, setMode] = useState<PreTradeMode>('mainnet_swap')
  const [sellOutputChoice, setSellOutputChoice] = useState<SellOutputChoice>(
    mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC',
  )
  const [amountInput, setAmountInput] = useState(() =>
    initialSide === 'buy'
      ? ''
      : computeDefaultSellAmountInput(mint, sellDecimals, priceUsd, initialPositionUsd),
  )
  const [targetPriceInput, setTargetPriceInput] = useState(() =>
    computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd),
  )
  const [amountDirty, setAmountDirty] = useState(false)
  const [targetDirty, setTargetDirty] = useState(false)
  const [expiryPreset, setExpiryPreset] = useState<TriggerOrderExpiryPreset>('7d')
  const [priceBufferBps, setPriceBufferBps] = useState(() =>
    getDefaultPriceBufferBps(mint, symbol),
  )
  const [priceBufferExpanded, setPriceBufferExpanded] = useState(false)
  const [showWiderBufferRetry, setShowWiderBufferRetry] = useState(false)
  const [tokenBalance, setTokenBalance] = useState<number | null>(null)
  const [payBalances, setPayBalances] = useState<{ USDC: number | null; SOL: number | null }>({
    USDC: null,
    SOL: null,
  })
  const [tokenBalanceLoading, setTokenBalanceLoading] = useState(false)
  const [quoteSizeNote, setQuoteSizeNote] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [signFailed, setSignFailed] = useState(false)

  const [guardResult, setGuardResult] = useState<TradeGuardResponse | null>(null)
  const [quoteFetchedAtMs, setQuoteFetchedAtMs] = useState<number | null>(null)
  const [staleQuoteAtMs, setStaleQuoteAtMs] = useState<number | null>(null)
  const [quoteFailed, setQuoteFailed] = useState(false)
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
  const quoteReqIdRef = useRef(0)
  const quoteAbortRef = useRef<AbortController | null>(null)
  const autoQuoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const amountDirtyRef = useRef(false)
  const balanceInitKeyRef = useRef<string | null>(null)
  const [openSession, setOpenSession] = useState(0)
  const swapInFlightRef = useRef(false)

  const walletAddress = wallet.account?.address
  const walletAddressKey = walletAddress ? String(walletAddress) : null
  const [prevAddressKey, setPrevAddressKey] = useState<string | null>(walletAddressKey)
  if (walletAddressKey !== prevAddressKey) {
    setPrevAddressKey(walletAddressKey)
    setTokenBalance(null)
    setPayBalances({ USDC: null, SOL: null })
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
  const [prevInitialPositionUsd, setPrevInitialPositionUsd] = useState<number | null | undefined>(
    initialPositionUsd,
  )
  const [prevSellDecimals, setPrevSellDecimals] = useState<number>(sellDecimals)

  const mintChanged = mint !== prevMintKey
  const reopened = visible && !prevVisible
  const closedNow = !visible && prevVisible

  if (mintChanged || reopened) {
    setOpenSession((prev) => prev + 1)
    setPrevMintKey(mint)
    setPrevVisible(visible)
    setPrevPriceUsd(priceUsd)
    setPrevSuggestedTargetUsd(suggestedTargetUsd)
    setPrevInitialPositionUsd(initialPositionUsd)
    setPrevSellDecimals(sellDecimals)
    setTradeSide(initialSide)
    if (initialSide === 'buy') {
      setMode('mainnet_swap')
    }
    setSellOutputChoice(mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC')
    setAmountInput(
      initialSide === 'buy'
        ? ''
        : computeDefaultSellAmountInput(mint, sellDecimals, priceUsd, initialPositionUsd),
    )
    setTargetPriceInput(computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd))
    setAmountDirty(false)
    setTargetDirty(false)
    setPriceBufferBps(getDefaultPriceBufferBps(mint, symbol))
    setPriceBufferExpanded(false)
    setShowWiderBufferRetry(false)
    if (mintChanged) {
      setTokenBalance(null)
      setPayBalances({ USDC: null, SOL: null })
    }
    setQuoteSizeNote(null)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setTriggerResult(null)
    setCancelResult(null)
    setErrorMessage(null)
    setSignFailed(false)
    setCancelledNotice(null)
  } else if (closedNow) {
    setPrevVisible(visible)
    setPriceBufferExpanded(false)
    setShowWiderBufferRetry(false)
    setQuoteSizeNote(null)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setTriggerResult(null)
    setCancelResult(null)
    setErrorMessage(null)
    setSignFailed(false)
    setCancelledNotice(null)
  } else {
    if (priceUsd !== prevPriceUsd) setPrevPriceUsd(priceUsd)
    if (suggestedTargetUsd !== prevSuggestedTargetUsd) {
      setPrevSuggestedTargetUsd(suggestedTargetUsd)
    }
    if (initialPositionUsd !== prevInitialPositionUsd) {
      setPrevInitialPositionUsd(initialPositionUsd)
    }
    if (sellDecimals !== prevSellDecimals) setPrevSellDecimals(sellDecimals)

    if (visible) {
      if (
        !targetDirty &&
        (priceUsd !== prevPriceUsd || suggestedTargetUsd !== prevSuggestedTargetUsd)
      ) {
        setTargetPriceInput(computeDefaultTargetPriceInput(priceUsd, suggestedTargetUsd))
      }
      if (
        !amountDirty &&
        typeof initialPositionUsd === 'number' &&
        Number.isFinite(initialPositionUsd) &&
        initialPositionUsd > 0 &&
        (sellDecimals !== prevSellDecimals || initialPositionUsd !== prevInitialPositionUsd)
      ) {
        setAmountInput(
          computeDefaultSellAmountInput(mint, sellDecimals, priceUsd, initialPositionUsd),
        )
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
  const quoteMint =
    outputLabel === 'SOL' && !isInputSol ? SAMPLE_MINTS.SOL : SAMPLE_MINTS.USDC
  const swapInputMint = tradeSide === 'buy' ? quoteMint : mint
  const swapOutputMint = tradeSide === 'buy' ? mint : quoteMint
  const swapInputDecimals =
    tradeSide === 'buy' ? resolveTriggerTokenDecimals(quoteMint) : sellDecimals
  const swapOutputDecimals =
    tradeSide === 'buy' ? sellDecimals : resolveTriggerTokenDecimals(quoteMint)
  const swapInputLabel = tradeSide === 'buy' ? outputLabel : symbol
  const outputMint = swapOutputMint

  useEffect(() => {
    amountDirtyRef.current = amountDirty
  }, [amountDirty])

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

        const solBal =
          typeof shield.solBalance === 'number' && Number.isFinite(shield.solBalance)
            ? shield.solBalance
            : null
        const items =
          shield.balances?.available && Array.isArray(shield.balances.items)
            ? shield.balances.items
            : []
        const usdcItem = items.find((entry) => entry.mint === SAMPLE_MINTS.USDC)
        const usdcBal =
          usdcItem && typeof usdcItem.amount === 'number' && Number.isFinite(usdcItem.amount)
            ? usdcItem.amount
            : null
        setPayBalances({ USDC: usdcBal, SOL: solBal })

        let matchedBalance: number | null = null
        if (mint === SAMPLE_MINTS.SOL) {
          matchedBalance = solBal
        } else {
          const item = items.find((entry) => entry.mint === mint)
          if (item && typeof item.amount === 'number' && Number.isFinite(item.amount)) {
            matchedBalance = item.amount
          }
        }
        setTokenBalance(matchedBalance)
        const hasInitialPosition =
          typeof initialPositionUsd === 'number' &&
          Number.isFinite(initialPositionUsd) &&
          initialPositionUsd > 0
        const initKey = `${openSession}:${mint}:${walletAddressKey}`
        if (
          tradeSide === 'sell' &&
          matchedBalance !== null &&
          matchedBalance > 0 &&
          !amountDirtyRef.current &&
          !hasInitialPosition &&
          balanceInitKeyRef.current !== initKey
        ) {
          balanceInitKeyRef.current = initKey
          const defaultSized = computePresetSellAmount(
            matchedBalance,
            0.5,
            mint === SAMPLE_MINTS.SOL,
          )
          if (defaultSized > 0) {
            setAmountInput(formatTokenQuantityInput(defaultSized, sellDecimals))
            setQuoteSizeNote(null)
          }
        }
      } catch {
        if (!cancelled && reqId === balanceReqIdRef.current) {
          setTokenBalance(null)
          setPayBalances({ USDC: null, SOL: null })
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
  }, [initialPositionUsd, mint, openSession, sellDecimals, tradeSide, visible, wallet.connected, walletAddressKey])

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

  const switchSide = (nextSide: PreTradeSide) => {
    if (nextSide === tradeSide) return
    setTradeSide(nextSide)
    if (nextSide === 'buy') {
      setMode('mainnet_swap')
    }
    amountDirtyRef.current = false
    setAmountDirty(false)
    setAmountInput(
      nextSide === 'buy'
        ? ''
        : computeDefaultSellAmountInput(mint, sellDecimals, priceUsd, initialPositionUsd),
    )
    setQuoteSizeNote(null)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setErrorMessage(null)
    setSignFailed(false)
    setCancelledNotice(null)
    setShowWiderBufferRetry(false)
  }

  const switchMode = (nextMode: PreTradeMode) => {
    setMode(nextMode)
    setErrorMessage(null)
    setSignFailed(false)
    setCancelledNotice(null)
  }

  const handleSelectOutputChoice = (nextOutput: SellOutputChoice) => {
    if (nextOutput === 'SOL' && isInputSol) return
    if (nextOutput === 'USDC' && isInputUsdc) return
    setSellOutputChoice(nextOutput)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setTriggerResult(null)
    setErrorMessage(null)
  }

  const handleApplyBuyPreset = (presetAmount: string) => {
    amountDirtyRef.current = true
    setAmountDirty(true)
    setErrorMessage(null)
    setShowWiderBufferRetry(false)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setQuoteSizeNote(null)
    setAmountInput(presetAmount)
  }

  const handleApplySellPreset = (pct: number) => {
    amountDirtyRef.current = true
    setAmountDirty(true)
    setErrorMessage(null)
    setShowWiderBufferRetry(false)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setTriggerResult(null)

    if (tokenBalance !== null && tokenBalance > 0) {
      const sized = computePresetSellAmount(tokenBalance, pct, isInputSol)
      if (sized <= 0) {
        setAmountInput('')
        setQuoteSizeNote('Need ~0.005 SOL left in your wallet for network fees.')
        return
      }
      setAmountInput(formatTokenQuantityInput(sized, sellDecimals))
      setQuoteSizeNote(
        isInputSol && pct >= 1 ? 'Reserved 0.005 SOL for network fees.' : null,
      )
      return
    }

    setQuoteSizeNote(
      wallet.connected
        ? `No ${symbol} balance found — enter an amount to quote.`
        : 'Connect wallet for balance sizing or enter an amount.',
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
        } else {
          if (mode === 'auto_tp') switchMode('mainnet_swap')
        }
      }
    })

  const handleClose = () => {
    if (autoQuoteTimerRef.current) {
      clearTimeout(autoQuoteTimerRef.current)
      autoQuoteTimerRef.current = null
    }
    quoteAbortRef.current?.abort()
    quoteAbortRef.current = null
    quoteReqIdRef.current += 1
    setCancelledNotice(null)
    setErrorMessage(null)
    setSignFailed(false)
    setGuardResult(null)
    setQuoteFetchedAtMs(null)
    setStaleQuoteAtMs(null)
    setOverrideWarn(false)
    setSwapResult(null)
    setTriggerResult(null)
    setCancelResult(null)
    setQuoteSizeNote(null)
    onClose()
  }

  const amountAtomic = useMemo(
    () => parseTokenAmountToAtomic(amountInput, swapInputDecimals),
    [amountInput, swapInputDecimals],
  )

  const deviceOffline =
    Boolean(isOffline) || (typeof navigator !== 'undefined' && navigator.onLine === false)

  const runTradeGuardQuote = useCallback(
    async (
      opts: { silentError?: boolean; overrideSlippageBps?: number } = {},
    ): Promise<TradeGuardResponse | null> => {
      if (autoQuoteTimerRef.current) {
        clearTimeout(autoQuoteTimerRef.current)
        autoQuoteTimerRef.current = null
      }
      if (!amountAtomic) {
        if (!opts.silentError) {
          setErrorMessage(`Enter a valid ${swapInputLabel} amount greater than 0.`)
        }
        return null
      }

      quoteAbortRef.current?.abort()
      const controller = new AbortController()
      quoteAbortRef.current = controller
      const reqId = ++quoteReqIdRef.current

      setQuoteLoading(true)
      setQuoteFailed(false)
      setOverrideWarn(false)
      if (!opts.silentError) {
        setErrorMessage(null)
        setCancelledNotice(null)
      }

      try {
        const guard = await precheckTradeGuard(
          {
            inputMint: swapInputMint,
            outputMint: swapOutputMint,
            amountAtomic,
            slippageBps: opts.overrideSlippageBps ?? priceBufferBps,
          },
          apiClient,
          { signal: controller.signal },
        )
        if (controller.signal.aborted || reqId !== quoteReqIdRef.current) {
          return null
        }
        if (!guard) {
          return null
        }
        setGuardResult(guard)
        setQuoteFetchedAtMs(Date.now())
        setStaleQuoteAtMs(null)
        setErrorMessage(null)
        return guard
      } catch (err) {
        if (
          controller.signal.aborted ||
          reqId !== quoteReqIdRef.current ||
          (isApiError(err) && err.code === 'REQUEST_CANCELLED')
        ) {
          return null
        }
        setGuardResult(null)
        setQuoteFetchedAtMs(null)
        setStaleQuoteAtMs(null)
        setQuoteFailed(true)
        return null
      } finally {
        if (quoteAbortRef.current === controller) {
          quoteAbortRef.current = null
        }
        if (reqId === quoteReqIdRef.current) {
          setQuoteLoading(false)
        }
      }
    },
    [amountAtomic, priceBufferBps, swapInputLabel, swapInputMint, swapOutputMint],
  )

  useEffect(() => {
    if (!visible || !guardResult || quoteFetchedAtMs === null) {
      return
    }
    const fetchedAt = quoteFetchedAtMs
    const remainingMs = Math.max(0, QUOTE_STALENESS_MS - (Date.now() - fetchedAt))
    const timer = setTimeout(() => {
      setStaleQuoteAtMs(fetchedAt)
    }, remainingMs)
    return () => {
      clearTimeout(timer)
    }
  }, [guardResult, quoteFetchedAtMs, visible])

  useEffect(() => {
    if (!visible || mode !== 'mainnet_swap' || deviceOffline || !amountAtomic || swapInFlightRef.current) {
      return
    }
    const timer = setTimeout(() => {
      autoQuoteTimerRef.current = null
      if (swapInFlightRef.current) return
      void runTradeGuardQuote({ silentError: true })
    }, AUTO_QUOTE_DEBOUNCE_MS)
    autoQuoteTimerRef.current = timer

    return () => {
      clearTimeout(timer)
      if (autoQuoteTimerRef.current === timer) {
        autoQuoteTimerRef.current = null
      }
      if (!swapInFlightRef.current) {
        quoteAbortRef.current?.abort()
        quoteAbortRef.current = null
        quoteReqIdRef.current += 1
      }
    }
  }, [amountAtomic, deviceOffline, mode, runTradeGuardQuote, swapInputMint, swapOutputMint, visible])

  const enteredQuantity = useMemo(() => {
    const cleaned = amountInput.trim().replace(/,/g, '')
    if (!cleaned) return null
    const parsed = Number(cleaned)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }, [amountInput])

  const isInputStable =
    tradeSide === 'buy'
      ? outputLabel === 'USDC'
      : mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT

  const effectiveUnitPriceUsd = useMemo(
    () =>
      tradeSide === 'buy'
        ? computeEffectiveUnitPriceUsd(guardResult, isInputStable, outputLabel === 'USDC' ? 1 : null)
        : computeEffectiveUnitPriceUsd(guardResult, isInputStable, priceUsd),
    [guardResult, isInputStable, outputLabel, priceUsd, tradeSide],
  )

  const estimatedGrossUsd =
    enteredQuantity !== null && effectiveUnitPriceUsd !== null
      ? enteredQuantity * effectiveUnitPriceUsd
      : null

  const estimatedBuyTokens = useMemo(() => {
    if (tradeSide !== 'buy' || !guardResult?.quote || typeof guardResult.quote !== 'object') {
      return null
    }
    const outAtomic = parsePositiveAtomicString(
      (guardResult.quote as Record<string, unknown>).outAmount,
    )
    if (!outAtomic) return null
    const outUi = Number(BigInt(outAtomic)) / 10 ** swapOutputDecimals
    return Number.isFinite(outUi) && outUi > 0 ? outUi : null
  }, [guardResult, swapOutputDecimals, tradeSide])

  const estimatedNetProceedsUsd = useMemo(() => {
    if (tradeSide === 'buy') {
      if (estimatedBuyTokens !== null && typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
        return estimatedBuyTokens * priceUsd
      }
      return estimatedGrossUsd
    }
    return computeEstimatedNetProceedsUsd({
      guard: guardResult,
      outputMint: swapOutputMint,
      outputLabel,
      isInputStable,
      sellDecimals,
      enteredQuantity,
      estimatedGrossUsd,
    })
  }, [
    enteredQuantity,
    estimatedBuyTokens,
    estimatedGrossUsd,
    guardResult,
    isInputStable,
    outputLabel,
    priceUsd,
    sellDecimals,
    swapOutputMint,
    tradeSide,
  ])

  const handleConnect = async () => {
    setBusy(true)
    setErrorMessage(null)
    setCancelledNotice(null)
    try {
      await wallet.connect()
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Wallet connection cancelled.')
      } else {
        setErrorMessage(formatSignError(err, mode, symbol, tradeSide).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const buildSwapCard = (fresh: boolean): SignCardData =>
    buildSwapSignCard({
      guard: guardResult,
      fresh,
      outputMint: swapOutputMint,
      outputLabel: tradeSide === 'buy' ? 'USDC' : outputLabel,
      giveUsd: estimatedGrossUsd,
      netUsd: estimatedNetProceedsUsd,
    })

  const handleRunGuardCheck = async () => {
    setSignFailed(false)
    setShowWiderBufferRetry(false)
    await runTradeGuardQuote({ silentError: false })
  }

  const handleExecuteMainnetSwap = async (opts?: {
    overrideSlippageBps?: number
    forceRefresh?: boolean
    ignoreReviewedFloor?: boolean
  }) => {
    if (!wallet.account) {
      await handleConnect()
      return
    }
    if (!amountAtomic) {
      setErrorMessage(`Enter a valid ${symbol} amount greater than 0.`)
      return
    }

    const effectiveSlippageBps = opts?.overrideSlippageBps ?? priceBufferBps
    const reviewedQuoteObj =
      guardResult?.quote && typeof guardResult.quote === 'object'
        ? (guardResult.quote as Record<string, unknown>)
        : null
    const reviewedMinOutAtomic = parsePositiveAtomicString(reviewedQuoteObj?.otherAmountThreshold)

    const quoteStale = Boolean(
      guardResult && quoteFetchedAtMs !== null && staleQuoteAtMs === quoteFetchedAtMs,
    )
    const isQuoteStale =
      quoteStale ||
      !guardResult ||
      quoteFetchedAtMs === null ||
      Date.now() - quoteFetchedAtMs > QUOTE_STALENESS_MS

    swapInFlightRef.current = true
    setBusy(true)
    setErrorMessage(null)
    setSignFailed(false)
    setCancelledNotice(null)
    setShowWiderBufferRetry(false)
    setSwapResult(null)

    try {
      let activeGuard = guardResult
      let activeMinOutAtomic = reviewedMinOutAtomic

      if (isQuoteStale || opts?.forceRefresh) {
        const freshGuard = await runTradeGuardQuote({
          silentError: false,
          overrideSlippageBps: effectiveSlippageBps,
        })
        if (!freshGuard) {
          return
        }
        if (!freshGuard.available || freshGuard.severity === 'BLOCK' || !freshGuard.allowed) {
          setErrorMessage(
            sanitizeGuardReason(
              freshGuard.reasons[0] ?? 'Price cost is over 3% — blocked to protect your funds.',
            ),
          )
          return
        }
        if (freshGuard.severity === 'WARN' && !overrideWarn) {
          setErrorMessage(
            'Quote refreshed with a high price cost warning. Check the box to continue.',
          )
          return
        }
        const freshQuoteObj =
          freshGuard.quote && typeof freshGuard.quote === 'object'
            ? (freshGuard.quote as Record<string, unknown>)
            : null
        const freshOutAmountAtomic = parsePositiveAtomicString(freshQuoteObj?.outAmount)
        const freshMinOutAtomic = parsePositiveAtomicString(freshQuoteObj?.otherAmountThreshold)

        if (reviewedMinOutAtomic && !opts?.ignoreReviewedFloor) {
          if (!freshOutAmountAtomic || BigInt(freshOutAmountAtomic) < BigInt(reviewedMinOutAtomic)) {
            setShowWiderBufferRetry(true)
            setErrorMessage(
              'Price moved lower than the quote you reviewed. Review the updated quote and tap sell again.',
            )
            return
          }
        }
        activeGuard = freshGuard
        activeMinOutAtomic = freshMinOutAtomic ?? reviewedMinOutAtomic
      }

      const activeUnitPrice =
        tradeSide === 'buy'
          ? computeEffectiveUnitPriceUsd(activeGuard, isInputStable, outputLabel === 'USDC' ? 1 : null)
          : computeEffectiveUnitPriceUsd(activeGuard, isInputStable, priceUsd)
      const activeGrossUsd =
        enteredQuantity !== null && activeUnitPrice !== null
          ? enteredQuantity * activeUnitPrice
          : null
      const activeNetUsd =
        tradeSide === 'buy'
          ? activeGrossUsd
          : computeEstimatedNetProceedsUsd({
              guard: activeGuard,
              outputMint: swapOutputMint,
              outputLabel,
              isInputStable,
              sellDecimals,
              enteredQuantity,
              estimatedGrossUsd: activeGrossUsd,
            })
      const card = buildSwapSignCard({
        guard: activeGuard,
        fresh: true,
        outputMint: swapOutputMint,
        outputLabel: tradeSide === 'buy' ? 'USDC' : outputLabel,
        giveUsd: activeGrossUsd,
        netUsd: activeNetUsd,
      })
      if (!card.ready) {
        setErrorMessage(CANT_CHECK)
        return
      }

      if (wallet.cluster !== 'mainnet-beta') {
        wallet.setCluster('mainnet-beta')
      }
      const pinnedMinOut = opts?.ignoreReviewedFloor
        ? activeMinOutAtomic
        : reviewedMinOutAtomic ?? activeMinOutAtomic
      const res = await executeMainnetSafeSwap({
        userPublicKey: String(wallet.account.address),
        inputMint: swapInputMint,
        outputMint: swapOutputMint,
        amountAtomic,
        inputSymbol: swapInputLabel,
        slippageBps: effectiveSlippageBps,
        overrideWarn,
        pinnedMinOutAmountAtomic: pinnedMinOut ?? undefined,
        signAndSendTransactionBytes: makeGatedSigner(card),
        api: apiClient,
      })
      setGuardResult(res.guard)
      setQuoteFetchedAtMs(Date.now())
      setStaleQuoteAtMs(null)
      setShowWiderBufferRetry(false)
      setSwapResult(res)
      void triggerSuccessHaptic()
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice(
          tradeSide === 'buy' ? 'Buy cancelled. No funds moved.' : 'Sell cancelled. No funds moved.',
        )
      } else if (err instanceof QuoteWorsenedError) {
        if (err.latestGuard) {
          setGuardResult(err.latestGuard)
          setQuoteFetchedAtMs(Date.now())
          setStaleQuoteAtMs(null)
        }
        setShowWiderBufferRetry(true)
        setErrorMessage(err.message)
      } else if (isApiError(err) && err.guard) {
        setGuardResult(err.guard)
        setQuoteFetchedAtMs(Date.now())
        setStaleQuoteAtMs(null)
        const formatted = sanitizeGuardReason(stripSolanaDecoderHint(err.message))
        if (isFastPriceMoveError(err, formatted)) {
          setShowWiderBufferRetry(true)
        }
        setErrorMessage(formatted)
      } else {
        setSignFailed(true)
        const formatted = formatSignError(err, 'mainnet_swap', symbol, tradeSide).message
        if (isFastPriceMoveError(err, formatted)) {
          setShowWiderBufferRetry(true)
        }
        setErrorMessage(formatted)
      }
    } finally {
      swapInFlightRef.current = false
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

  const estimatedAutoTpProceedsUsd =
    enteredQuantity !== null && parsedTargetPriceUsd !== null
      ? enteredQuantity * parsedTargetPriceUsd
      : null

  const canSubmitAutoTp =
    Boolean(wallet.account) &&
    Boolean(amountAtomic) &&
    parsedTargetPriceUsd !== null &&
    !isTargetBelowOrEqualSpot &&
    !busy

  const buildLimitCard = (): SignCardData =>
    buildSignCard({
      kind: 'limit',
      hasFreshQuote: autoTpSpotUsd !== null,
      giveUsd:
        enteredQuantity !== null && autoTpSpotUsd !== null ? enteredQuantity * autoTpSpotUsd : null,
      getUsd: estimatedAutoTpProceedsUsd,
      worstCaseUsd: estimatedAutoTpProceedsUsd,
    })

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
        `Target must be above current price (${formatDisplayPriceUsd(autoTpSpotUsd)}).`,
      )
      return
    }

    const limitCard = buildLimitCard()
    if (!limitCard.ready) {
      setErrorMessage(CANT_CHECK)
      return
    }

    setBusy(true)
    setErrorMessage(null)
    setSignFailed(false)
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
        signAndSendTransactionBytes: makeGatedSigner(limitCard),
      })
      setTriggerResult(res)
      if (res.confirmationStatus === 'confirmed') {
        void triggerSuccessHaptic()
      }
      void refreshActiveTriggerOrders(String(wallet.account.address))
    } catch (err) {
      if (isWalletCancelledError(err)) {
        setCancelledNotice('Auto-Sell cancelled. No funds moved.')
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
        signAndSendTransactionBytes: makeGatedSigner(buildCancelSignCard()),
      })
      setCancelResult(res)
      if (res.confirmationStatus === 'confirmed') {
        void triggerSuccessHaptic()
      }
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

  const guardSeverity = guardResult?.severity ?? null
  const isBlocked = Boolean(
    guardResult &&
      (!guardResult.available || guardResult.severity === 'BLOCK' || !guardResult.allowed),
  )
  const needsWarnOverride = guardSeverity === 'WARN' && !overrideWarn
  const quoteStale = Boolean(
    guardResult && quoteFetchedAtMs !== null && staleQuoteAtMs === quoteFetchedAtMs,
  )
  const hasFreshQuote = Boolean(guardResult) && !quoteStale && !errorMessage
  const canSubmitSwap = !wallet.account
    ? !busy
    : Boolean(guardResult) && !isBlocked && !needsWarnOverride && !busy

  const jupiterSwapUrl = `https://jup.ag/swap/${encodeURIComponent(swapInputMint)}-${encodeURIComponent(swapOutputMint)}`
  const hasErrorOrWarningState = Boolean(
    errorMessage ||
      quoteFailed ||
      isBlocked ||
      guardSeverity === 'WARN' ||
      (mode === 'auto_tp' && isTargetBelowOrEqualSpot),
  )

  const swapCard = buildSwapCard(!quoteStale)
  const limitCard = buildLimitCard()

  const guardPalette =
    guardSeverity === 'BLOCK'
      ? getRiskPalette('DANGER')
      : guardSeverity === 'WARN'
        ? getRiskPalette('WARN')
        : getRiskPalette('SAFE')

  const guardStatusLabel =
    isBlocked || guardSeverity === 'BLOCK'
      ? 'Blocked — cost over 3%'
      : guardSeverity === 'WARN'
        ? 'High price cost'
        : 'Good price'

  const outputDisplayLabel = outputLabel === 'USDC' ? 'Dollars (USDC)' : 'SOL'

  const sheetTitle =
    mode === 'auto_tp'
      ? `Auto-Sell · ${symbol}`
      : tradeSide === 'buy'
        ? `Buy ${symbol}`
        : `Sell ${symbol}`

  const sheetSubtitle =
    mode === 'auto_tp'
      ? `Auto-Sell · ${outputDisplayLabel}`
      : tradeSide === 'buy'
        ? `Pay with ${outputDisplayLabel}`
        : outputDisplayLabel

  const autoSellHoldQty = amountInput.trim() || '0'
  const autoSellPreviewLine =
    estimatedAutoTpProceedsUsd !== null
      ? `Holds ${autoSellHoldQty} ${symbol} in this sell order until it fills or you cancel → ~${formatUsd(estimatedAutoTpProceedsUsd)}`
      : `Holds ${autoSellHoldQty} ${symbol} in this sell order until it fills or you cancel`

  const estCostPct = useMemo(() => {
    if (!guardResult) return null
    const impact =
      guardResult.priceImpactPct !== null && Number.isFinite(guardResult.priceImpactPct)
        ? Math.abs(guardResult.priceImpactPct)
        : null
    const spreadPct =
      guardResult.deviationBps !== null && Number.isFinite(guardResult.deviationBps)
        ? Math.abs(guardResult.deviationBps) / 100
        : null
    if (impact !== null && spreadPct !== null) {
      return Math.max(impact, spreadPct)
    }
    return impact ?? spreadPct
  }, [guardResult])

  const estCostUsd =
    estCostPct !== null && estimatedGrossUsd !== null
      ? (estCostPct / 100) * estimatedGrossUsd
      : null

  const isHighCostOver3Pct = Boolean(
    (estCostPct !== null && estCostPct > 3) || isBlocked,
  )

  const priceCostLine = (() => {
    if (!guardResult) return ''
    const parts: string[] = []
    if (guardResult.priceImpactPct !== null && Number.isFinite(guardResult.priceImpactPct)) {
      parts.push(`Price cost ${guardResult.priceImpactPct.toFixed(2)}%`)
    }
    if (guardResult.deviationBps !== null && Number.isFinite(guardResult.deviationBps)) {
      parts.push(`vs market ${(guardResult.deviationBps / 100).toFixed(2)}%`)
    }
    return parts.length > 0 ? parts.join(' · ') : 'Price cost --'
  })()

  const activeBuyPresets = outputLabel === 'SOL' ? BUY_SOL_PRESETS : BUY_USDC_PRESETS
  const activePayBalance = outputLabel === 'SOL' ? payBalances.SOL : payBalances.USDC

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
      <View testID="pretrade-side-toggle" style={styles.outputPills}>
        <GlassPill
          testID="pretrade-side-buy"
          tone={tradeSide === 'buy' ? 'safe' : 'neutral'}
          active={tradeSide === 'buy'}
          disabled={busy}
          onPress={() => switchSide('buy')}
          style={styles.sideTogglePill}
        >
          <Text
            style={
              tradeSide === 'buy'
                ? [styles.accentToggleText, { color: SUNLIT_COLORS.safeFg }]
                : styles.secondaryBtnText
            }
          >
            Buy
          </Text>
        </GlassPill>
        <GlassPill
          testID="pretrade-side-sell"
          tone={tradeSide === 'sell' ? 'accent' : 'neutral'}
          active={tradeSide === 'sell'}
          disabled={busy}
          onPress={() => switchSide('sell')}
          style={styles.sideTogglePill}
        >
          <Text
            style={
              tradeSide === 'sell' ? styles.accentToggleText : styles.secondaryBtnText
            }
          >
            Sell
          </Text>
        </GlassPill>
      </View>

      {tradeSide === 'sell' ? (
        <LiquidSegmentedControl
          testID="pretrade-mode-segmented"
          accessibilityLabel="Choose sell mode"
          options={PRETRADE_MODE_OPTIONS}
          value={mode}
          onChange={switchMode}
          outerRadius={20}
          height={40}
        />
      ) : null}

      <GestureDetector gesture={subTabPanGesture}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollBody}
        >
          {!wallet.connected ? (
            <GlassCard style={styles.connectBox}>
              <Text style={styles.connectTitle}>Connect Wallet</Text>
              <Text style={styles.connectHint}>
                Connect your Solana wallet to sign.
              </Text>
              <GlassPill
                testID="sheet-connect-wallet"
                tone="accent"
                active
                disabled={busy}
                onPress={() => void handleConnect()}
                style={styles.fullPill}
              >
                <Text style={styles.accentBtnText}>Connect Wallet</Text>
              </GlassPill>
            </GlassCard>
          ) : (
            <View style={styles.walletPill}>
              <Text style={styles.walletPillText}>
                Connected: {shortenAddress(String(wallet.account?.address ?? ''))}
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
              {signFailed && errorMessage !== "Didn't go through" ? (
                <Text testID="sign-failed-title" style={styles.errorText}>
                  Didn&apos;t go through
                </Text>
              ) : null}
              <Text selectable style={styles.errorText}>
                {errorMessage}
              </Text>
              {showWiderBufferRetry && mode === 'mainnet_swap' ? (
                <GlassPill
                  testID="retry-wider-buffer-btn"
                  tone="warn"
                  active
                  disabled={busy}
                  onPress={() => {
                    setPriceBufferBps(200)
                    setShowWiderBufferRetry(false)
                    setErrorMessage(null)
                    if (wallet.account) {
                      void handleExecuteMainnetSwap({
                        overrideSlippageBps: 200,
                        forceRefresh: true,
                        ignoreReviewedFloor: true,
                      })
                    } else {
                      void runTradeGuardQuote({ silentError: false, overrideSlippageBps: 200 })
                    }
                  }}
                  style={styles.fullPill}
                >
                  <Text style={styles.warnBtnText}>
                    Retry with wider price buffer (2%)
                  </Text>
                </GlassPill>
              ) : null}
            </View>
          ) : null}

          {mode === 'auto_tp' ? (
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
                      Dollars (USDC)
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
                  const presetAmount =
                    tokenBalance !== null && tokenBalance > 0
                      ? computePresetSellAmount(tokenBalance, preset.pct, isInputSol)
                      : null
                  const presetMatches =
                    presetAmount !== null &&
                    presetAmount > 0 &&
                    amountInput.trim() ===
                      formatTokenQuantityInput(presetAmount, sellDecimals)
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
                    amountDirtyRef.current = true
                    setAmountDirty(true)
                    setAmountInput(val)
                    setQuoteSizeNote(null)
                    setTriggerResult(null)
                    setErrorMessage(null)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              <View style={styles.balanceRow}>
                <Text style={styles.inputLabel}>Target Price (USD)</Text>
                {autoTpSpotUsd !== null ? (
                  <Text style={styles.balanceHintText}>
                    Now: {formatDisplayPriceUsd(autoTpSpotUsd)}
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
                <Text style={styles.inputLabel}>Sell at ($)</Text>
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
                    Target must be above current price ({formatDisplayPriceUsd(autoTpSpotUsd)}).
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
                  {autoSellPreviewLine}
                </Text>
                <Text testID="auto-tp-estimated-proceeds" style={styles.previewLineSecondary}>
                  Cancel anytime to return your coins
                </Text>
              </View>

              <SignCard card={limitCard} />

              <GlassPill
                testID="create-auto-tp-button"
                tone="accent"
                active
                disabled={!canSubmitAutoTp}
                onPress={() => void handleCreateAutoTpOrder()}
                style={styles.fullPill}
              >
                <Text style={styles.accentBtnText}>
                  {busy ? 'Signing Auto-Sell...' : `Set Auto-Sell for ${symbol}`}
                </Text>
              </GlassPill>

              {triggerResult ? (
                <View
                  testID={
                    triggerResult.confirmationStatus === 'pending'
                      ? 'auto-tp-pending'
                      : 'auto-tp-success'
                  }
                  style={
                    triggerResult.confirmationStatus === 'pending'
                      ? styles.noticeBanner
                      : styles.successBox
                  }
                >
                  <Text
                    style={
                      triggerResult.confirmationStatus === 'pending'
                        ? styles.noticeText
                        : styles.successTitle
                    }
                  >
                    {triggerResult.confirmationStatus === 'pending'
                      ? (triggerResult.statusMessage ?? 'Submitted — verify on Solscan')
                      : 'Auto-Sell Order Active'}
                  </Text>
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
                <View
                  testID={
                    cancelResult.confirmationStatus === 'pending'
                      ? 'auto-tp-cancel-pending'
                      : 'auto-tp-cancel-success'
                  }
                  style={
                    cancelResult.confirmationStatus === 'pending'
                      ? styles.noticeBanner
                      : styles.successBox
                  }
                >
                  <Text
                    style={
                      cancelResult.confirmationStatus === 'pending'
                        ? styles.noticeText
                        : styles.successTitle
                    }
                  >
                    {cancelResult.confirmationStatus === 'pending'
                      ? (cancelResult.statusMessage ?? 'Submitted — verify on Solscan')
                      : 'Auto-Sell Cancelled'}
                  </Text>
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
                    <Text style={styles.openOrdersTitle}>Active Auto-Sell Orders</Text>
                    {activeOrdersLoading ? (
                      <Text style={styles.balanceHintText}>Loading...</Text>
                    ) : null}
                  </View>

                  {activeOrdersNote ? (
                    <Text style={styles.quoteNoteText}>{activeOrdersNote}</Text>
                  ) : activeOrders.length === 0 && !activeOrdersLoading ? (
                    <Text style={styles.quoteNoteText}>
                      No active auto-sell orders for this wallet.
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
                <Text style={styles.inputLabel}>
                  {tradeSide === 'buy' ? 'Pay with' : 'Receive'}
                </Text>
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
                      Dollars (USDC)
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
                  {tradeSide === 'buy'
                    ? wallet.connected
                      ? tokenBalanceLoading
                        ? 'Checking balance...'
                        : activePayBalance !== null
                          ? `Available: ${formatTokenQuantityInput(activePayBalance, swapInputDecimals)} ${outputLabel}`
                          : `Enter amount (${outputDisplayLabel})`
                      : `Amount (${outputDisplayLabel})`
                    : wallet.connected
                      ? tokenBalanceLoading
                        ? 'Checking balance...'
                        : tokenBalance !== null
                          ? `Balance: ${formatTokenQuantityInput(tokenBalance, sellDecimals)} ${symbol}${typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0 ? ` (~${formatUsd(tokenBalance * priceUsd)})` : ''}`
                          : `Balance unavailable (${symbol})`
                      : `Amount (${symbol})`}
                </Text>
              </View>

              {tradeSide === 'buy' ? (
                <View style={styles.sizePresetRow}>
                  {activeBuyPresets.map((preset) => {
                    const presetMatches = amountInput.trim() === preset.amount
                    return (
                      <GlassPill
                        key={preset.testID}
                        testID={preset.testID}
                        tone={presetMatches ? 'accent' : 'neutral'}
                        active={presetMatches}
                        disabled={busy}
                        onPress={() => handleApplyBuyPreset(preset.amount)}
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
              ) : (
                <View style={styles.sizePresetRow}>
                  {SELL_SIZE_PRESETS.map((preset) => {
                    const presetAmount =
                      tokenBalance !== null && tokenBalance > 0
                        ? computePresetSellAmount(tokenBalance, preset.pct, isInputSol)
                        : null
                    const presetMatches =
                      presetAmount !== null &&
                      presetAmount > 0 &&
                      amountInput.trim() ===
                        formatTokenQuantityInput(presetAmount, sellDecimals)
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
              )}

              {quoteSizeNote ? (
                <Text style={styles.quoteNoteText}>{quoteSizeNote}</Text>
              ) : null}

              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>
                  {tradeSide === 'buy' ? `Pay (${outputLabel})` : `Sell (${symbol})`}
                </Text>
                <TextInput
                  testID="swap-amount-input"
                  value={amountInput}
                  onChangeText={(val) => {
                    amountDirtyRef.current = true
                    setAmountDirty(true)
                    setAmountInput(val)
                    setQuoteSizeNote(null)
                    setShowWiderBufferRetry(false)
                    setGuardResult(null)
                    setQuoteFetchedAtMs(null)
                    setStaleQuoteAtMs(null)
                    setOverrideWarn(false)
                  }}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.amountInput}
                />
              </View>

              <SpringPressable
                accessibilityRole="button"
                accessibilityState={{ expanded: priceBufferExpanded }}
                testID="price-buffer-toggle"
                onPress={() => setPriceBufferExpanded((prev) => !prev)}
                style={styles.bufferToggleRow}
              >
                <Text style={styles.bufferToggleText}>
                  {`Price buffer: ${formatPriceBufferPct(priceBufferBps)}`}
                </Text>
                <Text style={styles.bufferToggleChevron}>
                  {priceBufferExpanded ? 'Hide' : 'Adjust'}
                </Text>
              </SpringPressable>

              {priceBufferExpanded ? (
                <View testID="price-buffer-options" style={styles.sizePresetRow}>
                  {PRICE_BUFFER_OPTIONS.map((bps) => {
                    const active = priceBufferBps === bps
                    return (
                      <GlassPill
                        key={bps}
                        testID={`price-buffer-${bps}`}
                        tone={active ? 'accent' : 'neutral'}
                        active={active}
                        disabled={busy}
                        onPress={() => {
                          setPriceBufferBps(bps)
                          setPriceBufferExpanded(false)
                          setShowWiderBufferRetry(false)
                          setGuardResult(null)
                          setQuoteFetchedAtMs(null)
                          setStaleQuoteAtMs(null)
                          setOverrideWarn(false)
                        }}
                        style={styles.sizePresetPill}
                      >
                        <Text
                          style={[
                            styles.sizePresetText,
                            active ? styles.sizePresetTextActive : undefined,
                          ]}
                        >
                          {formatPriceBufferPct(bps)}
                        </Text>
                      </GlassPill>
                    )
                  })}
                </View>
              ) : null}

              {quoteFailed ? (
                <Text testID="quote-unavailable" style={styles.estimatedUsdText}>
                  {CANT_CHECK}
                </Text>
              ) : quoteStale || estimatedNetProceedsUsd !== null ? null : (
                <Text testID="sell-estimated-usd" style={styles.estimatedUsdText}>
                  {tradeSide === 'buy'
                    ? estimatedGrossUsd !== null
                      ? `Buying ~${formatUsd(estimatedGrossUsd)} of ${symbol}`
                      : `Enter ${outputDisplayLabel} amount to buy ${symbol}.`
                    : estimatedGrossUsd !== null
                      ? `Selling ~${formatUsd(estimatedGrossUsd)} → ${outputDisplayLabel}`
                      : `Enter ${symbol} amount to quote ${outputDisplayLabel}.`}
                </Text>
              )}

              {!hasFreshQuote ? (
                <GlassPill
                  testID="run-trade-guard-button"
                  tone="neutral"
                  disabled={busy || quoteLoading}
                  onPress={() => void handleRunGuardCheck()}
                  style={styles.fullPill}
                >
                  <Text style={styles.secondaryBtnText}>
                    {quoteLoading
                      ? guardResult
                        ? 'Refreshing...'
                        : 'Quoting...'
                      : quoteFailed
                        ? 'Retry'
                        : guardResult
                          ? 'Refresh'
                          : 'Get Quote'}
                  </Text>
                </GlassPill>
              ) : null}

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
                        {guardStatusLabel}
                      </Text>
                    </View>
                    {quoteStale ? (
                      <View testID="old-data-chip" style={styles.noticeBanner}>
                        <Text style={styles.noticeText}>Old data</Text>
                      </View>
                    ) : (
                      <Text style={styles.guardMetric}>
                        {priceCostLine}
                      </Text>
                    )}
                  </View>
                  {tradeSide === 'buy' && estimatedBuyTokens !== null && !quoteStale ? (
                    <Text testID="trade-guard-net-proceeds" style={styles.guardProceedsText}>
                      {`You receive: ~${formatTokenQuantityInput(estimatedBuyTokens, sellDecimals)} ${symbol}${estimatedNetProceedsUsd !== null ? ` (~${formatUsd(estimatedNetProceedsUsd)})` : ''}`}
                    </Text>
                  ) : estimatedNetProceedsUsd !== null && !quoteStale ? (
                    <Text testID="trade-guard-net-proceeds" style={styles.guardProceedsText}>
                      {`You get: ~${formatUsd(estimatedNetProceedsUsd)} (${outputDisplayLabel})`}
                    </Text>
                  ) : null}

                  {estCostPct !== null && !quoteStale ? (
                    <Text testID="trade-guard-cost-line" style={styles.guardDetail}>
                      {estCostUsd !== null
                        ? `Est. Trading Cost: ~${formatUsd(estCostUsd)} (${estCostPct.toFixed(2)}%)`
                        : `Est. Trading Cost: ${estCostPct.toFixed(2)}%`}
                    </Text>
                  ) : null}

                  {isHighCostOver3Pct && !quoteStale ? (
                    <View testID="pretrade-high-cost-warning" style={styles.errorBanner}>
                      <Text style={styles.errorText}>
                        High trading cost (&gt;3%) — consider a smaller order.
                      </Text>
                    </View>
                  ) : null}

                  <SignCard card={swapCard} />

                  {guardResult.reasons.map((r, i) => (
                    <Text key={`${i}-${r}`} style={styles.guardReason}>
                      • {sanitizeGuardReason(r)}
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
                    Accept high price cost and continue
                  </Text>
                </SpringPressable>
              ) : null}

              <GlassPill
                testID="execute-mainnet-swap-button"
                tone={!wallet.account ? 'accent' : isBlocked ? 'danger' : 'accent'}
                active={!wallet.account || !isBlocked}
                disabled={!canSubmitSwap}
                onPress={() =>
                  void (!wallet.account ? handleConnect() : handleExecuteMainnetSwap())
                }
                style={styles.fullPill}
              >
                <Text
                  style={
                    !wallet.account
                      ? styles.accentBtnText
                      : isBlocked
                        ? styles.dangerBtnText
                        : styles.accentBtnText
                  }
                >
                  {!wallet.account
                    ? busy
                      ? 'Connecting...'
                      : tradeSide === 'buy'
                        ? 'Connect Wallet to Buy'
                        : 'Connect Wallet to Sell'
                    : isBlocked
                      ? 'Blocked — cost over 3%'
                      : busy
                        ? 'Signing...'
                        : tradeSide === 'buy'
                          ? `Buy ${symbol} with ${outputDisplayLabel}`
                          : `Sell ${symbol} for ${outputDisplayLabel}`}
                </Text>
              </GlassPill>

              {swapResult ? (
                <View testID="mainnet-swap-success" style={styles.successBox}>
                  <Text style={styles.successTitle}>Done</Text>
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

          {hasErrorOrWarningState ? (
            <GlassPill
              testID="pretrade-open-jupiter-btn"
              tone="neutral"
              onPress={() => void Linking.openURL(jupiterSwapUrl).catch(() => undefined)}
              style={styles.fullPill}
            >
              <Text style={styles.secondaryBtnText}>Open directly in Jupiter ↗</Text>
            </GlassPill>
          ) : null}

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
    gap: 8,
  },
  bufferToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  bufferToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  bufferToggleChevron: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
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
  sideTogglePill: {
    flex: 1,
    minHeight: 38,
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
