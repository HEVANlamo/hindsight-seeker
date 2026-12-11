import {
  type AlertCondition,
  type AlertMetric,
  type AlertRule,
  extractSolanaMintFromInput,
  RISK_THRESHOLDS,
  SAMPLE_MINTS,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import {
  AmbientBackdrop,
  GlassCard,
  GlassPill,
} from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import {
  getOrCreateGuestAlertCredentials,
  type GuestAlertCredentials,
} from '@/src/services/guestIdentity'
import {
  ensureNotificationPermissions,
  triggerLocalAlertNotification,
} from '@/src/services/notifications'
import { useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

type AlertPresetId = 'price_above' | 'price_below' | 'liquidity_below' | 'risk_below'

const ALERT_PRESETS: {
  id: AlertPresetId
  label: string
  metric: AlertMetric
  condition: AlertCondition
  placeholder: string
}[] = [
  {
    id: 'price_above',
    label: 'Target Above ($)',
    metric: 'price_usd',
    condition: 'above',
    placeholder: '1.50',
  },
  {
    id: 'price_below',
    label: 'Stop Below ($)',
    metric: 'price_usd',
    condition: 'below',
    placeholder: '0.80',
  },
  {
    id: 'liquidity_below',
    label: 'Liquidity Below ($)',
    metric: 'liquidity_usd',
    condition: 'below',
    placeholder: '50000',
  },
  {
    id: 'risk_below',
    label: 'Score Below',
    metric: 'risk_score',
    condition: 'below',
    placeholder: '60',
  },
]

export interface AlertsScreenProps {
  prefillMint?: string
  prefillSymbol?: string
  prefillNonce?: string | number
  onOpenMintInXRay?: (mint: string) => void
}

export function AlertsScreen({
  prefillMint,
  prefillSymbol,
  prefillNonce,
  onOpenMintInXRay,
}: AlertsScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()
  const connectedWalletAddress = wallet.account
    ? String(wallet.account.address)
    : null
  const [guestCreds, setGuestCreds] = useState<GuestAlertCredentials | null>(null)
  const guestCredsRef = useRef<GuestAlertCredentials | null>(null)

  const resolveAlertIdentity = useCallback(async (): Promise<{
    ownerId: string
    alertToken?: string
  }> => {
    if (connectedWalletAddress) {
      return { ownerId: connectedWalletAddress }
    }
    if (guestCredsRef.current) {
      return guestCredsRef.current
    }
    const creds = await getOrCreateGuestAlertCredentials()
    guestCredsRef.current = creds
    setGuestCreds(creds)
    return creds
  }, [connectedWalletAddress])

  const [mintInput, setMintInput] = useState(prefillMint ?? SAMPLE_MINTS.JUP)
  const [symbolInput, setSymbolInput] = useState(prefillSymbol ?? 'JUP')
  const [presetId, setPresetId] = useState<AlertPresetId>('price_above')
  const [thresholdInput, setThresholdInput] = useState('1.50')
  const [createSheetOpen, setCreateSheetOpen] = useState(Boolean(prefillMint))

  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [rules, setRules] = useState<AlertRule[]>([])
  const [tier, setTier] = useState<'SEEKER_PRO' | 'FREE'>('FREE')
  const [maxRules, setMaxRules] = useState<number | null>(RISK_THRESHOLDS.FREE_ALERT_LIMIT)
  const [apiError, setApiError] = useState<ApiError | null>(null)
  const [formMessage, setFormMessage] = useState<string | null>(null)
  const [formIsError, setFormIsError] = useState(false)
  const [pushStatus, setPushStatus] = useState<string | null>(null)

  const prefillKey = prefillMint
    ? `${prefillMint}:${prefillSymbol ?? ''}:${prefillNonce ?? ''}`
    : null
  const [prevPrefillKey, setPrevPrefillKey] = useState<string | null>(prefillKey)

  if (prefillKey !== prevPrefillKey) {
    setPrevPrefillKey(prefillKey)
    if (prefillMint) {
      setMintInput(prefillMint)
      if (prefillSymbol) {
        setSymbolInput(prefillSymbol)
      }
      setFormMessage(null)
      setFormIsError(false)
      setCreateSheetOpen(true)
    }
  }

  const loadAlerts = useCallback(async () => {
    setLoading(true)
    setApiError(null)
    try {
      const identity = await resolveAlertIdentity()
      const list = identity.alertToken
        ? await apiClient.listAlerts(identity.ownerId, { alertToken: identity.alertToken })
        : await apiClient.listAlerts(identity.ownerId)
      setRules(list.rules)
      setTier(list.tier)
      setMaxRules(list.maxRules)
    } catch (err) {
      if (isApiError(err)) {
        setApiError(err)
      }
    } finally {
      setLoading(false)
    }
  }, [resolveAlertIdentity])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadAlerts()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadAlerts])

  const selectedPreset =
    ALERT_PRESETS.find((p) => p.id === presetId) ?? ALERT_PRESETS[0]

  const atFreeLimit = maxRules !== null && rules.length >= maxRules

  const handleCreateAlert = async () => {
    setFormMessage(null)
    setFormIsError(false)
    const mint = extractSolanaMintFromInput(mintInput)
    if (!mint) {
      setFormIsError(true)
      setFormMessage('Enter a valid Solana mint address.')
      return
    }
    const threshold = Number(thresholdInput.trim())
    if (!Number.isFinite(threshold) || threshold < 0) {
      setFormIsError(true)
      setFormMessage('Enter a valid numeric threshold.')
      return
    }
    if (atFreeLimit) {
      setFormIsError(true)
      setFormMessage(
        `Free limit (${maxRules}/${maxRules}). Verify Seeker SGT for unlimited alerts.`,
      )
      return
    }

    setSubmitting(true)
    try {
      const identity = await resolveAlertIdentity()
      const payload = {
        walletAddress: identity.ownerId,
        mint,
        symbol: symbolInput.trim() || undefined,
        metric: selectedPreset.metric,
        condition: selectedPreset.condition,
        threshold,
      }
      const created = identity.alertToken
        ? await apiClient.createAlert(payload, { alertToken: identity.alertToken })
        : await apiClient.createAlert(payload)
      setRules(created.list.rules)
      setTier(created.list.tier)
      setMaxRules(created.list.maxRules)
      setFormIsError(false)
      setFormMessage(`Alert created for ${symbolInput.trim() || shortenAddress(mint)}.`)
      setCreateSheetOpen(false)
    } catch (err) {
      setFormIsError(true)
      if (isApiError(err)) {
        setFormMessage(err.message)
      } else {
        setFormMessage('Failed to create alert.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteAlert = async (id: string) => {
    try {
      const identity = await resolveAlertIdentity()
      if (identity.alertToken) {
        await apiClient.deleteAlert(id, identity.ownerId, { alertToken: identity.alertToken })
      } else {
        await apiClient.deleteAlert(id, identity.ownerId)
      }
      setRules((prev) => prev.filter((r) => r.id !== id))
    } catch (err) {
      if (isApiError(err)) {
        setFormIsError(true)
        setFormMessage(err.message)
      }
    }
  }

  const handleTestPushDeepLink = async () => {
    const mint = extractSolanaMintFromInput(mintInput) ?? SAMPLE_MINTS.JUP
    const symbol = symbolInput.trim() || 'JUP'
    setPushStatus(null)
    try {
      await ensureNotificationPermissions().catch(() => false)
      await triggerLocalAlertNotification({
        mint,
        symbol,
        body: `${symbol} alert triggered — tap to open Check.`,
      })
      setPushStatus(
        `Scheduled test alert notification for ${symbol} (Check · ${shortenAddress(mint)}).`,
      )
    } catch {
      setPushStatus(`Notification preview ready for ${symbol}.`)
    }
  }

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} testID="alerts-screen" style={styles.screen}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 116 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            <View style={styles.headerTextCol}>
              <Text style={styles.title}>Alerts</Text>
              <Text testID="alerts-owner-subtitle" style={styles.subtitle}>
                {connectedWalletAddress
                  ? shortenAddress(connectedWalletAddress)
                  : guestCreds
                    ? `Guest · ${shortenAddress(guestCreds.ownerId)}`
                    : 'Watch-only alerts'}
              </Text>
            </View>
            <GlassPill
              testID="alerts-quota-badge"
              tone={tier === 'SEEKER_PRO' ? 'safe' : 'neutral'}
              active={tier === 'SEEKER_PRO'}
              style={styles.quotaPill}
            >
              <Text
                style={[
                  styles.quotaText,
                  tier === 'SEEKER_PRO' && { color: SUNLIT_COLORS.safeFg },
                ]}
              >
                {tier === 'SEEKER_PRO'
                  ? `Seeker Pro · ${rules.length}`
                  : `Free · ${rules.length}/${maxRules ?? 3}`}
              </Text>
            </GlassPill>
          </View>

          <View style={styles.actionRow}>
            <GlassPill
              testID="open-create-alert-sheet"
              tone="accent"
              active
              onPress={() => {
                setFormMessage(null)
                setFormIsError(false)
                setCreateSheetOpen(true)
              }}
              style={styles.newAlertPill}
            >
              <Text style={styles.newAlertText}>New Alert</Text>
            </GlassPill>

            <GlassPill
              testID="test-push-deeplink-button"
              tone="neutral"
              onPress={() => void handleTestPushDeepLink()}
              style={styles.testPushPill}
            >
              <Text style={styles.testPushText}>Test Push</Text>
            </GlassPill>
          </View>

          {atFreeLimit ? (
            <View testID="alert-limit-banner" style={styles.limitBanner}>
              <Text style={styles.limitText}>
                Free limit ({maxRules}/{maxRules}). Verify Seeker SGT for unlimited alerts.
              </Text>
            </View>
          ) : null}

          {pushStatus ? (
            <View testID="push-status-box" style={styles.pushBox}>
              <Text selectable style={styles.pushText}>
                {pushStatus}
              </Text>
              {onOpenMintInXRay ? (
                <SpringPressable
                  accessibilityRole="button"
                  testID="open-alert-xray-button"
                  onPress={() =>
                    onOpenMintInXRay(
                      extractSolanaMintFromInput(mintInput) ?? SAMPLE_MINTS.JUP,
                    )
                  }
                >
                  <Text style={styles.openXrayLink}>Open Forecast →</Text>
                </SpringPressable>
              ) : null}
            </View>
          ) : null}

          {loading ? (
            <GlassCard style={styles.loadingCard}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.subtitle}>Loading alerts...</Text>
            </GlassCard>
          ) : null}

          {!loading && apiError ? (
            <ErrorStateCard
              kind={
                apiError.kind === 'OFFLINE'
                  ? 'offline'
                  : apiError.kind === 'RATE_LIMITED'
                    ? 'rate_limited'
                    : 'generic'
              }
              message={apiError.message}
              retryAfterSeconds={apiError.retryAfterSeconds}
              onRetry={() => void loadAlerts()}
            />
          ) : null}

          {!loading && !apiError ? (
            <GlassCard style={styles.rulesCard}>
              <Text style={styles.sectionLabel}>Active ({rules.length})</Text>
              {rules.length === 0 ? (
                <View style={styles.emptySection}>
                  <Text style={styles.emptyText}>
                    No active alerts.
                  </Text>
                </View>
              ) : (
                <View style={styles.rulesList}>
                  {rules.map((rule, index) => (
                    <View
                      key={rule.id}
                      testID={`alert-rule-${rule.id}`}
                      style={[
                        styles.ruleRow,
                        index > 0 ? styles.ruleRowDivider : undefined,
                      ]}
                    >
                      <SpringPressable
                        accessibilityRole="button"
                        style={styles.ruleInfo}
                        onPress={() => onOpenMintInXRay?.(rule.mint)}
                      >
                        <Text style={styles.ruleTitle}>
                          {rule.symbol ?? shortenAddress(rule.mint)} ·{' '}
                          {rule.condition === 'above' ? 'Above' : 'Below'} {rule.threshold}
                        </Text>
                        <Text style={styles.ruleMint}>{shortenAddress(rule.mint)}</Text>
                      </SpringPressable>

                      <GlassPill
                        testID={`delete-alert-${rule.id}`}
                        tone="danger"
                        onPress={() => void handleDeleteAlert(rule.id)}
                        style={styles.deletePill}
                      >
                        <Text style={styles.deleteBtnText}>Delete</Text>
                      </GlassPill>
                    </View>
                  ))}
                </View>
              )}
            </GlassCard>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        <InteractiveLiquidSheet
          visible={createSheetOpen}
          onClose={() => setCreateSheetOpen(false)}
          title="New Alert"
          subtitle="Price, liquidity, or safety score"
          testID="create-alert-sheet"
          maxHeightRatio={0.88}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.sheetScroll}
          >
            <View style={styles.rowInputs}>
              <TextInput
                testID="alert-mint-input"
                value={mintInput}
                onChangeText={setMintInput}
                placeholder="Solana mint address"
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, styles.mintInput]}
              />
              <TextInput
                testID="alert-symbol-input"
                value={symbolInput}
                onChangeText={setSymbolInput}
                placeholder="Symbol"
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                style={[styles.input, styles.symbolInput]}
              />
            </View>

            <View style={styles.presetsGrid}>
              {ALERT_PRESETS.map((preset) => (
                <GlassPill
                  key={preset.id}
                  testID={`alert-preset-${preset.id}`}
                  tone={presetId === preset.id ? 'accent' : 'neutral'}
                  active={presetId === preset.id}
                  onPress={() => {
                    setPresetId(preset.id)
                    setThresholdInput(preset.placeholder)
                  }}
                  style={styles.presetChip}
                >
                  <Text style={styles.presetChipText}>{preset.label}</Text>
                </GlassPill>
              ))}
            </View>

            <View style={styles.thresholdRow}>
              <Text style={styles.thresholdLabel}>Threshold</Text>
              <TextInput
                testID="alert-threshold-input"
                value={thresholdInput}
                onChangeText={setThresholdInput}
                keyboardType="decimal-pad"
                placeholder={selectedPreset.placeholder}
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                style={[styles.input, styles.thresholdInput]}
              />
            </View>

            {atFreeLimit ? (
              <View testID="create-alert-limit-banner" style={styles.modalLimitBanner}>
                <Text style={styles.limitText}>
                  Free limit ({maxRules}/{maxRules}). Verify Seeker SGT for unlimited alerts.
                </Text>
              </View>
            ) : null}

            {formMessage ? (
              <Text
                selectable
                testID="alert-form-message"
                style={[
                  styles.formMessage,
                  formIsError && { color: SUNLIT_COLORS.dangerFg },
                ]}
              >
                {formMessage}
              </Text>
            ) : null}

            <GlassPill
              testID="create-alert-button"
              tone="accent"
              active
              disabled={submitting}
              onPress={() => void handleCreateAlert()}
              style={styles.createButton}
            >
              <Text style={styles.primaryBtnText}>
                {submitting ? 'Saving...' : 'Save Alert'}
              </Text>
            </GlassPill>
          </ScrollView>
        </InteractiveLiquidSheet>
      </SafeAreaView>
    </AmbientBackdrop>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: SUNLIT_COLORS.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  quotaPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quotaText: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  newAlertPill: {
    flex: 1,
    minHeight: 46,
  },
  newAlertText: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  testPushPill: {
    minHeight: 46,
    paddingHorizontal: 16,
  },
  testPushText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  limitBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
  },
  modalLimitBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
  },
  limitText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
    color: SUNLIT_COLORS.warnFg,
  },
  pushBox: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.34)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 12,
    gap: 6,
  },
  pushText: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textPrimary,
  },
  openXrayLink: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
    textDecorationLine: 'underline',
  },
  loadingCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  rulesCard: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderCurve: 'continuous',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  emptySection: {
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  emptyText: {
    fontSize: 13,
    color: SUNLIT_COLORS.textSecondary,
    lineHeight: 19,
  },
  rulesList: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 12,
  },
  ruleRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  ruleInfo: {
    flex: 1,
    gap: 3,
  },
  ruleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  ruleMint: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textMuted,
  },
  deletePill: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  deleteBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
  },
  sheetScroll: {
    gap: 12,
    paddingBottom: 12,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    minHeight: 44,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 13,
  },
  mintInput: {
    flex: 2,
    fontFamily: 'monospace',
  },
  symbolInput: {
    flex: 1,
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  thresholdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  thresholdLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  thresholdInput: {
    flex: 1,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
  formMessage: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  createButton: {
    minHeight: 48,
    width: '100%',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
})
