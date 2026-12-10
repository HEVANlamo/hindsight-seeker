import React, { useEffect, useState } from 'react'
import { Linking, StyleSheet, Text, View } from 'react-native'
import { GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export type ErrorStateKind =
  | 'offline'
  | 'rate_limited'
  | 'unknown_mint'
  | 'unpooled_mint'
  | 'empty_wallet'
  | 'camera_denied'
  | 'rpc_unavailable'
  | 'generic'

export interface ErrorStateCardProps {
  kind: ErrorStateKind
  title?: string
  message?: string
  retryAfterSeconds?: number
  onRetry?: () => void
  onPickGallery?: () => void
  onOpenSettings?: () => void
}

const DEFAULT_COPY: Record<
  ErrorStateKind,
  { badge: string; title: string; message: string; tone: 'warn' | 'danger' | 'neutral' }
> = {
  offline: {
    badge: 'OFFLINE',
    title: 'No Internet Connection',
    message: 'Unable to reach Hindsight live data services. Check your connection and retry.',
    tone: 'warn',
  },
  rate_limited: {
    badge: '429 COOLDOWN',
    title: 'Upstream Rate Limit Reached',
    message: 'Live market endpoints are temporarily throttled. Please wait for the cooldown timer.',
    tone: 'warn',
  },
  unknown_mint: {
    badge: '404 NOT FOUND',
    title: 'Unknown Solana Mint',
    message: 'This mint address was not found on Solana Mainnet or CoinGecko/GeckoTerminal.',
    tone: 'danger',
  },
  unpooled_mint: {
    badge: 'UNPOOLED MINT',
    title: 'No Active DEX Pools',
    message:
      'Mint exists on-chain, but zero active DEX liquidity pools were found. Market metrics cannot be fabricated.',
    tone: 'warn',
  },
  empty_wallet: {
    badge: 'EMPTY WALLET',
    title: 'No Token Balances Found',
    message: 'This wallet currently has no SPL token holdings or recent DEX trades on record.',
    tone: 'neutral',
  },
  camera_denied: {
    badge: 'CAMERA DENIED',
    title: 'Camera Permission Needed',
    message:
      'Enable camera access in Android Settings to scan live QR codes, or pick a QR screenshot from your Gallery.',
    tone: 'warn',
  },
  rpc_unavailable: {
    badge: 'RPC OFFLINE',
    title: 'Solana RPC Unavailable',
    message: 'Solana Mainnet RPC could not be reached for verification. Please retry shortly.',
    tone: 'warn',
  },
  generic: {
    badge: 'ERROR',
    title: 'Something Went Wrong',
    message: 'Unable to complete this request right now.',
    tone: 'danger',
  },
}

export function ErrorStateCard({
  kind,
  title,
  message,
  retryAfterSeconds,
  onRetry,
  onPickGallery,
  onOpenSettings,
}: ErrorStateCardProps) {
  const defaults = DEFAULT_COPY[kind]
  const initialSeconds = kind === 'rate_limited' ? Math.max(1, retryAfterSeconds ?? 5) : 0
  const countdownKey = `${kind}:${initialSeconds}:${message ?? ''}`
  const [countdown, setCountdown] = useState<{ key: string; elapsed: number }>({
    key: countdownKey,
    elapsed: 0,
  })

  useEffect(() => {
    if (kind !== 'rate_limited') {
      return
    }
    const timer = setInterval(() => {
      setCountdown((prev) =>
        prev.key === countdownKey
          ? { key: countdownKey, elapsed: prev.elapsed + 1 }
          : { key: countdownKey, elapsed: 1 },
      )
    }, 1000)

    return () => clearInterval(timer)
  }, [kind, countdownKey])

  const elapsedForCurrent = countdown.key === countdownKey ? countdown.elapsed : 0
  const remainingSeconds = kind === 'rate_limited' ? Math.max(0, initialSeconds - elapsedForCurrent) : 0

  const badgeStyle =
    defaults.tone === 'danger'
      ? {
          bg: SUNLIT_COLORS.dangerBg,
          border: 'rgba(220, 38, 38, 0.34)',
          text: SUNLIT_COLORS.dangerFg,
        }
      : defaults.tone === 'warn'
        ? {
            bg: SUNLIT_COLORS.warnBg,
            border: 'rgba(217, 119, 6, 0.34)',
            text: SUNLIT_COLORS.warnFg,
          }
        : {
            bg: SUNLIT_COLORS.recessedTrack,
            border: SUNLIT_COLORS.border,
            text: SUNLIT_COLORS.textSecondary,
          }

  const retryDisabled = kind === 'rate_limited' && remainingSeconds > 0

  const handleOpenSettings = () => {
    if (onOpenSettings) {
      onOpenSettings()
    } else {
      void Linking.openSettings().catch(() => undefined)
    }
  }

  return (
    <GlassCard testID={`error-card-${kind}`} style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.badge, { backgroundColor: badgeStyle.bg, borderColor: badgeStyle.border }]}>
          <Text style={[styles.badgeText, { color: badgeStyle.text }]}>{defaults.badge}</Text>
        </View>
        {kind === 'rate_limited' ? (
          <Text testID="rate-limit-countdown" style={styles.countdownText}>
            {remainingSeconds > 0 ? `Retry in ${remainingSeconds}s` : 'Ready to retry'}
          </Text>
        ) : null}
      </View>

      <Text selectable style={styles.title}>
        {title ?? defaults.title}
      </Text>
      <Text selectable style={styles.message}>
        {message ?? defaults.message}
      </Text>

      {onRetry || kind === 'camera_denied' ? (
        <View style={styles.actionsRow}>
          {onRetry ? (
            <GlassPill
              accessibilityRole="button"
              disabled={retryDisabled}
              testID="error-retry-button"
              tone="accent"
              active={!retryDisabled}
              onPress={onRetry}
              style={styles.ctaPill}
            >
              <Text style={styles.primaryButtonText}>{retryDisabled ? `Wait ${remainingSeconds}s` : 'Retry'}</Text>
            </GlassPill>
          ) : null}

          {kind === 'camera_denied' ? (
            <>
              <GlassPill
                accessibilityRole="button"
                testID="open-settings-button"
                tone="neutral"
                onPress={handleOpenSettings}
                style={styles.ctaPill}
              >
                <Text style={styles.secondaryButtonText}>Open Settings</Text>
              </GlassPill>
              {onPickGallery ? (
                <GlassPill
                  accessibilityRole="button"
                  testID="camera-denied-gallery-button"
                  tone="accent"
                  active
                  onPress={onPickGallery}
                  style={styles.ctaPill}
                >
                  <Text style={styles.primaryButtonText}>Pick QR from Gallery</Text>
                </GlassPill>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badge: {
    borderWidth: 1,
    borderRadius: GLASS_RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  countdownText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
    ...TABULAR_NUMS_STYLE,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  message: {
    fontSize: 13,
    lineHeight: 18,
    color: SUNLIT_COLORS.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  ctaPill: {
    minHeight: 40,
    paddingHorizontal: 16,
  },
  primaryButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  secondaryButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
  },
})
