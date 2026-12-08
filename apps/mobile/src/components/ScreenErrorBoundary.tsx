import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { GLASS_SPACING, SUNLIT_COLORS, SUNLIT_SHADOWS } from '@/src/theme/tokens'

export interface ScreenErrorBoundaryProps {
  screenName: string
  onReset?: () => void
  children: React.ReactNode
}

interface ScreenErrorBoundaryState {
  hasError: boolean
  errorMessage: string | null
}

export class ScreenErrorBoundary extends React.Component<ScreenErrorBoundaryProps, ScreenErrorBoundaryState> {
  state: ScreenErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  }

  static getDerivedStateFromError(error: Error): ScreenErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error.',
    }
  }

  componentDidCatch(error: Error) {
    console.error(`[${this.props.screenName}] Render error:`, error)
  }

  private handleRetry = () => {
    this.props.onReset?.()
    this.setState({
      hasError: false,
      errorMessage: null,
    })
  }

  render() {
    if (this.state.hasError) {
      return (
        <AmbientBackdrop>
          <View style={styles.container}>
            <GlassCard testID="screen-error-boundary" style={styles.card}>
              <Text style={styles.badge}>RECOVERY MODE</Text>
              <Text selectable style={styles.title}>
                {this.props.screenName} encountered an error
              </Text>
              {this.state.errorMessage ? (
                <Text selectable style={styles.message}>
                  {this.state.errorMessage}
                </Text>
              ) : null}
              <GlassPill
                testID="error-boundary-retry-button"
                tone="accent"
                active
                onPress={this.handleRetry}
                style={styles.retryPill}
              >
                <Text style={styles.retryText}>Try Again</Text>
              </GlassPill>
            </GlassCard>
          </View>
        </AmbientBackdrop>
      )
    }

    return this.props.children
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: GLASS_SPACING.xl,
  },
  card: {
    gap: GLASS_SPACING.sm,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  badge: {
    color: SUNLIT_COLORS.dangerFg,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  title: {
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  message: {
    color: SUNLIT_COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  retryPill: {
    alignSelf: 'flex-start',
    marginTop: GLASS_SPACING.xs,
  },
  retryText: {
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
})
