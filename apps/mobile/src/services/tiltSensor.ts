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
  calibrationSamples?: number
  smoothingAlpha?: number
}

export interface UseTiltPredictResult {
  available: boolean
  tiltProgress: SharedValue<number>
  permissionStatus: TiltPermissionStatus
  requestPermission: () => Promise<boolean>
  recalibrate: () => void
  calibratedBaselineX: number
  isCalibrating: boolean
}

export const TILT_DEADZONE = 0.14
export const TILT_COMMIT_THRESHOLD = 0.48
export const TILT_HOLD_COMMIT_MS = 280
export const TILT_CALIBRATION_SAMPLES = 5
export const TILT_SMOOTHING_ALPHA = 0.28
export const TILT_NEUTRAL_SETTLE_SAMPLES = 2
export const TILT_MAX_PLAUSIBLE_G = 2.5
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

function computeTrimmedMean(samples: readonly number[]): number {
  if (samples.length === 0) return 0
  if (samples.length >= 5) {
    const sorted = [...samples].sort((a, b) => a - b)
    const middle = sorted.slice(1, sorted.length - 1)
    const sum = middle.reduce((acc, v) => acc + v, 0)
    return sum / middle.length
  }
  const sum = samples.reduce((acc, v) => acc + v, 0)
  return sum / samples.length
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
 * Accelerometer-driven tilt-to-predict hook with multi-sample neutral calibration,
 * low-pass EMA smoothing, deadzone + hysteresis neutral-return latch, and zero
 * listener churn across lock state transitions.
 */
export function useTiltPredict({
  enabled,
  locked,
  onCommit,
  sensitivityThreshold = TILT_COMMIT_THRESHOLD,
  deadzone = TILT_DEADZONE,
  holdCommitMs = TILT_HOLD_COMMIT_MS,
  calibrateOnStart = false,
  calibrationSamples = TILT_CALIBRATION_SAMPLES,
  smoothingAlpha = TILT_SMOOTHING_ALPHA,
}: UseTiltPredictOptions): UseTiltPredictResult {
  const [available, setAvailable] = useState(false)
  const [permissionStatus, setPermissionStatus] = useState<TiltPermissionStatus>('undetermined')
  const [calibratedBaselineX, setCalibratedBaselineX] = useState(0)
  const [isCalibrating, setIsCalibrating] = useState(false)

  const effectiveDeadzone = Math.max(0.04, Math.min(0.35, deadzone))
  const effectiveThreshold = Math.max(effectiveDeadzone + 0.08, Math.min(0.9, sensitivityThreshold))
  const effectiveHoldMs = Math.max(120, holdCommitMs)
  const effectiveCalibrationSamples = Math.max(1, Math.min(20, Math.floor(calibrationSamples)))
  const effectiveAlpha = Math.max(0.05, Math.min(1, smoothingAlpha))

  const tiltProgress = useSharedValue(0)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const subscriptionGenRef = useRef(0)
  const onCommitRef = useRef(onCommit)
  const lockedRef = useRef(locked)
  const deadzoneRef = useRef(effectiveDeadzone)
  const thresholdRef = useRef(effectiveThreshold)
  const holdMsRef = useRef(effectiveHoldMs)
  const calibrationCountRef = useRef(effectiveCalibrationSamples)
  const smoothingAlphaRef = useRef(effectiveAlpha)

  const holdDirectionRef = useRef<DailyCandleOutcome | null>(null)
  const holdStartMsRef = useRef<number>(0)
  const committedThisTiltRef = useRef(false)
  const neutralSettleCountRef = useRef(0)
  const baselineXRef = useRef(0)
  const smoothedDeltaRef = useRef(0)
  const hasSmoothedRef = useRef(false)
  const needsCalibrationRef = useRef(calibrateOnStart)
  const calibrationBufferRef = useRef<number[]>([])

  useEffect(() => {
    onCommitRef.current = onCommit
  }, [onCommit])

  useEffect(() => {
    deadzoneRef.current = effectiveDeadzone
    thresholdRef.current = effectiveThreshold
    holdMsRef.current = effectiveHoldMs
    calibrationCountRef.current = effectiveCalibrationSamples
    smoothingAlphaRef.current = effectiveAlpha
  }, [
    effectiveAlpha,
    effectiveCalibrationSamples,
    effectiveDeadzone,
    effectiveHoldMs,
    effectiveThreshold,
  ])

  useEffect(() => {
    lockedRef.current = locked
    const releaseThreshold = Math.min(effectiveDeadzone * 0.85, effectiveThreshold * 0.45)
    holdDirectionRef.current = null
    holdStartMsRef.current = 0
    if (Math.abs(smoothedDeltaRef.current) > releaseThreshold) {
      // Holding tilted across lock release or round transitions must return to neutral first.
      committedThisTiltRef.current = true
      neutralSettleCountRef.current = 0
    }
  }, [effectiveDeadzone, effectiveThreshold, locked])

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
          calibrationBufferRef.current = []
          setIsCalibrating(true)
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
          calibrationBufferRef.current = []
          setIsCalibrating(true)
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
    calibrationBufferRef.current = []
    smoothedDeltaRef.current = 0
    hasSmoothedRef.current = false
    holdDirectionRef.current = null
    holdStartMsRef.current = 0
    committedThisTiltRef.current = false
    neutralSettleCountRef.current = 0
    setIsCalibrating(true)
    tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
  }, [tiltProgress])

  useEffect(() => {
    if (enabled && calibrateOnStart) {
      needsCalibrationRef.current = true
      calibrationBufferRef.current = []
      smoothedDeltaRef.current = 0
      hasSmoothedRef.current = false
    } else if (!enabled) {
      baselineXRef.current = 0
      smoothedDeltaRef.current = 0
      hasSmoothedRef.current = false
      calibrationBufferRef.current = []
      holdDirectionRef.current = null
      holdStartMsRef.current = 0
      committedThisTiltRef.current = false
      neutralSettleCountRef.current = 0
    }
  }, [calibrateOnStart, enabled])

  useEffect(() => {
    if (!enabled || !available || permissionStatus !== 'granted') {
      subscriptionGenRef.current += 1
      holdDirectionRef.current = null
      holdStartMsRef.current = 0
      smoothedDeltaRef.current = 0
      hasSmoothedRef.current = false
      calibrationBufferRef.current = []
      committedThisTiltRef.current = false
      neutralSettleCountRef.current = 0
      setIsCalibrating(false)
      tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      return
    }

    const gen = subscriptionGenRef.current + 1
    subscriptionGenRef.current = gen
    let active = true

    Accelerometer?.setUpdateInterval?.(SAMPLE_INTERVAL_MS)
    const subscription = Accelerometer?.addListener?.((sample) => {
      if (!active || subscriptionGenRef.current !== gen || !enabledRef.current) {
        return
      }
      const rawX = sample?.x
      if (typeof rawX !== 'number' || !Number.isFinite(rawX) || Math.abs(rawX) > TILT_MAX_PLAUSIBLE_G) {
        return
      }

      const adjustedX = adjustAccelerometerXForPlatform(rawX)

      if (needsCalibrationRef.current) {
        if (calibrationBufferRef.current.length === 0) {
          setIsCalibrating(true)
        }
        calibrationBufferRef.current.push(adjustedX)
        tiltProgress.set(0)
        if (calibrationBufferRef.current.length < calibrationCountRef.current) {
          return
        }
        const baseline = computeTrimmedMean(calibrationBufferRef.current)
        calibrationBufferRef.current = []
        needsCalibrationRef.current = false
        baselineXRef.current = baseline
        smoothedDeltaRef.current = 0
        hasSmoothedRef.current = false
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        committedThisTiltRef.current = false
        neutralSettleCountRef.current = 0
        setCalibratedBaselineX(baseline)
        setIsCalibrating(false)
        return
      }

      const rawDelta = adjustedX - baselineXRef.current
      const alpha = smoothingAlphaRef.current
      const smoothed = hasSmoothedRef.current
        ? alpha * rawDelta + (1 - alpha) * smoothedDeltaRef.current
        : alpha * rawDelta
      smoothedDeltaRef.current = smoothed
      hasSmoothedRef.current = true

      const x = smoothed
      const dz = deadzoneRef.current
      const thresh = thresholdRef.current
      const releaseThreshold = Math.min(dz * 0.85, thresh * 0.45)

      const normalized = normalizeTiltInput(x, dz, thresh)
      if (normalized === 0) {
        tiltProgress.set(withSpring(0, { damping: 24, stiffness: 300, overshootClamping: true }))
      } else {
        tiltProgress.set(normalized)
      }

      if (committedThisTiltRef.current) {
        if (Math.abs(x) <= releaseThreshold) {
          neutralSettleCountRef.current += 1
          if (neutralSettleCountRef.current >= TILT_NEUTRAL_SETTLE_SAMPLES) {
            committedThisTiltRef.current = false
            neutralSettleCountRef.current = 0
            holdDirectionRef.current = null
            holdStartMsRef.current = 0
          }
        } else {
          neutralSettleCountRef.current = 0
        }
        return
      }

      if (lockedRef.current) {
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        if (Math.abs(x) > releaseThreshold) {
          committedThisTiltRef.current = true
          neutralSettleCountRef.current = 0
        }
        return
      }

      const direction: DailyCandleOutcome | null =
        x >= thresh ? 'PUMP' : x <= -thresh ? 'DUMP' : null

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

      if (now - holdStartMsRef.current >= holdMsRef.current) {
        committedThisTiltRef.current = true
        neutralSettleCountRef.current = 0
        holdDirectionRef.current = null
        holdStartMsRef.current = 0
        void triggerSelectionHaptic()
        onCommitRef.current(direction)
      }
    })

    return () => {
      active = false
      subscriptionGenRef.current += 1
      subscription?.remove?.()
      holdDirectionRef.current = null
      holdStartMsRef.current = 0
      smoothedDeltaRef.current = 0
      hasSmoothedRef.current = false
      calibrationBufferRef.current = []
      committedThisTiltRef.current = false
      neutralSettleCountRef.current = 0
      setIsCalibrating(false)
    }
  }, [available, enabled, permissionStatus, tiltProgress])

  return {
    available,
    tiltProgress,
    permissionStatus,
    requestPermission,
    recalibrate,
    calibratedBaselineX: enabled ? calibratedBaselineX : 0,
    isCalibrating: enabled && available && permissionStatus === 'granted' ? isCalibrating : false,
  }
}
