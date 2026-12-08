import type { OverallRiskStatus, RiskStatus } from '@tapcheck/shared'

export const SUNLIT_COLORS = {
  canvas: '#F5F7FB',
  background: '#F5F7FB',
  surface: '#FAFBFD',
  elevated: '#FFFFFF',
  recessedTrack: '#E7EDF6',
  border: '#DCE5F2',
  hairline: 'rgba(11, 18, 32, 0.08)',
  textPrimary: '#0B1220',
  textSecondary: '#5B6475',
  textMuted: '#8A94A6',
  attributionText: '#4B5565',
  safe: '#16A34A',
  safeFg: '#15803D',
  safeBg: '#DCFCE7',
  safeAura: '#E0F2FE',
  warn: '#D97706',
  warnFg: '#B45309',
  warnBg: '#FEF3C7',
  danger: '#DC2626',
  dangerFg: '#B91C1C',
  dangerBg: '#FFE4E6',
  accent: '#007AFF',
  accentBg: 'rgba(0, 122, 255, 0.12)',
  liquidTint: 'rgba(255, 255, 255, 0.72)',
  liquidSheetTint: 'rgba(250, 251, 253, 0.94)',
  backdropDim: 'rgba(11, 18, 32, 0.28)',
  specularHighlight: 'rgba(255, 255, 255, 0.94)',
  glassBorder: 'rgba(255, 255, 255, 0.88)',
  glassBorderBright: 'rgba(255, 255, 255, 0.96)',
  segmentPillBg: 'rgba(255, 255, 255, 0.94)',
  dockVeil: 'rgba(255, 255, 255, 0.72)',
  lensGlassBg: 'rgba(255, 255, 255, 0.88)',
} as const

export const OLED_COLORS = {
  background: SUNLIT_COLORS.background,
  surface: SUNLIT_COLORS.surface,
  elevated: SUNLIT_COLORS.elevated,
  recessedTrack: SUNLIT_COLORS.recessedTrack,
  border: SUNLIT_COLORS.border,
  hairline: SUNLIT_COLORS.hairline,
  textPrimary: SUNLIT_COLORS.textPrimary,
  textSecondary: SUNLIT_COLORS.textSecondary,
  textMuted: SUNLIT_COLORS.textMuted,
  attributionText: SUNLIT_COLORS.attributionText,
  safe: SUNLIT_COLORS.safe,
  safeFg: SUNLIT_COLORS.safeFg,
  safeBg: SUNLIT_COLORS.safeBg,
  safeAura: SUNLIT_COLORS.safeAura,
  warn: SUNLIT_COLORS.warn,
  warnFg: SUNLIT_COLORS.warnFg,
  warnBg: SUNLIT_COLORS.warnBg,
  danger: SUNLIT_COLORS.danger,
  dangerFg: SUNLIT_COLORS.dangerFg,
  dangerBg: SUNLIT_COLORS.dangerBg,
  accent: SUNLIT_COLORS.accent,
  accentBg: SUNLIT_COLORS.accentBg,
} as const

export const GLASS_COLORS = {
  canvas: SUNLIT_COLORS.canvas,
  surface: SUNLIT_COLORS.surface,
  elevated: SUNLIT_COLORS.elevated,
  recessedTrack: SUNLIT_COLORS.recessedTrack,
  glassFill: 'rgba(255, 255, 255, 0.86)',
  glassFillElevated: 'rgba(255, 255, 255, 0.92)',
  glassFillSubtle: 'rgba(250, 251, 253, 0.88)',
  dockBg: 'rgba(255, 255, 255, 0.72)',
  sheetBg: 'rgba(250, 251, 253, 0.96)',
  backdropDim: SUNLIT_COLORS.backdropDim,
  glassBorder: SUNLIT_COLORS.glassBorder,
  glassBorderBright: SUNLIT_COLORS.glassBorderBright,
  specularHighlight: SUNLIT_COLORS.specularHighlight,
  telegramBlue: '#007AFF',
  telegramIndigo: '#007AFF',
  ambientOrbTop: 'rgba(224, 242, 254, 0.78)',
  ambientOrbMid: 'rgba(220, 252, 231, 0.45)',
  ambientOrbLow: 'rgba(245, 247, 251, 0)',
  hairline: SUNLIT_COLORS.hairline,
  border: SUNLIT_COLORS.border,
  liquidTint: SUNLIT_COLORS.liquidTint,
  liquidSheetTint: SUNLIT_COLORS.liquidSheetTint,
  dockBorder: 'rgba(255, 255, 255, 0.88)',
  activePillBg: SUNLIT_COLORS.accentBg,
  activePillBorder: 'rgba(0, 122, 255, 0.36)',
  segmentPillBg: SUNLIT_COLORS.segmentPillBg,
} as const

export const TABULAR_NUMS_STYLE = {
  fontVariant: ['tabular-nums'] as const,
}

export const SUNLIT_SHADOWS = {
  card: '0 1px 2px rgba(11, 18, 32, 0.04), 0 6px 18px rgba(11, 18, 32, 0.05)',
  raised: '0 4px 12px rgba(11, 18, 32, 0.07), 0 12px 28px rgba(11, 18, 32, 0.06)',
  overlay: '0 8px 24px rgba(11, 18, 32, 0.12), 0 2px 6px rgba(11, 18, 32, 0.06)',
  pill: '0 1px 3px rgba(11, 18, 32, 0.08)',
} as const

export const SUNLIT_TYPOGRAPHY = {
  largeTitle: {
    fontSize: 32,
    fontWeight: '800' as const,
    letterSpacing: -0.6,
    color: SUNLIT_COLORS.textPrimary,
  },
  title: {
    fontSize: 22,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
    color: SUNLIT_COLORS.textPrimary,
  },
  headline: {
    fontSize: 17,
    fontWeight: '700' as const,
    letterSpacing: -0.2,
    color: SUNLIT_COLORS.textPrimary,
  },
  body: {
    fontSize: 15,
    fontWeight: '400' as const,
    lineHeight: 22,
    color: SUNLIT_COLORS.textPrimary,
  },
  subhead: {
    fontSize: 13,
    fontWeight: '500' as const,
    lineHeight: 18,
    color: SUNLIT_COLORS.textSecondary,
  },
  caption: {
    fontSize: 12,
    fontWeight: '600' as const,
    color: SUNLIT_COLORS.textSecondary,
  },
  micro: {
    fontSize: 11,
    fontWeight: '700' as const,
    letterSpacing: 0.4,
    color: SUNLIT_COLORS.textMuted,
  },
} as const

export const SPECULAR_GRADIENT_COLORS = [
  'rgba(255, 255, 255, 0.92)',
  'rgba(255, 255, 255, 0.35)',
  'rgba(255, 255, 255, 0.72)',
] as const

export const SPRING_PRESETS = {
  press: { damping: 24, stiffness: 360, mass: 0.7 },
  segment: { damping: 34, stiffness: 400, mass: 0.7, overshootClamping: true },
  intro: { damping: 18, stiffness: 240 },
} as const

export const GLASS_RADII = {
  card: 24,
  sheet: 30,
  pill: 999,
  inner: 16,
} as const

export const GLASS_SPACING = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
} as const

export interface RiskPalette {
  fg: string
  bg: string
  border: string
  label: string
}

export function getRiskPalette(status: OverallRiskStatus | RiskStatus): RiskPalette {
  switch (status) {
    case 'SAFE':
      return {
        fg: SUNLIT_COLORS.safeFg,
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.32)',
        label: 'SAFE',
      }
    case 'WARN':
      return {
        fg: SUNLIT_COLORS.warnFg,
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.34)',
        label: 'WARN',
      }
    case 'DANGER':
      return {
        fg: SUNLIT_COLORS.dangerFg,
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.34)',
        label: 'DANGER',
      }
    case 'UNAVAILABLE':
    default:
      return {
        fg: SUNLIT_COLORS.textSecondary,
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        label: 'UNAVAILABLE',
      }
  }
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--'
  }
  const abs = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  if (abs >= 1_000) {
    return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  }
  if (abs >= 1) {
    return `${sign}$${abs.toFixed(2)}`
  }
  if (abs >= 0.0001) {
    return `${sign}$${abs.toFixed(4)}`
  }
  if (abs === 0) {
    return '$0.00'
  }
  return `${sign}$${abs.toPrecision(4)}`
}

export { formatTicker } from '@tapcheck/shared'

export function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--'
  }
  const abs = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  }
  if (abs >= 10_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`
  }
  if (abs >= 1_000) {
    const isWholeDollar = Math.abs(abs - Math.round(abs)) < 0.005
    if (isWholeDollar) {
      return `${sign}$${Math.round(abs).toLocaleString('en-US')}`
    }
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }
  return formatUsd(value)
}

export function formatPct(value: number | null | undefined, includePlus = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--'
  }
  const sign = includePlus && value > 0 ? '+' : ''
  return `${sign}${value.toFixed(2)}%`
}

export function shortenAddress(address: string, chars = 4): string {
  if (!address || address.length <= chars * 2 + 3) {
    return address
  }
  return `${address.slice(0, chars)}...${address.slice(-chars)}`
}
