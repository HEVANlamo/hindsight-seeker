import React from 'react'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'

vi.mock('expo', () => ({
  requireNativeView: vi.fn(() => {
    const MockNativeView = ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('View', props, children as React.ReactNode)
    MockNativeView.displayName = 'MockNativeView'
    return MockNativeView
  }),
  requireOptionalNativeModule: vi.fn(() => null),
  requireNativeModule: vi.fn(() => ({})),
  registerRootComponent: vi.fn(),
  isRunningInExpoGo: vi.fn(() => false),
  useEvent: vi.fn(),
  useEventListener: vi.fn(),
}))

vi.mock('expo-asset', () => {
  class MockAsset {
    uri = 'file:///mock-asset.png'
    localUri = 'file:///mock-asset.png'
    downloaded = true
    static fromModule = vi.fn(() => new MockAsset())
    static fromMetadata = vi.fn(() => new MockAsset())
    static loadAsync = vi.fn(async () => [new MockAsset()])
    downloadAsync = vi.fn(async () => this)
  }
  return {
    Asset: MockAsset,
    useAssets: vi.fn(() => [[new MockAsset()], undefined]),
  }
})

vi.mock('react-native-worklets', () => ({
  scheduleOnRN: <T extends (...args: never[]) => unknown>(
    fn: T,
    ...args: Parameters<T>
  ): ReturnType<T> | undefined => {
    if (typeof fn === 'function') {
      return fn(...args) as ReturnType<T>
    }
    return undefined
  },
  scheduleOnUI: <T extends (...args: never[]) => unknown>(
    fn: T,
    ...args: Parameters<T>
  ): void => {
    if (typeof fn === 'function') {
      fn(...args)
    }
  },
  createSerializable: <T>(val: T): T => val,
  isSynchronizable: () => false,
  isShareableRef: () => false,
  makeShareable: <T>(val: T): T => val,
  makeShareableCloneRecursive: <T>(val: T): T => val,
}))

vi.mock('expo-blur', () => ({
  BlurView: ({ children, ...props }: Record<string, unknown>) =>
    React.createElement('View', props, children as React.ReactNode),
}))

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: Record<string, unknown>) =>
    React.createElement('View', props, children as React.ReactNode),
}))

vi.mock('react-native-svg', () => {
  const createSvgElement = (name: string) => {
    const Component = ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name, props, children as React.ReactNode)
    Component.displayName = name
    return Component
  }
  const Svg = createSvgElement('Svg')
  return {
    default: Svg,
    Svg,
    Path: createSvgElement('Path'),
    Polyline: createSvgElement('Polyline'),
    Line: createSvgElement('Line'),
    Circle: createSvgElement('Circle'),
    Rect: createSvgElement('Rect'),
    Defs: createSvgElement('Defs'),
    LinearGradient: createSvgElement('SvgLinearGradient'),
    Stop: createSvgElement('Stop'),
    G: createSvgElement('G'),
  }
})

function createMockIconFamily(familyName: string) {
  const Icon = React.forwardRef<unknown, Record<string, unknown>>((props, ref) => {
    const { size = 20, color = '#F8FAFC', style, children, ...rest } = props
    return React.createElement(
      'Text',
      {
        ref,
        selectable: false,
        ...rest,
        style: [{ fontSize: size, color }, style],
      },
      children as React.ReactNode,
    )
  })
  Icon.displayName = familyName
  return Icon
}

vi.mock('@expo/vector-icons', () => {
  const Ionicons = createMockIconFamily('Ionicons')
  return {
    Ionicons,
    MaterialIcons: createMockIconFamily('MaterialIcons'),
    MaterialCommunityIcons: createMockIconFamily('MaterialCommunityIcons'),
    Feather: createMockIconFamily('Feather'),
    FontAwesome: createMockIconFamily('FontAwesome'),
    FontAwesome5: createMockIconFamily('FontAwesome5'),
    AntDesign: createMockIconFamily('AntDesign'),
    Entypo: createMockIconFamily('Entypo'),
    Octicons: createMockIconFamily('Octicons'),
    SimpleLineIcons: createMockIconFamily('SimpleLineIcons'),
    createIconSet: () => Ionicons,
  }
})

vi.mock('@expo/vector-icons/Ionicons', () => ({
  default: createMockIconFamily('Ionicons'),
}))

vi.mock('expo-camera', () => ({
  CameraView: (props: Record<string, unknown>) => React.createElement('CameraView', props),
  useCameraPermissions: () => [
    { granted: false, canAskAgain: true, status: 'denied', expires: 'never' },
    vi.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied', expires: 'never' })),
  ],
}))

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: {
        eas: {
          projectId: '6e6c575d-360d-4575-aacd-b4f2da283380',
        },
      },
    },
  },
}))

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  scheduleNotificationAsync: vi.fn(async () => 'notif-id-1'),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: 'ExponentPushToken[mock-token]' })),
}))

vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
  manipulateAsync: vi.fn(),
}))

vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: vi.fn(async () => ({ canceled: true, assets: null })),
}))

vi.mock('expo-file-system', () => {
  class MockFile {
    uri: string
    constructor(...uris: string[]) {
      this.uri = `file:///mock-cache/${uris[uris.length - 1] ?? 'receipt.png'}`
    }
    create = vi.fn()
    write = vi.fn(async () => undefined)
  }
  return {
    File: MockFile,
    Paths: { cache: 'file:///mock-cache' },
  }
})

vi.mock('expo-share-intent', () => ({
  useShareIntent: vi.fn(() => ({
    isReady: true,
    hasShareIntent: false,
    shareIntent: { text: null, webUrl: null, files: null, meta: null },
    resetShareIntent: vi.fn(),
    error: null,
  })),
}))

vi.mock('react-native-android-widget', () => ({
  FlexWidget: ({ children, ...props }: Record<string, unknown>) =>
    React.createElement('FlexWidget', props, children as React.ReactNode),
  TextWidget: (props: Record<string, unknown>) => React.createElement('TextWidget', props),
  SvgWidget: (props: Record<string, unknown>) => React.createElement('SvgWidget', props),
  registerWidgetTaskHandler: vi.fn(),
  requestWidgetUpdate: vi.fn(async () => undefined),
}))

vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Heavy: 'heavy', Medium: 'medium', Light: 'light' },
  notificationAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
}))

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}))

vi.mock('expo-web-browser', () => ({
  openBrowserAsync: vi.fn(async () => ({ type: 'opened' })),
}))

vi.mock('expo-sensors', () => ({
  Accelerometer: {
    isAvailableAsync: vi.fn(async () => false),
    setUpdateInterval: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  },
}))

vi.mock('@react-native-clipboard/clipboard', () => ({
  default: {
    getString: vi.fn(async () => ''),
    setString: vi.fn(),
  },
}))

vi.mock('react-native-view-shot', () => ({
  captureRef: vi.fn(async () => 'file:///tmp/captured-card.png'),
}))

vi.mock('expo-router', () => {
  const router = {
    navigate: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    dismiss: vi.fn(),
    canGoBack: vi.fn(() => false),
    setParams: vi.fn(),
  }
  const Screen = (_props: Record<string, unknown>) => null
  const Stack = Object.assign(
    ({ children }: { children?: React.ReactNode }) =>
      React.createElement('View', null, children),
    { Screen },
  )
  const Tabs = Object.assign(
    ({ children }: { children?: React.ReactNode }) =>
      React.createElement('View', null, children),
    { Screen },
  )
  return {
    router,
    useRouter: () => router,
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => ({}),
    usePathname: () => '/(tabs)',
    useSegments: () => ['(tabs)'],
    Link: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Pressable', props, children as React.ReactNode),
    Redirect: () => null,
    Slot: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('View', null, children),
    Stack,
    Tabs,
  }
})

beforeAll(async () => {
  const { Gesture } = await import('react-native-gesture-handler')
  const currentPan = Gesture?.Pan as unknown as
    | ((() => Record<string, unknown>) & { __tapcheckPatched?: boolean })
    | undefined
  if (Gesture && !currentPan?.__tapcheckPatched) {
    const patchedPan = vi.fn(() => {
      const base = typeof currentPan === 'function' ? currentPan() : {}
      return {
        ...base,
        activeOffsetX: vi.fn().mockReturnThis(),
        activeOffsetY: vi.fn().mockReturnThis(),
        failOffsetX: vi.fn().mockReturnThis(),
        failOffsetY: vi.fn().mockReturnThis(),
        activateAfterLongPress: vi.fn().mockReturnThis(),
        minDistance: vi.fn().mockReturnThis(),
        enabled: vi.fn().mockReturnThis(),
        runOnJS: vi.fn().mockReturnThis(),
        withRef: vi.fn().mockReturnThis(),
        blocksExternalGesture: vi.fn().mockReturnThis(),
        requireExternalGestureToFail: vi.fn().mockReturnThis(),
        simultaneousWithExternalGesture: vi.fn().mockReturnThis(),
        onBegin: vi.fn().mockReturnThis(),
        onStart: vi.fn().mockReturnThis(),
        onUpdate: vi.fn().mockReturnThis(),
        onEnd: vi.fn().mockReturnThis(),
        onFinalize: vi.fn().mockReturnThis(),
      }
    }) as unknown as typeof Gesture.Pan & { __tapcheckPatched?: boolean }
    patchedPan.__tapcheckPatched = true
    Gesture.Pan = patchedPan
  }

  const currentNative = (Gesture as unknown as Record<string, unknown>)?.Native as
    | ((() => Record<string, unknown>) & { __tapcheckPatched?: boolean })
    | undefined
  if (Gesture && !currentNative?.__tapcheckPatched) {
    const patchedNative = vi.fn(() => {
      const base = typeof currentNative === 'function' ? currentNative() : {}
      return {
        ...base,
        enabled: vi.fn().mockReturnThis(),
        disallowInterruption: vi.fn().mockReturnThis(),
        shouldCancelWhenOutside: vi.fn().mockReturnThis(),
        withRef: vi.fn().mockReturnThis(),
        blocksExternalGesture: vi.fn().mockReturnThis(),
        requireExternalGestureToFail: vi.fn().mockReturnThis(),
        simultaneousWithExternalGesture: vi.fn().mockReturnThis(),
        onBegin: vi.fn().mockReturnThis(),
        onStart: vi.fn().mockReturnThis(),
        onUpdate: vi.fn().mockReturnThis(),
        onEnd: vi.fn().mockReturnThis(),
        onFinalize: vi.fn().mockReturnThis(),
      }
    }) as unknown as typeof Gesture.Native & { __tapcheckPatched?: boolean }
    patchedNative.__tapcheckPatched = true
    ;(Gesture as unknown as Record<string, unknown>).Native = patchedNative
  }

  const currentTap = Gesture?.Tap as unknown as
    | ((() => Record<string, unknown>) & { __tapcheckPatched?: boolean })
    | undefined
  if (Gesture && !currentTap?.__tapcheckPatched) {
    const patchedTap = vi.fn(() => {
      const base = typeof currentTap === 'function' ? currentTap() : {}
      return {
        ...base,
        maxDistance: vi.fn().mockReturnThis(),
        maxDuration: vi.fn().mockReturnThis(),
        numberOfTaps: vi.fn().mockReturnThis(),
        enabled: vi.fn().mockReturnThis(),
        runOnJS: vi.fn().mockReturnThis(),
        withRef: vi.fn().mockReturnThis(),
        blocksExternalGesture: vi.fn().mockReturnThis(),
        requireExternalGestureToFail: vi.fn().mockReturnThis(),
        simultaneousWithExternalGesture: vi.fn().mockReturnThis(),
        onBegin: vi.fn().mockReturnThis(),
        onStart: vi.fn().mockReturnThis(),
        onEnd: vi.fn().mockReturnThis(),
        onFinalize: vi.fn().mockReturnThis(),
      }
    }) as unknown as typeof Gesture.Tap & { __tapcheckPatched?: boolean }
    patchedTap.__tapcheckPatched = true
    Gesture.Tap = patchedTap
  }

  const currentSim = (Gesture as unknown as Record<string, unknown>)?.Simultaneous as
    | (((...gestures: unknown[]) => unknown) & { __tapcheckPatched?: boolean })
    | undefined
  if (Gesture && !currentSim?.__tapcheckPatched) {
    const patchedSim = vi.fn((...gestures: unknown[]) => ({
      __simultaneous: gestures,
    })) as unknown as typeof Gesture.Simultaneous & { __tapcheckPatched?: boolean }
    patchedSim.__tapcheckPatched = true
    Gesture.Simultaneous = patchedSim
  }
})

beforeEach(async () => {
  const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage')
  await AsyncStorage.clear()
})

afterEach(async () => {
  const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage')
  await AsyncStorage.clear()
})
