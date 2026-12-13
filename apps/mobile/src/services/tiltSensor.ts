import type { DailyCandleOutcome } from '@tapcheck/shared'
import { Accelerometer } from 'expo-sensors'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { type SharedValue, useSharedValue, withSpring } from 'react-native-reanimated'
import { triggerSelectionHaptic } from '@/src/services/haptics'

export type TiltPermissionStatus = 'granted' | 'undetermined' | 'denied' | 'unavailable'

export interface UseTiltPredictOptions {
  enabled: boolean
  locked: boolean
  onCommit: (pick: DailyCandleOutcome) => void
  sensitivityThreshold?: number
  deadzone?: number
  holdCommitMs?: number
  calibrateOnStart?: boolean
}

export interface UseTiltPredictResult {
  available: boolean
  tiltProgress: SharedValue<number>
  permissionStatus: TiltPermissionStatus
  requestPermission: () => Promise<boolean>
  recalibrate: () => void
  calibratedBaselineX: number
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

export function normalizeTiltInput(
  x: number,
  deadzone: number = TILT_DEADZONE,
  commitThreshold: number = TILT_COMMIT_THRESHOLD,
): number {
  const effectiveDeadzone = Math.max(0.02, deadzone)
  const effectiveThreshold = Math.max(effectiveDeadzone + 0.05, commitThreshold)
  const absX = Math.abs(x)
  if (!Number.isFinite(x) || absX < effectiveDeadzone) {
    return 0
  }
  const span = effectiveThreshold - effectiveDeadzone
  const mag = Math.min(1, Math.max(0, (absX - effectiveDeadzone) / span))
  return x >= 0 ? mag : -mag
}

interface SensorPermissionsApi {
  getPermissionsAsync?: () => Promise<{ status?: string; granted?: boolean }>
  requestPermissionsAsync?: () => Promise<{ status?: string; granted?: boolean }>
}

interface WebDeviceMotionGlobal {
  DeviceMotionEvent?: {
    requestPermission?: () => Promise<'granted' | 'denied'>
  }
}

/**
 * Automatic Accelerometer-driven tilt-to-predict hook with optional neutral calibration,
 * configurable sensitivity/deadzone, single-trigger neutral-return latch, and iOS/Android
 * sensor permission handling.
 */
export function useTiltPredict({
  enabled,
  locked,
  onCommit,
  sensitivityThreshold = TILT_COMMIT_THRESHOLD,
  deadzone = TILT_DEADZONE,
  holdCommitMs = TILT_HOLD_COMMIT_MS,
  calibrateOnStart = false,
}: UseTiltPredictOptions): UseTiltPredictResult {
  const [available, setAvailable] = useState(false)
  const [permissionStatus, setPermissionStatus] = useState<TiltPermissionStatus>('undetermined')
  const [calibratedBaselineX, setCalibratedBaselineX] = useState(0)

  const tiltProgress = useSharedValue(0)
  const onCommitRef = useRef(onCommit)
  const holdDirectionRef = useRef<DailyCandleOutcome | null>(null)
  const holdStartMsRef = useRef<number>(0)
  const committedThisTiltRef = useRef(false)
  const baselineXRef = useRef(0)
  const needsCalibrationRef = useRef(calibrateOnStart)

  const effectiveDeadzone = Math.max(0.04, Math.min(0.35, deadzone))
  const effectiveThreshold = Math.max(effectiveDeadzone + 0.08, Math.min(0.9, sensitivityThreshold))
  const effectiveHoldMs = Math.max(120, holdCommitMs)

  useEffect(() => {
    onCommitRef.current = onCommit
  }, [onCommit])

  useEffect(() => {
    let mounted = true
    const check = Accelerometer?.isAvailableAsync?.()
    if (!check) {
      void Promise.resolve().then(() => {
        if (mounted) {
          setPermissionStatus('unavailable')
        }
      })
      return () => {
        mounted = false
      }
    }
    void check
      .then(async (ok) => {
        if (!mounted) return
        const isOk = Boolean(ok)
        setAvailable(isOk)
        if (!isOk) {
          setPermissionStatus('unavailable')
          return
        }
        const sensorApi = Accelerometer as unknown as SensorPermissionsApi
        if (typeof sensorApi.getPermissionsAsync === 'function') {
          try {
            const perm = await sensorApi.getPermissionsAsync()
            if (!mounted) return
            if (perm.granted || perm.status === 'granted') {
              setPermissionStatus('granted')
            } else if (perm.status === 'denied') {
              setPermissionStatus('denied')
            } else {
              setPermissionStatus('undetermined')
            }
          } catch {
            if (mounted) setPermissionStatus('granted')
          }
        } else {
          const webMotion = (globalThis as unknown as WebDeviceMotionGlobal).DeviceMotionEvent
          if (Platform.OS === 'web' && typeof webMotion?.requestPermission === 'function') {
            setPermissionStatus('undetermined')
          } else {
            setPermissionStatus('granted')
          }
        }
      })
      .catch(() => {
        if (mounted) {
          setAvailable(false)
          setPermissionStatus('unavailable')
        }
      })
    return () => {
      mounted = false
    }
  }, [])

  const requestPermission = useCallback(async (): Promise<boolean> => {
    const sensorApi = Accelerometer as unknown as SensorPermissionsApi
    if (typeof sensorApi?.requestPermissionsAsync === 'function') {
      try {
        const res = await sensorApi.requestPermissionsAsync()
        const granted = Boolean(res.granted || res.status === 'granted')
        setPermissionStatus(granted ? 'granted' : 'denied')
        if (granted) {
          needsCalibrationRef.current = true
        }
        return granted
      } catch {
        setPermissionStatus('denied')
        return false
      }
    }

    const webMotion = (globalThis as unknown as WebDeviceMotionGlobal).DeviceMotionEvent
    if (Platform.OS === 'web' && typeof webMotion?.requestPermission === 'function') {
      try {
        const state = await webMotion.requestPermission()
        const granted = state === 'granted'
        setPermissionStatus(granted ? 'granted' : 'denied')
        if (granted) {
          needsCalibrationRef.current = true
        }
        return granted
      } catch {
        setPermissionStatus('denied')
        return false
      }
    }

    setPermissionStatus(available ? 'granted' : 'unavailable')
    return available
  }, [available])

  const recalibrate = useCallback(() => {
    needsCalibrationRef.current = true
    holdDirectionRef.current = null
    holdStartMsRef.current = 0
    committedThisTiltRef.current = false
    tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
  }, [tiltProgress])

  useEffect(() => {
    if (enabled && calibrateOnStart) {
      needsCalibrationRef.current = true
    } else if (!enabled) {
      baselineXRef.current = 0
      committedThisTiltRef.current = false
    }
  }, [calibrateOnStart, enabled])

  useEffect(() => {
    if (!enabled || !available || permissionStatus === 'denied') {
      holdDirectionRef.current = null
      holdStartMsRef.current = 0
      tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      return
    }

    Accelerometer?.setUpdateInterval?.(SAMPLE_INTERVAL_MS)
    const subscription = Accelerometer?.addListener?.(({ x: rawX }) => {
      const adjustedX = adjustAccelerometerXForPlatform(rawX)

      if (needsCalibrationRef.current) {
        needsCalibrationRef.current = false
        baselineXRef.current = adjustedX
        setCalibratedBaselineX(adjustedX)
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        committedThisTiltRef.current = false
        tiltProgress.set(0)
        return
      }

      const x = adjustedX - baselineXRef.current
      const normalized = normalizeTiltInput(x, effectiveDeadzone, effectiveThreshold)
      if (normalized === 0) {
        tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      } else {
        tiltProgress.set(normalized)
      }

      if (committedThisTiltRef.current) {
        if (Math.abs(x) < effectiveDeadzone) {
          committedThisTiltRef.current = false
          holdDirectionRef.current = null
          holdStartMsRef.current = 0
        }
        return
      }

      if (locked) {
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        return
      }

      const direction: DailyCandleOutcome | null =
        x >= effectiveThreshold ? 'PUMP' : x <= -effectiveThreshold ? 'DUMP' : null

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

      if (now - holdStartMsRef.current >= effectiveHoldMs) {
        committedThisTiltRef.current = true
        holdDirectionRef.current = null
        void triggerSelectionHaptic()
        onCommitRef.current(direction)
      }
    })

    return () => {
      subscription?.remove?.()
    }
  }, [
    available,
    effectiveDeadzone,
    effectiveHoldMs,
    effectiveThreshold,
    enabled,
    locked,
    permissionStatus,
    tiltProgress,
  ])

  return {
    available,
    tiltProgress,
    permissionStatus,
    requestPermission,
    recalibrate,
    calibratedBaselineX: enabled ? calibratedBaselineX : 0,
  }
}
