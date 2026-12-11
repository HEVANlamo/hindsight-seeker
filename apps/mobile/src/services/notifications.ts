import { isValidSolanaAddress } from '@tapcheck/shared'
import Constants from 'expo-constants'
import {
  AndroidImportance,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  type NotificationResponse,
  type NotificationTriggerInput,
  requestPermissionsAsync,
  SchedulableTriggerInputTypes,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications'
import { Platform } from 'react-native'
import { apiClient } from './apiClient'

export const TAPCHECK_ALERTS_CHANNEL_ID = 'tapcheck-alerts'
export const HINDSIGHT_ALERTS_CHANNEL_ID = TAPCHECK_ALERTS_CHANNEL_ID
const FALLBACK_EAS_PROJECT_ID = '6e6c575d-360d-4575-aacd-b4f2da283380'

let handlerConfigured = false

export function configureForegroundNotificationHandler(): void {
  if (handlerConfigured) {
    return
  }
  handlerConfigured = true
  try {
    setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    })
  } catch {
    // Ignore outside native runtime
  }
}

export async function ensureNotificationPermissions(): Promise<boolean> {
  configureForegroundNotificationHandler()

  if (Platform.OS === 'android') {
    await setNotificationChannelAsync(TAPCHECK_ALERTS_CHANNEL_ID, {
      name: 'Hindsight Price & Exit Alerts',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#30D158',
    }).catch(() => undefined)
  }

  const existing = await getPermissionsAsync()
  if (existing.granted) {
    return true
  }
  if (!existing.canAskAgain) {
    return false
  }
  const requested = await requestPermissionsAsync()
  return requested.granted
}

export interface LocalAlertNotificationInput {
  mint: string
  symbol?: string
  title?: string
  body: string
  delaySeconds?: number
}

export async function triggerLocalAlertNotification(
  input: LocalAlertNotificationInput,
): Promise<string> {
  configureForegroundNotificationHandler()
  const label = input.symbol?.trim() || `${input.mint.slice(0, 4)}...${input.mint.slice(-4)}`
  const title = input.title?.trim() || `Hindsight Alert: ${label}`
  const route = `/xray?mint=${encodeURIComponent(input.mint)}`

  const trigger: NotificationTriggerInput =
    typeof input.delaySeconds === 'number' && input.delaySeconds > 0
      ? {
          type: SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: Math.max(1, Math.round(input.delaySeconds)),
          channelId: Platform.OS === 'android' ? TAPCHECK_ALERTS_CHANNEL_ID : undefined,
        }
      : Platform.OS === 'android'
        ? { channelId: TAPCHECK_ALERTS_CHANNEL_ID }
        : null

  return scheduleNotificationAsync({
    content: {
      title,
      body: input.body,
      sound: 'default',
      data: {
        route,
        mint: input.mint,
        symbol: label,
      },
    },
    trigger,
  })
}

export function extractDeepLinkRouteFromData(
  data: Record<string, unknown> | null | undefined,
): string | null {
  if (!data || typeof data !== 'object') {
    return null
  }

  const rawMint = typeof data.mint === 'string' ? data.mint.trim() : null
  if (rawMint && isValidSolanaAddress(rawMint)) {
    return `/xray?mint=${encodeURIComponent(rawMint)}`
  }

  const rawRoute =
    typeof data.route === 'string'
      ? data.route.trim()
      : typeof data.url === 'string'
        ? data.url.trim()
        : null

  if (!rawRoute) {
    return null
  }

  const match = rawRoute.match(/[?&]mint=([1-9A-HJ-NP-Za-km-z]{32,44})/)
  if (match && match[1] && isValidSolanaAddress(match[1])) {
    return `/xray?mint=${encodeURIComponent(match[1])}`
  }

  return null
}

export function extractDeepLinkRouteFromNotificationResponse(
  response: NotificationResponse | null | undefined,
): string | null {
  const data = response?.notification?.request?.content?.data
  return extractDeepLinkRouteFromData(data)
}

export interface RegisterPushTokenOptions {
  api?: Pick<typeof apiClient, 'registerPushToken'>
  alertToken?: string
}

/**
 * Requests notification permissions, resolves the Expo Push Token (failing gracefully
 * on emulators/non-FCM devices), and registers it with the Hindsight backend for walletAddress.
 */
export async function getAndRegisterExpoPushToken(
  walletAddress: string,
  apiOrOpts?: Pick<typeof apiClient, 'registerPushToken'> | RegisterPushTokenOptions,
  extraOpts?: { alertToken?: string },
): Promise<string | null> {
  const trimmedWallet = walletAddress.trim()
  if (!trimmedWallet || !isValidSolanaAddress(trimmedWallet)) {
    return null
  }

  const isLegacyApiArg =
    apiOrOpts !== undefined &&
    typeof (apiOrOpts as Pick<typeof apiClient, 'registerPushToken'>).registerPushToken === 'function'
  const api = isLegacyApiArg
    ? (apiOrOpts as Pick<typeof apiClient, 'registerPushToken'>)
    : ((apiOrOpts as RegisterPushTokenOptions | undefined)?.api ?? apiClient)
  const alertToken = isLegacyApiArg
    ? extraOpts?.alertToken
    : ((apiOrOpts as RegisterPushTokenOptions | undefined)?.alertToken ?? extraOpts?.alertToken)

  try {
    const granted = await ensureNotificationPermissions()
    if (!granted) {
      return null
    }

    const easExtra = (
      Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined
    )?.eas
    const projectId =
      typeof easExtra?.projectId === 'string' && easExtra.projectId.trim().length > 0
        ? easExtra.projectId.trim()
        : FALLBACK_EAS_PROJECT_ID

    const tokenResponse = await getExpoPushTokenAsync({ projectId })
    const expoPushToken =
      typeof tokenResponse?.data === 'string' ? tokenResponse.data.trim() : ''
    if (!expoPushToken) {
      return null
    }

    const trimmedToken = alertToken?.trim()
    if (trimmedToken) {
      await api.registerPushToken(
        {
          walletAddress: trimmedWallet,
          expoPushToken,
        },
        { alertToken: trimmedToken },
      )
    } else {
      await api.registerPushToken({
        walletAddress: trimmedWallet,
        expoPushToken,
      })
    }

    return expoPushToken
  } catch {
    return null
  }
}
