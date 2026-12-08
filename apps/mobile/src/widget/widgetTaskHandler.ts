import React from 'react'
import {
  registerWidgetTaskHandler,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget'
import { TapCheckWidget } from './TapCheckWidget'
import { getPinnedWidgetSnapshot } from './widgetStorage'

export async function handleTapCheckWidgetTask(props: WidgetTaskHandlerProps): Promise<void> {
  const { widgetAction, renderWidget } = props

  switch (widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED': {
      const snapshot = await getPinnedWidgetSnapshot()
      renderWidget(React.createElement(TapCheckWidget, { snapshot }))
      break
    }
    case 'WIDGET_CLICK': {
      const snapshot = await getPinnedWidgetSnapshot()
      renderWidget(React.createElement(TapCheckWidget, { snapshot }))
      break
    }
    case 'WIDGET_DELETED':
    default:
      break
  }
}

let isRegistered = false

export function registerTapCheckWidgetTaskHandler(): void {
  if (isRegistered) {
    return
  }
  isRegistered = true
  try {
    registerWidgetTaskHandler(handleTapCheckWidgetTask)
  } catch {
    // No-op if invoked in an environment without the native widget bridge
  }
}
