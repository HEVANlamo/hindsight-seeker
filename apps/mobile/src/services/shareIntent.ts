import { extractSolanaMintFromInput } from '@tapcheck/shared'
import { useShareIntent, type ShareIntent } from 'expo-share-intent'
import { useEffect, useMemo, useRef } from 'react'

export function extractMintFromShareIntent(
  shareIntent: Pick<ShareIntent, 'text' | 'webUrl' | 'meta'> | null | undefined,
): string | null {
  if (!shareIntent) {
    return null
  }

  const candidates = [shareIntent.webUrl, shareIntent.text, shareIntent.meta?.title]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      const mint = extractSolanaMintFromInput(candidate)
      if (mint) {
        return mint
      }
    }
  }

  return null
}

export interface UseTapCheckShareIntentOptions {
  disabled?: boolean
  onMintDetected?: (mint: string, rawText: string) => void
}

export function useTapCheckShareIntent(options: UseTapCheckShareIntentOptions = {}) {
  const { isReady, hasShareIntent, shareIntent, resetShareIntent, error } = useShareIntent({
    disabled: options.disabled,
  })

  const extractedMint = useMemo(
    () => (hasShareIntent ? extractMintFromShareIntent(shareIntent) : null),
    [hasShareIntent, shareIntent],
  )

  const rawText = useMemo(() => {
    if (!hasShareIntent) return null
    return shareIntent.webUrl ?? shareIntent.text ?? shareIntent.meta?.title ?? null
  }, [hasShareIntent, shareIntent])

  const lastHandledRef = useRef<string | null>(null)

  useEffect(() => {
    if (!hasShareIntent || !extractedMint) {
      if (!hasShareIntent) {
        lastHandledRef.current = null
      }
      return
    }
    const key = `${extractedMint}:${rawText ?? ''}`
    if (lastHandledRef.current === key) {
      return
    }
    lastHandledRef.current = key
    options.onMintDetected?.(extractedMint, rawText ?? extractedMint)
  }, [extractedMint, hasShareIntent, options, rawText])

  return {
    isReady,
    hasShareIntent,
    sharedMint: extractedMint,
    rawSharedText: rawText,
    shareIntent,
    resetShareIntent,
    error,
  }
}
