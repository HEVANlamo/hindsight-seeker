import { ConfigContext, ExpoConfig } from 'expo/config'

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Hindsight',
  slug: 'tapcheck',
  version: '5.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'tapcheck',
  userInterfaceStyle: 'light',
  backgroundColor: '#F5F7FB',
  androidStatusBar: {
    barStyle: 'dark-content',
    backgroundColor: 'transparent',
    translucent: true,
  },
  owner: 'hevanlamo',
  ios: {
    supportsTablet: true,
  },
  android: {
    package: 'com.tapcheck.app',
    versionCode: 13,
    backgroundColor: '#F5F7FB',
    userInterfaceStyle: 'light',
    adaptiveIcon: {
      backgroundColor: '#F5F7FB',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
    predictiveBackGestureEnabled: false,
  },
  web: {
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    [
      'expo-dev-client',
      {
        showMenuAtLaunch: false,
        skipOnboarding: true,
      },
    ],
    'expo-font',
    'expo-router',
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 200,
        resizeMode: 'contain',
        backgroundColor: '#F5F7FB',
        dark: {
          backgroundColor: '#F5F7FB',
        },
      },
    ],
    'expo-web-browser',
    [
      'expo-share-intent',
      {
        androidIntentFilters: ['text/*'],
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission: 'Allow Hindsight to use your camera to scan Solana token QR codes.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'Allow Hindsight to select QR code images from your gallery.',
        microphonePermission: false,
      },
    ],
    [
      'expo-notifications',
      {
        color: '#30D158',
      },
    ],
    'expo-sharing',
    [
      'react-native-android-widget',
      {
        widgets: [
          {
            name: 'TapCheckWidget',
            label: 'Hindsight Exit Radar',
            minWidth: '250dp',
            minHeight: '110dp',
            targetCellWidth: 4,
            targetCellHeight: 2,
            description: 'Live Neural TP/SL exit signals powered by CoinGecko',
            updatePeriodMillis: 1800000,
          },
        ],
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          buildArchs: ['arm64-v8a', 'x86_64'],
          extraProguardRules:
            '-keep class com.solana.mobilewalletadapter.** { *; }\n-keep class com.solanamobile.** { *; }\n-keep class com.reactnativeandroidwidget.** { *; }',
        },
      },
    ],
  ],
  experiments: {
    reactCompiler: true,
    typedRoutes: true,
  },
  extra: {
    router: {
      asyncRoutes: {
        web: true,
      },
    },
    eas: {
      projectId: '6e6c575d-360d-4575-aacd-b4f2da283380',
    },
  },
})
