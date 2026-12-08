import { formatTicker, type WalletMirrorResponse } from '@tapcheck/shared'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { PNG } from 'pngjs/browser'
import type { RefObject } from 'react'
import { Share } from 'react-native'
import { captureRef } from 'react-native-view-shot'

export interface ShareWrappedCardInput {
  viewRef?: RefObject<unknown> | null
  mirror: WalletMirrorResponse
}

export interface ShareWrappedCardResult {
  method: 'expo-sharing' | 'rn-share'
  source: 'view-shot' | 'pngjs-fallback'
  uri?: string
  summary: string
}

const CARD_WIDTH = 1080
const CARD_HEIGHT = 1350

export function buildWrappedShareSummaryText(mirror: WalletMirrorResponse): string {
  const topMissed = mirror.paperHandsTop[0]
  const topLine = topMissed
    ? `Top Paper Hands: ${formatTicker(topMissed.symbol)} (+$${Math.round(topMissed.missedDeltaUsd)})`
    : `Best Dodge: ${formatTicker(mirror.bestDodges[0]?.symbol ?? 'SOL')}`
  return `HINDSIGHT Wrapped (${mirror.displayLabel}): ${mirror.archetypeTitle} | Missed $${Math.round(mirror.totalMissedUsd)} | Dodged $${Math.round(mirror.totalDodgedUsd)} | ${topLine} | Data by CoinGecko`
}

function renderFallbackWrappedPng(): Uint8Array {
  const png = new PNG({ width: CARD_WIDTH, height: CARD_HEIGHT })
  const data = png.data as unknown as Uint8Array
  // Sunlit #F5F7FB fill
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 245
    data[i + 1] = 247
    data[i + 2] = 251
    data[i + 3] = 255
  }
  const out = PNG.sync.write(png)
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
}

async function writeFallbackWrappedPngToCache(wallet: string): Promise<string> {
  const safeId = wallet.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'demo'
  const file = new File(Paths.cache, `hindsight-wrapped-${safeId}-${Date.now()}.png`)
  file.create({ intermediates: true, overwrite: true })
  await file.write(renderFallbackWrappedPng())
  return file.uri
}

export async function shareWrappedCardPng({
  viewRef,
  mirror,
}: ShareWrappedCardInput): Promise<ShareWrappedCardResult> {
  const summary = buildWrappedShareSummaryText(mirror)
  let uri: string | undefined
  let source: ShareWrappedCardResult['source'] = 'pngjs-fallback'

  if (viewRef?.current) {
    try {
      const captured = await captureRef(viewRef as never, {
        format: 'png',
        quality: 1,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        result: 'tmpfile',
      })
      if (typeof captured === 'string' && captured.trim().length > 0) {
        uri = captured
        source = 'view-shot'
      }
    } catch {
      // Fall back to pngjs cache file
    }
  }

  if (!uri) {
    try {
      uri = await writeFallbackWrappedPngToCache(mirror.wallet)
      source = 'pngjs-fallback'
    } catch {
      uri = undefined
    }
  }

  if (uri) {
    try {
      const canShare = await Sharing.isAvailableAsync()
      if (canShare) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Share Hindsight Wrapped Card',
          UTI: 'public.png',
        })
        return { method: 'expo-sharing', source, uri, summary }
      }
    } catch {
      // Fall back to RN Share
    }
  }

  await Share.share({
    message: summary,
    title: 'Hindsight Wrapped Card',
  })

  return { method: 'rn-share', source, uri, summary }
}
