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
  | 'route_not_found'
  | 'unauthorized'
  | 'validation_error'
  | 'no_data'
  | 'upstream_error'
  | 'server_error'
  | 'session_expired'
  | 'generic'

export interface ErrorStateCardProps {
  kind: ErrorStateKind
  title?: string
  message?: string
  retryAfterSeconds?: number
  retryLabel?: string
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
    title: 'Network temporarily unavailable',
    message: 'Check your connection and try again.',
    tone: 'warn',
  },
  rate_limited: {
    badge: 'RATE LIMIT',
    title: 'Rate limit exceeded',
    message: 'Too many requests right now. Wait for the timer to retry.',
    tone: 'warn',
  },
  unknown_mint: {
    badge: 'NOT FOUND',
    title: 'Coin not found',
    message: 'Check the address and try again.',
    tone: 'danger',
  },
  unpooled_mint: {
    badge: 'NO POOL',
    title: 'Not tradable right now',
    message: 'No active market found for this coin.',
    tone: 'warn',
  },
  empty_wallet: {
    badge: 'NO HOLDINGS',
    title: 'No Coin Balances',
    message: 'No coin holdings or recent trades found for this wallet.',
    tone: 'neutral',
  },
  camera_denied: {
    badge: 'CAMERA',
    title: 'Camera Access Required',
    message: 'Allow camera access in Settings to scan QR codes, or choose an image from Gallery.',
    tone: 'warn',
  },
  rpc_unavailable: {
    badge: 'RPC',
    title: 'RPC service unavailable',
    message: 'Solana RPC is temporarily unreachable. Try again shortly.',
    tone: 'warn',
  },
  route_not_found: {
    badge: 'API ROUTE',
    title: 'Train service endpoint unavailable',
    message: 'The backend route is missing or not yet deployed.',
    tone: 'danger',
  },
  unauthorized: {
    badge: 'AUTH',
    title: 'Authentication required',
    message: 'Sign in or refresh your session to continue.',
    tone: 'warn',
  },
  validation_error: {
    badge: 'INVALID',
    title: 'Invalid request',
    message: 'Check the selected asset or timeframe and try again.',
    tone: 'warn',
  },
  no_data: {
    badge: 'NO DATA',
    title: 'No historical candles available',
    message: 'No eligible market segments are ready for this selection yet.',
    tone: 'neutral',
  },
  upstream_error: {
    badge: 'DATA SOURCE',
    title: 'Market data provider unavailable',
    message: 'CoinGecko market data is temporarily unreachable. Please retry.',
    tone: 'warn',
  },
  server_error: {
    badge: 'SERVER',
    title: 'Server error',
    message: 'An unexpected backend error occurred. Please retry.',
    tone: 'danger',
  },
  session_expired: {
    badge: 'EXPIRED',
    title: 'Session expired',
    message: 'Your Train session expired. Start a fresh session to continue.',
    tone: 'warn',
  },
  generic: {
    badge: 'ERROR',
    title: 'Request failed',
    message: 'An unexpected error occurred. Try again shortly.',
    tone: 'danger',
  },
}

export function ErrorStateCard({
  kind,
  title,
  message,
  retryAfterSeconds,
  retryLabel,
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
              <Text style={styles.primaryButtonText}>
                {retryDisabled ? `Wait ${remainingSeconds}s` : (retryLabel ?? 'Retry')}
              </Text>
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
