import { AppConfig } from '@/constants/app-config'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  assertIsSignature,
  type Base64EncodedWireTransaction,
  createSolanaRpc,
  getBase64Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  type GetBlockHeightApi,
  type GetLatestBlockhashApi,
  type GetSignatureStatusesApi,
  getTransactionDecoder,
  type Instruction,
  type Rpc,
  type SimulateTransactionApi,
} from '@solana/kit'
import type { SolanaCluster, TradeGuardResponse, TradeSwapResponse } from '@tapcheck/shared'
import { apiClient, createApiClient } from './apiClient'

export type ConfirmationRpc = Rpc<GetBlockHeightApi & GetSignatureStatusesApi>
export type SimulateRpc = Rpc<SimulateTransactionApi>
export type SolanaTxRpc = Rpc<
  GetBlockHeightApi & GetSignatureStatusesApi & GetLatestBlockhashApi & SimulateTransactionApi
>

export interface ConfirmSignatureParams {
  signature: string
  lastValidBlockHeight: bigint
  rpc: ConfirmationRpc
  pollIntervalMs?: number
  maxPolls?: number
}

export async function confirmSignature({
  signature,
  lastValidBlockHeight,
  rpc,
  pollIntervalMs = 1000,
  maxPolls = 60,
}: ConfirmSignatureParams): Promise<string> {
  assertIsSignature(signature)
  let expired = false
  let blockHeightSupported = true

  for (let poll = 0; poll < maxPolls; poll += 1) {
    const {
      value: [status],
    } = await rpc.getSignatureStatuses([signature]).send()

    if (status?.err) {
      throw new Error(`Transaction ${signature} failed on chain: ${JSON.stringify(status.err)}`)
    }
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
      return signature
    }
    if (expired) {
      throw new Error(`Transaction ${signature} was not confirmed before its blockhash expired.`)
    }

    if (blockHeightSupported) {
      try {
        const currentHeight = await rpc.getBlockHeight({ commitment: 'confirmed' }).send()
        expired = currentHeight > lastValidBlockHeight
      } catch {
        // getBlockHeight is outside the proxy RPC 6-method allowlist (returns 403);
        // latch false after the first failure so polling falls back to getSignatureStatuses up to maxPolls.
        blockHeightSupported = false
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
  }

  throw new Error(`Transaction ${signature} confirmation timed out.`)
}

export function buildRiskAttestationMemoText(
  mint: string,
  score: number,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  return `Hindsight|mint:${mint}|score:${Math.round(score)}|ts:${timestampSec}`
}

/**
 * Formats a compact v5.0 prediction lock memo string containing the receipt SHA-256 prefix.
 */
export function buildPredictionLockMemoText(
  mint: string,
  action: string,
  dropProb24hPct: number,
  receiptSha256: string,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  return `Hindsight|v5|mint:${mint}|act:${action}|drop24:${Math.round(dropProb24hPct)}|sha:${receiptSha256.slice(0, 16)}|ts:${timestampSec}`
}

export function buildHindsightMirrorMemoText(
  walletLabel: string,
  archetype: string,
  totalMissedUsd: number,
  sgtVerified: boolean,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  return `Hindsight|mirror:${walletLabel}|archetype:${archetype}|missed:${Math.round(totalMissedUsd)}|sgt:${sgtVerified ? '1' : '0'}|ts:${timestampSec}`
}

export function buildHindsightStreakMemoText(
  challengeNumber: number,
  score: number,
  total: number,
  streakDays: number,
  sgtVerified: boolean,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  return `Hindsight|daily:#${challengeNumber}|score:${score}/${total}|streak:${streakDays}|sgt:${sgtVerified ? '1' : '0'}|ts:${timestampSec}`
}

export function buildHindsightEndlessMemoText(
  bestStreak: number,
  rankTier: string,
  accuracyPct: number,
  sgtVerified: boolean,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  return `Hindsight|endless:best:${Math.round(bestStreak)}|rank:${rankTier}|acc:${Math.round(accuracyPct)}%|sgt:${sgtVerified ? '1' : '0'}|ts:${timestampSec}`
}

export interface SendDevnetHindsightMemoParams {
  memo: string
  sendInstructions: (
    instructions: Instruction[],
    options?: { targetCluster?: SolanaCluster },
  ) => Promise<string>
  rpc?: SolanaTxRpc
  pollIntervalMs?: number
}

export async function sendDevnetHindsightMemo({
  memo,
  sendInstructions,
  rpc = createSolanaRpc(AppConfig.getRpcUrl('devnet')),
  pollIntervalMs,
}: SendDevnetHindsightMemoParams): Promise<DevnetRiskMemoResult> {
  const instruction = getAddMemoInstruction({ memo })
  const { value: latestBlockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const signature = await sendInstructions([instruction], { targetCluster: 'devnet' })

  await confirmSignature({
    signature,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    rpc,
    pollIntervalMs,
  })

  return {
    signature,
    memo,
    explorerUrl: getSolscanTxUrl(signature, 'devnet'),
    cluster: 'devnet',
  }
}

export const SOLANA_FAUCET_URL = 'https://faucet.solana.com'

export class DevnetFaucetError extends Error {
  public readonly rateLimited: boolean
  public readonly unavailable: boolean

  constructor(
    message: string,
    opts: { rateLimited?: boolean; unavailable?: boolean } = {},
  ) {
    super(message)
    this.name = 'DevnetFaucetError'
    this.rateLimited = Boolean(opts.rateLimited)
    this.unavailable = Boolean(opts.unavailable)
  }
}

export function isDevnetFaucetFallbackError(err: unknown): boolean {
  if (err instanceof DevnetFaucetError) {
    return err.rateLimited || err.unavailable
  }
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /rate.?limit|busy|429|unavailable|faucet|503/i.test(msg)
}

const PUBLIC_DEVNET_RPC_URL = 'https://api.devnet.solana.com'
const DEVNET_FAUCET_TIMEOUT_MS = 7_000
const RETRY_DEVNET_AIRDROP_LAMPORTS = 250_000_000

async function attemptDevnetAirdrop(
  rpcUrl: string,
  address: string,
  lamports: number,
  fetchFn: typeof fetch,
): Promise<{ ok: true; signature: string; explorerUrl: string } | { ok: false; error: DevnetFaucetError }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DEVNET_FAUCET_TIMEOUT_MS)

  let res: Response
  try {
    res = await fetchFn(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'requestAirdrop',
        params: [address.trim(), lamports],
      }),
      signal: controller.signal,
    })
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError'
    return {
      ok: false,
      error: new DevnetFaucetError(
        isTimeout
          ? 'Devnet faucet timed out. Wallet address copied — tap to open Solana Faucet.'
          : err instanceof Error
            ? err.message
            : 'Devnet faucet unavailable.',
        { unavailable: true },
      ),
    }
  } finally {
    clearTimeout(timer)
  }

  const json = (await res.json().catch(() => null)) as {
    result?: string
    error?: { message?: string } | string
    message?: string
  } | null

  if (res.ok && json?.result) {
    return {
      ok: true,
      signature: json.result,
      explorerUrl: getSolscanTxUrl(json.result, 'devnet'),
    }
  }

  if (res.status === 429 || json?.error === 'RATE_LIMITED') {
    return {
      ok: false,
      error: new DevnetFaucetError(
        json?.message || 'Devnet faucet is temporarily busy. Wallet address copied — tap to open Solana Faucet.',
        { rateLimited: true },
      ),
    }
  }

  const errMsg =
    typeof json?.error === 'string'
      ? json.message || json.error
      : json?.error?.message || `Devnet faucet unavailable (HTTP ${res.status}).`

  return {
    ok: false,
    error: new DevnetFaucetError(errMsg, { unavailable: true }),
  }
}

export async function requestDevnetAirdropSol(
  address: string,
  lamports = 500_000_000,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ signature: string; explorerUrl: string }> {
  const primary = await attemptDevnetAirdrop(PUBLIC_DEVNET_RPC_URL, address, lamports, fetchFn)
  if (primary.ok) {
    return { signature: primary.signature, explorerUrl: primary.explorerUrl }
  }

  const directRetry = await attemptDevnetAirdrop(
    PUBLIC_DEVNET_RPC_URL,
    address,
    RETRY_DEVNET_AIRDROP_LAMPORTS,
    fetchFn,
  )
  if (directRetry.ok) {
    return { signature: directRetry.signature, explorerUrl: directRetry.explorerUrl }
  }

  const fallback = await attemptDevnetAirdrop(
    AppConfig.devnetRpcUrl,
    address,
    RETRY_DEVNET_AIRDROP_LAMPORTS,
    fetchFn,
  )
  if (fallback.ok) {
    return { signature: fallback.signature, explorerUrl: fallback.explorerUrl }
  }

  throw new DevnetFaucetError(
    'Devnet RPC faucet is busy — your wallet address has been copied. Paste it into the Solana Faucet below.',
    { rateLimited: true, unavailable: true },
  )
}

export function decodeBase64TransactionBytes(swapTransactionBase64: string): Uint8Array {
  return new Uint8Array(getBase64Encoder().encode(swapTransactionBase64))
}

export const ALLOWED_TOP_LEVEL_PROGRAM_IDS: ReadonlySet<string> = new Set([
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', // Jupiter v6 Swap
  'j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X', // Jupiter Trigger
  'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', // Lighthouse
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // SPL Token
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', // Associated Token Account
  'ComputeBudget111111111111111111111111111111', // Compute Budget
  '11111111111111111111111111111111', // System Program
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', // SPL Memo v2
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo', // SPL Memo v1
])

const SPL_TOKEN_PROGRAM_IDS: ReadonlySet<string> = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
])

// SPL Token / Token-2022 opcodes: Approve (4), SetAuthority (6), ApproveChecked (13)
const BLOCKED_SPL_TOKEN_OPCODES: ReadonlySet<number> = new Set([4, 6, 13])

export class QuoteWorsenedError extends Error {
  public readonly latestGuard?: TradeGuardResponse

  constructor(message: string, latestGuard?: TradeGuardResponse) {
    super(message)
    this.name = 'QuoteWorsenedError'
    this.latestGuard = latestGuard
  }
}

function parsePositiveAtomicBigInt(raw: unknown): bigint | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return /^[1-9][0-9]*$/.test(trimmed) ? BigInt(trimmed) : null
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return BigInt(Math.floor(raw))
  }
  return null
}

export function extractOutAmountAtomicBigInt(guard?: TradeGuardResponse | null): bigint | null {
  const quoteObj =
    guard?.quote && typeof guard.quote === 'object'
      ? (guard.quote as Record<string, unknown>)
      : null
  return parsePositiveAtomicBigInt(quoteObj?.outAmount)
}

function serializeSimValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (value instanceof Error) {
    return [value.name, value.message, serializeSimValue(value.cause)].filter(Boolean).join(' ')
  }
  try {
    return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
  } catch {
    return String(value)
  }
}

function extractCustomInstructionErrorCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null
  const ie = (err as { InstructionError?: unknown }).InstructionError
  if (!Array.isArray(ie) || ie.length < 2) return null
  const inner = ie[1]
  if (inner && typeof inner === 'object' && 'Custom' in inner) {
    const code = (inner as { Custom?: unknown }).Custom
    if (typeof code === 'number' && Number.isFinite(code)) {
      return code
    }
  }
  return null
}

/**
 * Decodes Solana simulation errors and transient RPC failures into plain-English causes and fixes.
 */
export function decodeSimulationError(
  err: unknown,
  logs?: readonly string[] | null,
  inputSymbol?: string,
): string {
  const customCode = extractCustomInstructionErrorCode(err)
  const errText = serializeSimValue(err)
  const logsText = Array.isArray(logs) ? logs.join(' ') : ''
  const combined = `${errText} ${logsText}`.trim()

  if (
    customCode === 6001 ||
    /0x1771\b|custom program error:\s*0x1771|\b6001\b|SlippageToleranceExceeded|ExceededSlippage|slippage/i.test(
      combined,
    )
  ) {
    return 'Price moved fast — tap Retry with wider price buffer (2%)'
  }

  if (
    /InsufficientFundsForFee|InsufficientFundsForRent|AccountNotFound|Attempt to debit an account|insufficient lamports|not enough sol|rent/i.test(
      combined,
    )
  ) {
    return 'Need ~0.003 SOL in your wallet for network fees'
  }

  if (
    customCode === 1 ||
    /InsufficientFunds|insufficient funds|custom program error:\s*0x1\b|\b0x1\b/i.test(combined)
  ) {
    const sym = inputSymbol?.trim() || 'tokens'
    return `Wallet holds 0 (or not enough) ${sym}`
  }

  if (
    /\b429\b|rate.?limit|too many requests|timeout|timed out|AbortError|fetch failed|network|ECONNRESET|ETIMEDOUT|\b502\b|\b503\b|\b504\b|unavailable|blockhash/i.test(
      combined,
    )
  ) {
    return 'Solana network busy — tap Retry or open in Jupiter'
  }

  return 'Transaction simulation failed — tap Retry or open in Jupiter.'
}

export async function verifyAndSimulateTransactionBytes(params: {
  txBytes: Uint8Array
  expectedFeePayer: string
  rpc: SimulateRpc
  txBase64?: string
  inputSymbol?: string
}): Promise<void> {
  const expectedPayer = params.expectedFeePayer.trim()
  if (!expectedPayer || params.txBytes.length === 0) {
    throw new Error(
      'Transaction safety check failed: unexpected fee payer or malformed transaction. Signing was blocked.',
    )
  }

  let decodedFeePayer: string | undefined
  let staticAccounts: readonly unknown[] = []
  let instructions: readonly { programAddressIndex: number; data?: Uint8Array }[] = []
  try {
    const decodedTx = getTransactionDecoder().decode(params.txBytes)
    const compiledMsg = getCompiledTransactionMessageDecoder().decode(decodedTx.messageBytes)
    staticAccounts = Array.isArray(compiledMsg.staticAccounts) ? compiledMsg.staticAccounts : []
    instructions =
      'instructions' in compiledMsg && Array.isArray(compiledMsg.instructions)
        ? (compiledMsg.instructions as readonly { programAddressIndex: number; data?: Uint8Array }[])
        : []
    decodedFeePayer =
      staticAccounts.length > 0 ? String(staticAccounts[0]).trim() : undefined
  } catch {
    throw new Error(
      'Transaction safety check failed: unexpected fee payer or malformed transaction. Signing was blocked.',
    )
  }

  if (
    staticAccounts.length === 0 ||
    instructions.length === 0 ||
    !decodedFeePayer ||
    decodedFeePayer !== expectedPayer
  ) {
    throw new Error(
      'Transaction safety check failed: unexpected fee payer or malformed transaction. Signing was blocked.',
    )
  }

  for (const ix of instructions) {
    const idx = ix.programAddressIndex
    if (
      typeof idx !== 'number' ||
      !Number.isInteger(idx) ||
      idx < 0 ||
      idx >= staticAccounts.length
    ) {
      throw new Error(
        'Transaction safety check failed: invalid program reference in transaction. Signing was blocked.',
      )
    }

    const programId = String(staticAccounts[idx]).trim()
    if (!ALLOWED_TOP_LEVEL_PROGRAM_IDS.has(programId)) {
      throw new Error(
        `Transaction safety check failed: unexpected program (${programId}) in transaction. Signing was blocked.`,
      )
    }

    if (SPL_TOKEN_PROGRAM_IDS.has(programId)) {
      const data = 'data' in ix ? ix.data : undefined
      if (data instanceof Uint8Array && data.length > 0 && BLOCKED_SPL_TOKEN_OPCODES.has(data[0])) {
        throw new Error(
          'Transaction safety check failed: unexpected token permission change in transaction. Signing was blocked.',
        )
      }
    }
  }

  const base64Tx = (params.txBase64?.trim() ||
    getBase64Decoder().decode(params.txBytes)) as Base64EncodedWireTransaction

  let simResult: { value?: { err?: unknown; logs?: readonly string[] | null } | null } | null | undefined
  try {
    simResult = await params.rpc
      .simulateTransaction(base64Tx, {
        encoding: 'base64',
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send()
  } catch (simErr) {
    throw new Error(decodeSimulationError(simErr, null, params.inputSymbol))
  }

  if (!simResult?.value) {
    throw new Error('Solana network busy — tap Retry or open in Jupiter')
  }

  if (simResult.value.err !== null && simResult.value.err !== undefined) {
    throw new Error(
      decodeSimulationError(simResult.value.err, simResult.value.logs, params.inputSymbol),
    )
  }
}

export function getSolscanTxUrl(signature: string, cluster: SolanaCluster): string {
  return cluster === 'devnet'
    ? `https://solscan.io/tx/${signature}?cluster=devnet`
    : `https://solscan.io/tx/${signature}`
}

export interface SendDevnetRiskMemoParams {
  mint: string
  score: number
  timestampSec?: number
  sendInstructions: (
    instructions: Instruction[],
    options?: { targetCluster?: SolanaCluster },
  ) => Promise<string>
  rpc?: SolanaTxRpc
  pollIntervalMs?: number
}

export interface DevnetRiskMemoResult {
  signature: string
  memo: string
  explorerUrl: string
  cluster: 'devnet'
}

export async function sendDevnetRiskAttestationMemo({
  mint,
  score,
  timestampSec,
  sendInstructions,
  rpc = createSolanaRpc(AppConfig.getRpcUrl('devnet')),
  pollIntervalMs,
}: SendDevnetRiskMemoParams): Promise<DevnetRiskMemoResult> {
  const memo = buildRiskAttestationMemoText(mint, score, timestampSec)
  const instruction = getAddMemoInstruction({ memo })

  const { value: latestBlockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()

  const signature = await sendInstructions([instruction], { targetCluster: 'devnet' })

  await confirmSignature({
    signature,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    rpc,
    pollIntervalMs,
  })

  return {
    signature,
    memo,
    explorerUrl: getSolscanTxUrl(signature, 'devnet'),
    cluster: 'devnet',
  }
}

export interface ExecuteMainnetSafeSwapParams {
  userPublicKey: string
  inputMint: string
  outputMint: string
  amountAtomic: string
  inputSymbol?: string
  slippageBps?: number
  overrideWarn?: boolean
  pinnedMinOutAmountAtomic?: string | null
  targetCluster?: SolanaCluster
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: SolanaCluster; minContextSlot?: bigint },
  ) => Promise<string>
  api?: ReturnType<typeof createApiClient>
  rpc?: SolanaTxRpc
  pollIntervalMs?: number
}

export interface MainnetSafeSwapResult {
  signature: string
  explorerUrl: string
  guard: TradeGuardResponse
  cluster: 'mainnet-beta'
}

export async function precheckTradeGuard(
  params: {
    inputMint: string
    outputMint: string
    amountAtomic: string
    slippageBps?: number
  },
  api: ReturnType<typeof createApiClient> = apiClient,
  opts?: { signal?: AbortSignal },
): Promise<TradeGuardResponse> {
  return opts?.signal ? api.checkTradeGuard(params, opts) : api.checkTradeGuard(params)
}

export async function executeMainnetSafeSwap({
  userPublicKey,
  inputMint,
  outputMint,
  amountAtomic,
  inputSymbol,
  slippageBps,
  overrideWarn,
  pinnedMinOutAmountAtomic,
  targetCluster = 'mainnet-beta',
  signAndSendTransactionBytes,
  api = apiClient,
  rpc = createSolanaRpc(AppConfig.getRpcUrl(targetCluster)),
  pollIntervalMs,
}: ExecuteMainnetSafeSwapParams): Promise<MainnetSafeSwapResult> {
  const pinnedMinOut = parsePositiveAtomicBigInt(pinnedMinOutAmountAtomic)

  // Step 1: Request guarded Jupiter swap transaction (enforces 422 on BLOCK, 409 on WARN unless overrideWarn server-side)
  const swap: TradeSwapResponse = await api.buildTradeSwap({
    userPublicKey,
    inputMint,
    outputMint,
    amountAtomic,
    slippageBps,
    overrideWarn,
  })

  if (!swap.guard.available || swap.guard.severity === 'BLOCK' || !swap.guard.allowed) {
    throw new Error(swap.guard.reasons[0] ?? 'Trade blocked by Hindsight Pre-Trade Price Guard.')
  }

  if (pinnedMinOut !== null) {
    const swapOutAmount = extractOutAmountAtomicBigInt(swap.guard)
    if (swapOutAmount === null || swapOutAmount < pinnedMinOut) {
      throw new QuoteWorsenedError(
        'Price moved lower than the quote you reviewed. Review the updated quote and tap sell again.',
        swap.guard,
      )
    }
  }

  // Step 2: Decode serialized transaction, verify fee payer + static safety + simulate, then submit via active wallet adapter
  const txBytes = decodeBase64TransactionBytes(swap.swapTransactionBase64)
  await verifyAndSimulateTransactionBytes({
    txBytes,
    expectedFeePayer: userPublicKey,
    rpc,
    txBase64: swap.swapTransactionBase64,
    inputSymbol,
  })
  const signature = await signAndSendTransactionBytes(txBytes, {
    targetCluster,
  })

  // Step 3: Confirm signature on Mainnet against Jupiter's lastValidBlockHeight (or latest blockhash fallback)
  let lastValidBlockHeight = BigInt(swap.lastValidBlockHeight)
  if (lastValidBlockHeight <= 0n) {
    const { value: latestBlockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
    lastValidBlockHeight = latestBlockhash.lastValidBlockHeight
  }

  await confirmSignature({
    signature,
    lastValidBlockHeight,
    rpc,
    pollIntervalMs,
  })

  return {
    signature,
    explorerUrl: getSolscanTxUrl(signature, 'mainnet-beta'),
    guard: swap.guard,
    cluster: 'mainnet-beta',
  }
}
