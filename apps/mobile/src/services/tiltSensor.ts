import type { DailyCandleOutcome } from '@tapcheck/shared'
import { Accelerometer } from 'expo-sensors'
import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { type SharedValue, useSharedValue, withSpring } from 'react-native-reanimated'
import { triggerSelectionHaptic } from '@/src/services/haptics'

export interface UseTiltPredictOptions {
  enabled: boolean
  locked: boolean
  onCommit: (pick: DailyCandleOutcome) => void
}

export interface UseTiltPredictResult {
  available: boolean
  tiltProgress: SharedValue<number>
}

export const TILT_DEADZONE = 0.14
export const TILT_COMMIT_THRESHOLD = 0.48
export const TILT_HOLD_COMMIT_MS = 280
const SAMPLE_INTERVAL_MS = 50

/**
 * Normalizes horizontal accelerometer tilt sign per platform so tilting left is always negative
 * and tilting right is always positive (Android reports inverted X relative to iOS).
 */
export function adjustAccelerometerXForPlatform(
  rawX: number,
  platformOs: string = Platform.OS,
): number {
  const adjusted = platformOs === 'android' ? -rawX : rawX
  return adjusted === 0 ? 0 : adjusted
}

export function normalizeTiltInput(x: number): number {
  const absX = Math.abs(x)
  if (!Number.isFinite(x) || absX < TILT_DEADZONE) {
    return 0
  }
  const span = TILT_COMMIT_THRESHOLD - TILT_DEADZONE
  const mag = Math.min(1, Math.max(0, (absX - TILT_DEADZONE) / span))
  return x >= 0 ? mag : -mag
}

/**
 * Automatic Accelerometer-driven tilt-to-predict hook for blind candle cards.
 * Silently reports available=false when sensors are unsupported (e.g. headless emulators).
 */
export function useTiltPredict({
  enabled,
  locked,
  onCommit,
}: UseTiltPredictOptions): UseTiltPredictResult {
  const [available, setAvailable] = useState(false)
  const tiltProgress = useSharedValue(0)
  const onCommitRef = useRef(onCommit)
  const holdDirectionRef = useRef<DailyCandleOutcome | null>(null)
  const holdStartMsRef = useRef<number>(0)
  const committedThisTiltRef = useRef(false)

  useEffect(() => {
    onCommitRef.current = onCommit
  }, [onCommit])

  useEffect(() => {
    let mounted = true
    const check = Accelerometer?.isAvailableAsync?.()
    if (!check) {
      return
    }
    void check
      .then((ok) => {
        if (mounted) {
          setAvailable(Boolean(ok))
        }
      })
      .catch(() => {
        if (mounted) {
          setAvailable(false)
        }
      })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!enabled || locked || !available) {
      holdDirectionRef.current = null
      holdStartMsRef.current = 0
      committedThisTiltRef.current = false
      tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      return
    }

    Accelerometer?.setUpdateInterval?.(SAMPLE_INTERVAL_MS)
    const subscription = Accelerometer?.addListener?.(({ x: rawX }) => {
      const x = adjustAccelerometerXForPlatform(rawX)
      const normalized = normalizeTiltInput(x)
      if (normalized === 0) {
        tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      } else {
        tiltProgress.set(normalized)
      }

      if (committedThisTiltRef.current) {
        if (Math.abs(x) < TILT_DEADZONE) {
          committedThisTiltRef.current = false
          holdDirectionRef.current = null
          holdStartMsRef.current = 0
        }
        return
      }

      const direction: DailyCandleOutcome | null =
        x >= TILT_COMMIT_THRESHOLD ? 'PUMP' : x <= -TILT_COMMIT_THRESHOLD ? 'DUMP' : null

      if (!direction) {
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        return
      }

      const now = Date.now()
      if (holdDirectionRef.current !== direction) {
        holdDirectionRef.current = direction
        holdStartMsRef.current = now
        return
      }

      if (now - holdStartMsRef.current >= TILT_HOLD_COMMIT_MS) {
        committedThisTiltRef.current = true
        holdDirectionRef.current = null
        void triggerSelectionHaptic()
        onCommitRef.current(direction)
      }
    })

    return () => {
      subscription?.remove?.()
    }
  }, [available, enabled, locked, tiltProgress])

  return {
    available,
    tiltProgress,
  }
}
