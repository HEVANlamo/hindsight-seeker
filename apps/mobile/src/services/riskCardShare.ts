import type { TokenAuditResponse } from '@tapcheck/shared'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { PNG } from 'pngjs/browser'
import type { RefObject } from 'react'
import { Share } from 'react-native'
import { captureRef } from 'react-native-view-shot'

export interface ShareRiskCardInput {
  viewRef?: RefObject<unknown> | null
  audit: TokenAuditResponse
}

export interface ShareRiskCardResult {
  method: 'expo-sharing' | 'rn-share'
  source: 'view-shot' | 'pngjs-fallback'
  uri?: string
  summary: string
}

const CARD_WIDTH = 1080
const CARD_HEIGHT = 1350

// Compact 5x7 bitmap glyph map (each row is 5 bits, MSB = left pixel) for pure-JS fallback PNG receipts
const FONT_5X7: Record<string, number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  $: [4, 15, 20, 14, 5, 30, 4],
  '%': [24, 25, 2, 4, 8, 19, 3],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  '/': [1, 2, 2, 4, 8, 8, 16],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '|': [4, 4, 4, 4, 4, 4, 4],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 14],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 18, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
}

type RgbaTuple = [number, number, number, number]

function fillRect(
  data: Uint8Array,
  imgWidth: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: RgbaTuple,
): void {
  const [r, g, b, a] = color
  const xEnd = Math.min(imgWidth, Math.max(0, x0 + w))
  const yEnd = Math.min(CARD_HEIGHT, Math.max(0, y0 + h))
  const xStart = Math.max(0, x0)
  const yStart = Math.max(0, y0)

  for (let y = yStart; y < yEnd; y += 1) {
    let rowOffset = (y * imgWidth + xStart) * 4
    for (let x = xStart; x < xEnd; x += 1) {
      data[rowOffset] = r
      data[rowOffset + 1] = g
      data[rowOffset + 2] = b
      data[rowOffset + 3] = a
      rowOffset += 4
    }
  }
}

function drawBitmapText(
  data: Uint8Array,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: RgbaTuple,
): void {
  const upper = text.toUpperCase()
  const advance = 6 * scale
  for (let i = 0; i < upper.length; i += 1) {
    const glyph = FONT_5X7[upper[i]] ?? FONT_5X7[' ']
    const gx = startX + i * advance
    if (gx + 5 * scale >= CARD_WIDTH - 48) {
      break
    }
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row] ?? 0
      for (let col = 0; col < 5; col += 1) {
        if ((bits & (1 << (4 - col))) !== 0) {
          fillRect(data, CARD_WIDTH, gx + col * scale, startY + row * scale, scale, scale, color)
        }
      }
    }
  }
}

function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A'
  }
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(2)}M`
  }
  if (value >= 1_000) {
    return `$${(value / 1_000).toFixed(1)}K`
  }
  if (value >= 1) {
    return `$${value.toFixed(2)}`
  }
  return `$${value.toPrecision(4)}`
}

export function buildRiskShareSummaryText(audit: TokenAuditResponse): string {
  const symbol = (audit.token?.symbol ?? audit.mint.slice(0, 6)).toUpperCase()
  const score = audit.riskScore.totalScore
  const status = audit.riskScore.overallStatus

  let exitSegment = 'N/A'
  if (audit.exitReality?.available && audit.exitReality.exit1kUsd !== null) {
    const exitUsd = `$${audit.exitReality.exit1kUsd.toFixed(0)}`
    const slip =
      audit.exitReality.exitSlippagePct !== null ? ` (-${Math.abs(audit.exitReality.exitSlippagePct).toFixed(1)}%)` : ''
    exitSegment = `${exitUsd}${slip}`
  }

  return `Hindsight Safety Receipt: $${symbol} (${score}/100 ${status}) | $1k Exit: ${exitSegment} | Mint: ${audit.mint} | Data powered by CoinGecko`
}

export function renderFallbackRiskReceiptPng(audit: TokenAuditResponse): Uint8Array {
  const png = new PNG({ width: CARD_WIDTH, height: CARD_HEIGHT })
  const data = png.data as unknown as Uint8Array

  const status = audit.riskScore.overallStatus
  const score = audit.riskScore.totalScore
  const symbol = (audit.token?.symbol ?? audit.mint.slice(0, 6)).toUpperCase()
  const priceText = formatCompactUsd(audit.token?.priceUsd ?? audit.primaryPool?.priceUsd)
  const liqText = formatCompactUsd(audit.primaryPool?.reserveUsd)

  const accent: RgbaTuple =
    status === 'SAFE' ? [22, 163, 74, 255] : status === 'WARN' ? [217, 119, 6, 255] : [220, 38, 38, 255]
  const bg: RgbaTuple = [245, 247, 251, 255] // #F5F7FB
  const card: RgbaTuple = [250, 251, 253, 255] // #FAFBFD
  const border: RgbaTuple = [220, 229, 242, 255] // #DCE5F2
  const track: RgbaTuple = [231, 237, 246, 255] // #E7EDF6
  const textPrimary: RgbaTuple = [11, 18, 32, 255] // #0B1220
  const textSecondary: RgbaTuple = [91, 100, 117, 255] // #5B6475

  // Sunlit Ceramic Pearl canvas + porcelain card frame
  fillRect(data, CARD_WIDTH, 0, 0, CARD_WIDTH, CARD_HEIGHT, bg)
  fillRect(data, CARD_WIDTH, 56, 72, CARD_WIDTH - 112, CARD_HEIGHT - 144, border)
  fillRect(data, CARD_WIDTH, 60, 76, CARD_WIDTH - 120, CARD_HEIGHT - 152, card)
  fillRect(data, CARD_WIDTH, 60, 76, CARD_WIDTH - 120, 14, accent)

  // Header & Token Symbol
  drawBitmapText(data, 'HINDSIGHT SAFETY RECEIPT', 108, 132, 6, textSecondary)
  drawBitmapText(data, `$${symbol}`, 108, 220, 14, textPrimary)
  drawBitmapText(data, `PRICE ${priceText}`, 108, 360, 7, textPrimary)

  // Risk Score bar
  drawBitmapText(data, `RISK ${score}/100 ${status}`, 108, 470, 9, accent)
  fillRect(data, CARD_WIDTH, 108, 568, CARD_WIDTH - 216, 36, track)
  const barFill = Math.round(((CARD_WIDTH - 216) * Math.max(0, Math.min(100, score))) / 100)
  fillRect(data, CARD_WIDTH, 108, 568, barFill, 36, accent)

  // Key metrics
  drawBitmapText(data, `POOL LIQ: ${liqText}`, 108, 670, 6, textPrimary)
  const exitText =
    audit.exitReality?.available && audit.exitReality.exit1kUsd !== null
      ? `$${audit.exitReality.exit1kUsd.toFixed(0)} (${audit.exitReality.exitSlippagePct !== null ? `-${Math.abs(audit.exitReality.exitSlippagePct).toFixed(1)}%` : '--'})`
      : 'UNAVAILABLE'
  drawBitmapText(data, `$1K EXIT: ${exitText}`, 108, 760, 6, textPrimary)
  drawBitmapText(data, `MINT: ${audit.mint.slice(0, 8)}...${audit.mint.slice(-6)}`, 108, 860, 5, textSecondary)

  // Mandatory attribution footer
  fillRect(data, CARD_WIDTH, 108, 1120, CARD_WIDTH - 216, 2, border)
  drawBitmapText(data, 'DATA POWERED BY COINGECKO', 108, 1160, 5, textSecondary)
  drawBitmapText(data, 'GECKOTERMINAL.COM', 108, 1215, 4, textSecondary)

  const out = PNG.sync.write(png)
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
}

async function writeFallbackPngToCache(audit: TokenAuditResponse): Promise<string> {
  const safeMint = audit.mint.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'token'
  const file = new File(Paths.cache, `tapcheck-risk-${safeMint}-${Date.now()}.png`)
  file.create({ intermediates: true, overwrite: true })
  const bytes = renderFallbackRiskReceiptPng(audit)
  await file.write(bytes)
  return file.uri
}

export async function shareRiskCardPng({ viewRef, audit }: ShareRiskCardInput): Promise<ShareRiskCardResult> {
  const summary = buildRiskShareSummaryText(audit)
  const symbol = (audit.token?.symbol ?? audit.mint.slice(0, 6)).toUpperCase()

  let uri: string | undefined
  let source: ShareRiskCardResult['source'] = 'pngjs-fallback'

  if (viewRef?.current) {
    try {
      const captured = await captureRef(viewRef as never, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      })
      if (typeof captured === 'string' && captured.trim().length > 0) {
        uri = captured
        source = 'view-shot'
      }
    } catch {
      // Fall through to pure-JS pngjs fallback
    }
  }

  if (!uri) {
    try {
      uri = await writeFallbackPngToCache(audit)
      source = 'pngjs-fallback'
    } catch {
      uri = undefined
    }
  }

  if (uri) {
    try {
      const canShareFile = await Sharing.isAvailableAsync()
      if (canShareFile) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: `Share ${symbol} Risk Receipt`,
          UTI: 'public.png',
        })
        return {
          method: 'expo-sharing',
          source,
          uri,
          summary,
        }
      }
    } catch {
      // Fall back to text share if native file share fails
    }
  }

  await Share.share({
    message: summary,
    title: `Hindsight ${symbol} Safety Receipt`,
  })

  return {
    method: 'rn-share',
    source,
    uri,
    summary,
  }
}
