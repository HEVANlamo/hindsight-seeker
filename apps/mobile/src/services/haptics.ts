import type { OverallRiskStatus, RiskStatus } from '@tapcheck/shared'
import * as Haptics from 'expo-haptics'

export async function triggerRiskHaptic(status: OverallRiskStatus | RiskStatus): Promise<void> {
  try {
    switch (status) {
      case 'SAFE':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        break
      case 'WARN':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
        break
      case 'DANGER':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
        break
      case 'UNAVAILABLE':
      default:
        await Haptics.selectionAsync()
        break
    }
  } catch {
    // Gracefully ignore when haptics are unavailable (e.g. simulator or tests)
  }
}

export async function triggerSelectionHaptic(): Promise<void> {
  try {
    await Haptics.selectionAsync()
  } catch {
    // Gracefully ignore when haptics are unavailable
  }
}

export async function triggerSuccessHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  } catch {
    // Gracefully ignore when haptics are unavailable
  }
}
