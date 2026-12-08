import { Ionicons } from '@expo/vector-icons'
import type { OverallRiskStatus } from '@tapcheck/shared'
import { BlurView } from 'expo-blur'
import { LinearGradient } from 'expo-linear-gradient'
import React from 'react'
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native'
import {
  SpringPressable,
  type SpringPressableProps,
} from '@/src/components/SpringPressable'
import {
  GLASS_COLORS,
  GLASS_RADII,
  GLASS_SPACING,
  SPECULAR_GRADIENT_COLORS,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
} from '@/src/theme/tokens'

export type GlassPillTone = 'neutral' | 'accent' | 'safe' | 'warn' | 'danger'
export type GlassCardVariant = 'default' | 'elevated' | 'hero'
export type LiquidGlassVariant = 'default' | 'elevated' | 'dock'

export interface AmbientBackdropProps {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  moodStatus?: OverallRiskStatus | null
}

function getMoodAuroraColors(moodStatus?: OverallRiskStatus | null): readonly [string, string, ...string[]] {
  switch (moodStatus) {
    case 'SAFE':
      return ['rgba(220, 252, 231, 0.85)', 'rgba(224, 242, 254, 0.55)', 'rgba(245, 247, 251, 0)']
    case 'WARN':
      return ['rgba(254, 243, 199, 0.85)', 'rgba(245, 247, 251, 0)']
    case 'DANGER':
      return ['rgba(255, 228, 230, 0.85)', 'rgba(245, 247, 251, 0)']
    default:
      return ['rgba(230, 239, 252, 0.75)', 'rgba(245, 247, 251, 0)']
  }
}

export function AmbientBackdrop({ children, style, moodStatus }: AmbientBackdropProps) {
  const auroraColors = getMoodAuroraColors(moodStatus)
  return (
    <View style={[styles.backdrop, style]}>
      <LinearGradient
        colors={auroraColors}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 0.55 }}
        pointerEvents="none"
        style={styles.topAmbientGradient}
      />
      {children}
    </View>
  )
}

export interface LiquidGlassViewProps extends ViewProps {
  variant?: LiquidGlassVariant
  cornerRadius?: number
  blurRadius?: number
  refractionStrength?: number
  chromaticAberration?: number
  intensity?: number
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

const LIQUID_SPECULAR_SHEEN: readonly [string, string, string] = [
  'rgba(255, 255, 255, 0.72)',
  'rgba(255, 255, 255, 0.16)',
  'rgba(255, 255, 255, 0.04)',
]

export function LiquidGlassView({
  variant = 'default',
  cornerRadius: _cornerRadius,
  blurRadius: _blurRadius = 16,
  refractionStrength: _refractionStrength = 1.0,
  chromaticAberration: _chromaticAberration = 1.6,
  intensity = 80,
  style,
  children,
  ...rest
}: LiquidGlassViewProps) {
  const flattened = StyleSheet.flatten(style)
  const styleRadius = typeof flattened?.borderRadius === 'number' ? flattened.borderRadius : undefined

  const borderColor =
    variant === 'elevated'
      ? SUNLIT_COLORS.glassBorderBright
      : variant === 'dock'
        ? GLASS_COLORS.dockBorder
        : SUNLIT_COLORS.glassBorder

  const isCapsule = variant === 'dock' || (styleRadius !== undefined && styleRadius >= 900)
  const veilStyle = variant === 'dock' ? styles.dockVeil : styles.ceramicVeil

  return (
    <View
      style={[
        styles.liquidGlassBase,
        variant === 'dock' ? styles.liquidGlassDock : null,
        variant === 'elevated' ? styles.liquidGlassElevated : null,
        !isCapsule ? styles.continuousCurve : null,
        { borderColor },
        style,
      ]}
      {...rest}
    >
      <BlurView
        pointerEvents="none"
        intensity={intensity}
        tint="light"
        experimentalBlurMethod="dimezisBlurView"
        style={StyleSheet.absoluteFill}
      />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, veilStyle]} />
      <LinearGradient
        colors={LIQUID_SPECULAR_SHEEN}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <View pointerEvents="none" style={styles.specularRim} />
      {children}
    </View>
  )
}

export interface LiquidGlassSheetProps extends ViewProps {
  intensity?: number
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export function LiquidGlassSheet({
  intensity: _intensity,
  style,
  children,
  ...rest
}: LiquidGlassSheetProps) {
  return (
    <View style={[styles.liquidSheetBase, style]} {...rest}>
      <LinearGradient
        colors={SPECULAR_GRADIENT_COLORS}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={styles.sheetTopSheen}
      />
      <View pointerEvents="none" style={styles.specularRim} />
      {children}
    </View>
  )
}

export interface GlassCardProps extends ViewProps {
  variant?: GlassCardVariant
  children?: React.ReactNode
}

/**
 * Lightweight sunlit frosted porcelain container.
 * Intentionally NEVER renders <BlurView> so cards inside sheets/modals
 * never nest dimezisBlurView on Android.
 */
export function GlassCard({
  variant = 'default',
  style,
  children,
  ...rest
}: GlassCardProps) {
  const variantStyle =
    variant === 'hero'
      ? styles.cardHero
      : variant === 'elevated'
        ? styles.cardElevated
        : styles.cardDefault

  return (
    <View style={[styles.cardBase, variantStyle, style]} {...rest}>
      <View pointerEvents="none" style={styles.specularRim} />
      {children}
    </View>
  )
}

function resolvePillColors(
  tone: GlassPillTone,
  active: boolean,
): { backgroundColor: string; borderColor: string } {
  switch (tone) {
    case 'accent':
      return active
        ? {
            backgroundColor: 'rgba(10, 132, 255, 0.18)',
            borderColor: 'rgba(10, 132, 255, 0.48)',
          }
        : {
            backgroundColor: 'rgba(10, 132, 255, 0.08)',
            borderColor: 'rgba(10, 132, 255, 0.24)',
          }
    case 'safe':
      return active
        ? {
            backgroundColor: SUNLIT_COLORS.safeBg,
            borderColor: 'rgba(22, 163, 74, 0.44)',
          }
        : {
            backgroundColor: 'rgba(220, 252, 231, 0.65)',
            borderColor: 'rgba(22, 163, 74, 0.28)',
          }
    case 'warn':
      return active
        ? {
            backgroundColor: SUNLIT_COLORS.warnBg,
            borderColor: 'rgba(217, 119, 6, 0.46)',
          }
        : {
            backgroundColor: 'rgba(254, 243, 199, 0.65)',
            borderColor: 'rgba(217, 119, 6, 0.28)',
          }
    case 'danger':
      return active
        ? {
            backgroundColor: SUNLIT_COLORS.dangerBg,
            borderColor: 'rgba(220, 38, 38, 0.46)',
          }
        : {
            backgroundColor: 'rgba(255, 228, 230, 0.65)',
            borderColor: 'rgba(220, 38, 38, 0.28)',
          }
    case 'neutral':
    default:
      return active
        ? {
            backgroundColor: 'rgba(255, 255, 255, 0.96)',
            borderColor: 'rgba(11, 18, 32, 0.14)',
          }
        : {
            backgroundColor: 'rgba(255, 255, 255, 0.78)',
            borderColor: SUNLIT_COLORS.border,
          }
  }
}

export interface GlassPillProps extends Omit<SpringPressableProps, 'style'> {
  tone?: GlassPillTone
  active?: boolean
  frosted?: boolean
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export function GlassPill({
  tone = 'neutral',
  active = false,
  frosted = false,
  disabled,
  onPress,
  style,
  children,
  testID,
  accessibilityLabel,
  accessibilityRole,
  ...rest
}: GlassPillProps) {
  const colors = resolvePillColors(tone, active)

  const glassChrome = frosted ? (
    <LinearGradient
      colors={LIQUID_SPECULAR_SHEEN}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  ) : null

  if (!onPress) {
    return (
      <View
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={accessibilityRole}
        style={[
          styles.pillBase,
          colors,
          disabled ? styles.disabled : undefined,
          style,
        ]}
      >
        {glassChrome}
        {children}
      </View>
    )
  }

  return (
    <SpringPressable
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityRole ?? 'button'}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.pillBase,
        colors,
        disabled ? styles.disabled : undefined,
        style,
      ]}
      {...rest}
    >
      {glassChrome}
      {children}
    </SpringPressable>
  )
}

export interface GlassIconButtonProps extends Omit<SpringPressableProps, 'style' | 'children'> {
  label?: string
  iconName?: React.ComponentProps<typeof Ionicons>['name']
  iconSize?: number
  iconColor?: string
  frosted?: boolean
  style?: StyleProp<ViewStyle>
}

export function GlassIconButton({
  label,
  iconName,
  iconSize = 20,
  iconColor = SUNLIT_COLORS.textPrimary,
  frosted = true,
  disabled,
  style,
  ...rest
}: GlassIconButtonProps) {
  return (
    <SpringPressable
      accessibilityRole="button"
      disabled={disabled}
      style={[
        styles.iconButton,
        disabled ? styles.disabled : undefined,
        style,
      ]}
      {...rest}
    >
      {frosted ? (
        <LinearGradient
          colors={LIQUID_SPECULAR_SHEEN}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {iconName ? (
        <Ionicons name={iconName} size={iconSize} color={iconColor} />
      ) : (
        <Text style={styles.iconButtonLabel}>{label ?? ''}</Text>
      )}
    </SpringPressable>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: SUNLIT_COLORS.canvas,
  },
  topAmbientGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 360,
  },
  continuousCurve: {
    borderCurve: 'continuous',
  },
  liquidGlassBase: {
    overflow: 'hidden',
    borderRadius: GLASS_RADII.card,
    borderWidth: 1,
    backgroundColor: 'transparent',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  liquidGlassElevated: {
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  liquidGlassDock: {
    borderRadius: GLASS_RADII.pill,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  dockVeil: {
    backgroundColor: SUNLIT_COLORS.dockVeil,
  },
  ceramicVeil: {
    backgroundColor: GLASS_COLORS.glassFill,
  },
  liquidSheetBase: {
    overflow: 'hidden',
    borderTopLeftRadius: GLASS_RADII.sheet,
    borderTopRightRadius: GLASS_RADII.sheet,
    borderCurve: 'continuous',
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 0,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.liquidSheetTint,
    boxShadow: SUNLIT_SHADOWS.overlay,
  },
  sheetTopSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 72,
    opacity: 0.55,
  },
  cardBase: {
    borderRadius: GLASS_RADII.card,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: GLASS_SPACING.md,
    overflow: 'hidden',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  cardDefault: {
    backgroundColor: GLASS_COLORS.glassFill,
    borderColor: SUNLIT_COLORS.glassBorder,
  },
  cardElevated: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.glassBorderBright,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  cardHero: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.glassBorderBright,
    padding: GLASS_SPACING.lg,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  specularRim: {
    position: 'absolute',
    top: 0,
    left: 14,
    right: 14,
    height: 1,
    backgroundColor: SUNLIT_COLORS.specularHighlight,
  },
  pillBase: {
    overflow: 'hidden',
    minHeight: 36,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  iconButton: {
    overflow: 'hidden',
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.86)',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  iconButtonLabel: {
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.45,
  },
})
