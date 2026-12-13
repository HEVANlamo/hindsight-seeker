import type { AlertCondition, SeekerVerifyResponse } from '@tapcheck/shared'
import { useGlobalSearchParams, usePathname } from 'expo-router'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import {
  Gesture,
  GestureDetector,
  type GestureType,
} from 'react-native-gesture-handler'
import Animated, {
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { ScreenErrorBoundary } from '@/src/components/ScreenErrorBoundary'
import { ForecastScreen } from '@/src/screens/ForecastScreen'
import { TrackRecordScreen } from '@/src/screens/TrackRecordScreen'
import { TrainScreen } from '@/src/screens/TrainScreen'
import { WatchScreen, type WatchPrefillAlert } from '@/src/screens/WatchScreen'
import { SUNLIT_COLORS } from '@/src/theme/tokens'

const PagerGestureContext = createContext<React.RefObject<GestureType | undefined> | null>(null)

const ForecastScreenWithHistory = ForecastScreen as React.ComponentType<
  React.ComponentProps<typeof ForecastScreen> & { onOpenTrackRecord?: () => void }
>

export function useOuterSwipeRef(): React.RefObject<GestureType | undefined> | null {
  return useContext(PagerGestureContext)
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0]
  }
  return value
}

export function routeIndexFromPathname(pathname: string): number | null {
  if (
    pathname === '/' ||
    pathname === '/index' ||
    pathname === '/(tabs)' ||
    pathname === '/xray' ||
    pathname === '/shield'
  ) {
    return 0
  }
  if (pathname === '/train') {
    return 1
  }
  if (pathname === '/alerts') {
    return 2
  }
  return null
}

export function MainPagerContainer() {
  const { width: windowWidth } = useWindowDimensions()
  const pageWidth = Math.max(1, windowWidth)
  const reducedMotion = useReducedMotion()

  const pathname = usePathname()
  const globalParams = useGlobalSearchParams<{
    mint?: string | string[]
    symbol?: string | string[]
    nonce?: string | string[]
  }>()

  const mintParam = firstParam(globalParams.mint)?.trim()
  const symbolParam = firstParam(globalParams.symbol)?.trim()
  const nonceParam = firstParam(globalParams.nonce)?.trim()
  const deepLinkKey = `${pathname}:${mintParam ?? ''}:${symbolParam ?? ''}:${nonceParam ?? ''}`

  const initialRouteIndex = routeIndexFromPathname(pathname) ?? 0
  const initialXrayMint = initialRouteIndex === 0 && mintParam ? mintParam : null
  const initialXrayNonce =
    initialRouteIndex === 0 && mintParam ? (nonceParam ?? deepLinkKey) : null
  const initialWatchPrefill: WatchPrefillAlert | null =
    initialRouteIndex === 2 && mintParam
      ? {
          mint: mintParam,
          symbol: symbolParam ?? '',
          nonce: nonceParam ?? deepLinkKey,
        }
      : null

  const [activeIndex, setActiveIndex] = useState<number>(initialRouteIndex)
  const [xrayMint, setXrayMint] = useState<string | null>(initialXrayMint)
  const [xrayNonce, setXrayNonce] = useState<string | number | null>(initialXrayNonce)
  const [watchPrefill, setWatchPrefill] = useState<WatchPrefillAlert | null>(initialWatchPrefill)
  const [verification, setVerification] = useState<SeekerVerifyResponse | null>(null)
  const [watchAlertsCount, setWatchAlertsCount] = useState(0)
  const [trackRecordModalVisible, setTrackRecordModalVisible] = useState<boolean>(
    pathname === '/shield',
  )
  const [prevDeepLinkKey, setPrevDeepLinkKey] = useState<string>(deepLinkKey)

  if (deepLinkKey !== prevDeepLinkKey) {
    setPrevDeepLinkKey(deepLinkKey)
    if (pathname === '/shield') {
      setTrackRecordModalVisible(true)
    } else {
      setTrackRecordModalVisible(false)
    }
    const targetIndex = routeIndexFromPathname(pathname)
    if (targetIndex !== null) {
      setActiveIndex(targetIndex)
      if (targetIndex === 0 && mintParam) {
        setXrayMint(mintParam)
        setXrayNonce(nonceParam ?? deepLinkKey)
      } else if (targetIndex === 2 && mintParam) {
        setWatchPrefill({
          mint: mintParam,
          symbol: symbolParam ?? '',
          nonce: nonceParam ?? deepLinkKey,
        })
      }
    }
  }

  const pagerProgress = useSharedValue(initialRouteIndex)
  const pageWidthSV = useSharedValue(pageWidth)

  const scrollViewRef = useRef<Animated.ScrollView | null>(null)
  const [pagerNativeRef] = useState<React.RefObject<GestureType | undefined>>(() => ({
    current: undefined,
  }))
  const didInitialScrollRef = useRef(false)
  const lastScrolledDeepLinkKeyRef = useRef<string>(deepLinkKey)

  useEffect(() => {
    pageWidthSV.set(pageWidth)
  }, [pageWidth, pageWidthSV])

  const pagerNativeGesture = useMemo(
    () => Gesture.Native().withRef(pagerNativeRef),
    [pagerNativeRef],
  )

  const scrollToPage = useCallback(
    (index: number) => {
      const clampedIndex = Math.max(0, Math.min(2, Math.round(index)))
      setActiveIndex(clampedIndex)
      if (reducedMotion || Platform.OS === 'web') {
        pagerProgress.set(clampedIndex)
      }
      scrollViewRef.current?.scrollTo({
        x: clampedIndex * pageWidth,
        y: 0,
        animated: !reducedMotion,
      })
    },
    [pageWidth, pagerProgress, reducedMotion],
  )

  useEffect(() => {
    if (deepLinkKey === lastScrolledDeepLinkKeyRef.current) {
      return
    }
    lastScrolledDeepLinkKeyRef.current = deepLinkKey

    const targetIndex = routeIndexFromPathname(pathname)
    if (targetIndex !== null) {
      if (reducedMotion || Platform.OS === 'web') {
        pagerProgress.set(targetIndex)
      }
      scrollViewRef.current?.scrollTo({
        x: targetIndex * pageWidth,
        y: 0,
        animated: !reducedMotion,
      })
    }
  }, [deepLinkKey, pageWidth, pagerProgress, pathname, reducedMotion])

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      const width = pageWidthSV.get()
      if (width > 0) {
        pagerProgress.set(event.contentOffset.x / width)
      }
    },
  })

  useAnimatedReaction(
    () => Math.max(0, Math.min(2, Math.round(pagerProgress.get()))),
    (nextIndex, prevIndex) => {
      if (prevIndex !== null && nextIndex !== prevIndex) {
        scheduleOnRN(setActiveIndex, nextIndex)
      }
    },
  )

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextIndex = Math.max(
        0,
        Math.min(2, Math.round(event.nativeEvent.contentOffset.x / pageWidth)),
      )
      pagerProgress.set(nextIndex)
      setActiveIndex(nextIndex)
    },
    [pageWidth, pagerProgress],
  )

  const handlePagerLayout = useCallback(() => {
    if (!didInitialScrollRef.current && initialRouteIndex > 0) {
      didInitialScrollRef.current = true
      scrollViewRef.current?.scrollTo({
        x: initialRouteIndex * pageWidth,
        y: 0,
        animated: false,
      })
    } else {
      didInitialScrollRef.current = true
    }
  }, [initialRouteIndex, pageWidth])

  const handleNavigateToWatch = useCallback(
    (prefill: {
      mint: string
      symbol: string
      targetPriceUsd: number
      condition?: AlertCondition
    }) => {
      setWatchPrefill({
        mint: prefill.mint,
        symbol: prefill.symbol,
        targetPriceUsd: prefill.targetPriceUsd,
        condition: prefill.condition,
        nonce: Date.now(),
      })
      scrollToPage(2)
    },
    [scrollToPage],
  )

  const handleSelectMintFromTrackRecord = useCallback(
    (mint: string) => {
      setXrayMint(mint)
      setXrayNonce(Date.now())
      scrollToPage(0)
    },
    [scrollToPage],
  )

  const handleOpenTrackRecord = useCallback(() => {
    setTrackRecordModalVisible(true)
  }, [])

  const handleCloseTrackRecord = useCallback(() => {
    setTrackRecordModalVisible(false)
  }, [])

  return (
    <View testID="main-pager-container" style={styles.root}>
      <PagerGestureContext.Provider value={pagerNativeRef}>
        <GestureDetector gesture={pagerNativeGesture}>
          <Animated.ScrollView
            ref={scrollViewRef}
            testID="main-pager-scroll"
            horizontal
            scrollEnabled={true}
            pagingEnabled
            bounces={false}
            decelerationRate="fast"
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={scrollHandler}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onLayout={handlePagerLayout}
            contentOffset={{ x: initialRouteIndex * pageWidth, y: 0 }}
            style={styles.pager}
          >
            <View style={[styles.page, { width: pageWidth }]}>
              <ScreenErrorBoundary screenName="Forecast">
                <ForecastScreenWithHistory
                  externalSelectedMint={xrayMint}
                  externalMintNonce={xrayNonce}
                  verification={verification}
                  onVerificationChange={setVerification}
                  onSetTpSlAlert={handleNavigateToWatch}
                  onOpenTrackRecord={handleOpenTrackRecord}
                />
              </ScreenErrorBoundary>
            </View>

            <View style={[styles.page, { width: pageWidth }]}>
              <ScreenErrorBoundary screenName="Train">
                <TrainScreen isActive={activeIndex === 1} />
              </ScreenErrorBoundary>
            </View>

            <View style={[styles.page, { width: pageWidth }]}>
              <ScreenErrorBoundary screenName="Alerts">
                <WatchScreen
                  prefillAlert={watchPrefill}
                  onAlertsCountChange={setWatchAlertsCount}
                />
              </ScreenErrorBoundary>
            </View>
          </Animated.ScrollView>
        </GestureDetector>
      </PagerGestureContext.Provider>

      <FloatingTabBar
        activeIndex={activeIndex}
        pagerProgress={pagerProgress}
        onSelectTab={scrollToPage}
        badges={{
          alerts: watchAlertsCount,
        }}
      />

      <Modal
        testID="track-record-modal"
        visible={trackRecordModalVisible}
        animationType="slide"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={handleCloseTrackRecord}
      >
        <ScreenErrorBoundary screenName="Track Record">
          <TrackRecordScreen
            onClose={handleCloseTrackRecord}
            onSelectMint={(mint) => {
              setTrackRecordModalVisible(false)
              handleSelectMintFromTrackRecord(mint)
            }}
          />
        </ScreenErrorBoundary>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SUNLIT_COLORS.canvas,
  },
  pager: {
    flex: 1,
  },
  page: {
    height: '100%',
  },
})
