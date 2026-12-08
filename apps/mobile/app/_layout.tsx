import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as Notifications from 'expo-notifications'
import { router, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import React, { useEffect } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import 'react-native-reanimated'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { BrandIntroOverlay } from '@/src/components/BrandIntroOverlay'
import {
  configureForegroundNotificationHandler,
  extractDeepLinkRouteFromNotificationResponse,
} from '@/src/services/notifications'
import { TapCheckWalletProvider } from '@/src/services/walletAdapter'

const SUNLIT_CANVAS = '#F5F7FB'

const queryClient = new QueryClient()

function routeFromNotificationResponse(response: Notifications.NotificationResponse | null | undefined) {
  const route = extractDeepLinkRouteFromNotificationResponse(response)
  if (!route) {
    return
  }
  const match = route.match(/[?&]mint=([^&]+)/)
  const mint = match?.[1] ? decodeURIComponent(match[1]) : null
  if (mint) {
    router.push({ pathname: '/(tabs)', params: { mint, nonce: String(Date.now()) } })
  }
}

export default function RootLayout() {
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(SUNLIT_CANVAS).catch(() => undefined)
    configureForegroundNotificationHandler()

    void Notifications.getLastNotificationResponseAsync()
      .then((last) => {
        if (last) {
          routeFromNotificationResponse(last)
        }
      })
      .catch(() => undefined)

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      routeFromNotificationResponse(response)
    })

    return () => {
      subscription.remove()
    }
  }, [])

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <TapCheckWalletProvider>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: SUNLIT_CANVAS },
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="xray" options={{ headerShown: false }} />
            </Stack>
            <BrandIntroOverlay />
            <StatusBar style="dark" />
          </TapCheckWalletProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
