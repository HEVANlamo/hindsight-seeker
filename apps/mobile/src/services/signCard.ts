import { formatUsd } from '@/src/theme/tokens'

export const CANT_CHECK = "Can't check right now"

/** Existing network-fee figure the sell sheet already displayed (no quote field carries a fee). */
export const NETWORK_FEE_USD = 0.001

export type SignCardKind = 'swap' | 'limit' | 'cancel'

export interface SignCardItem {
  key: 'give' | 'get' | 'fee' | 'worst'
  label: string
  value: string
}

export interface SignCardData {
  kind: SignCardKind
  /** True only when every item is backed by a real, fresh quote field. */
  ready: boolean
  items: SignCardItem[]
}

export interface SignCardInput {
  kind: Exclude<SignCardKind, 'cancel'>
  /** False when the quote is missing, stale, blocked or errored. */
  hasFreshQuote: boolean
  giveUsd: number | null
  getUsd: number | null
  /** Platform/swap fee in USD reported by the quote; 0 when the quote reports none. */
  quoteFeeUsd?: number | null
  /** Worst case from the real min-received (otherAmountThreshold) or the order's own target. */
  worstCaseUsd: number | null
}

export const SIGN_CARD_LABELS: Record<SignCardItem['key'], string> = {
  give: 'You give',
  get: 'You get about',
  fee: 'Fee',
  worst: 'Worst case',
}

function isMoney(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function formatFeeUsd(value: number): string {
  return value > 0 && value < 0.01 ? `$${value.toFixed(3)}` : formatUsd(value)
}

export function buildSignCard(input: SignCardInput): SignCardData {
  const feeUsd = NETWORK_FEE_USD + (isMoney(input.quoteFeeUsd) ? input.quoteFeeUsd : 0)
  const known = {
    give: input.hasFreshQuote && isMoney(input.giveUsd),
    get: input.hasFreshQuote && isMoney(input.getUsd),
    worst: input.hasFreshQuote && isMoney(input.worstCaseUsd),
  }
  const ready = known.give && known.get && known.worst
  const items: SignCardItem[] = [
    {
      key: 'give',
      label: SIGN_CARD_LABELS.give,
      value: known.give ? formatUsd(input.giveUsd) : CANT_CHECK,
    },
    {
      key: 'get',
      label: SIGN_CARD_LABELS.get,
      value: known.get ? formatUsd(input.getUsd) : CANT_CHECK,
    },
    {
      key: 'fee',
      label: SIGN_CARD_LABELS.fee,
      value: ready ? formatFeeUsd(feeUsd) : CANT_CHECK,
    },
    {
      key: 'worst',
      label: SIGN_CARD_LABELS.worst,
      value: known.worst ? formatUsd(input.worstCaseUsd) : CANT_CHECK,
    },
  ]
  return { kind: input.kind, ready, items }
}

/**
 * Cancelling an open order only releases funds already held for it; nothing is given up,
 * so no four-item card applies. This is the one explicit exemption.
 */
export function buildCancelSignCard(): SignCardData {
  return { kind: 'cancel', ready: true, items: [] }
}

export class SignCardMissingError extends Error {
  constructor() {
    super(CANT_CHECK)
    this.name = 'SignCardMissingError'
  }
}

type SignFn<A extends unknown[], R> = (...args: A) => Promise<R>

/**
 * Wraps a wallet signing function so it can never run without a ready card.
 * The card is single-use: it is consumed by the call it authorises.
 */
export function createCardGatedSigner<A extends unknown[], R>(
  sign: SignFn<A, R>,
  takeCard: () => SignCardData | null,
): SignFn<A, R> {
  return async (...args: A) => {
    const card = takeCard()
    if (!card || !card.ready) {
      throw new SignCardMissingError()
    }
    return sign(...args)
  }
}
