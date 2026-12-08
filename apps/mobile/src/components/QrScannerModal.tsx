import { extractSolanaMintFromInput } from '@tapcheck/shared'
import { type BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera'
import React, { useState } from 'react'
import { Linking, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { pickAndDecodeQrFromGallery } from '@/src/services/qrDecoder'
import { GLASS_COLORS, GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS } from '@/src/theme/tokens'

export interface QrScannerModalProps {
  visible: boolean
  onClose: () => void
  onMintDetected: (mint: string) => void
}

export function QrScannerModal({ visible, onClose, onMintDetected }: QrScannerModalProps) {
  const { height: windowHeight } = useWindowDimensions()
  const [permission, requestPermission] = useCameraPermissions()
  const [scanError, setScanError] = useState<string | null>(null)
  const [galleryBusy, setGalleryBusy] = useState(false)
  const [handledLock, setHandledLock] = useState(false)

  const handleClose = () => {
    setScanError(null)
    setHandledLock(false)
    onClose()
  }

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (handledLock) {
      return
    }
    const mint = extractSolanaMintFromInput(result.data)
    if (!mint) {
      setScanError('QR scanned, but no valid Solana mint or token URL was found inside.')
      return
    }
    setHandledLock(true)
    onMintDetected(mint)
    handleClose()
  }

  const handlePickGallery = async () => {
    if (galleryBusy) return
    setGalleryBusy(true)
    setScanError(null)
    try {
      const res = await pickAndDecodeQrFromGallery()
      if (res.permissionDenied) {
        setScanError('Photo library permission is required to read QR screenshots.')
        return
      }
      if (res.canceled) {
        return
      }
      if (!res.mint) {
        setScanError(
          res.rawText
            ? 'QR found in image, but it does not contain a Solana mint address.'
            : 'No readable QR code found in the selected image.',
        )
        return
      }
      onMintDetected(res.mint)
      handleClose()
    } catch {
      setScanError('Unable to decode QR from image.')
    } finally {
      setGalleryBusy(false)
    }
  }

  const permissionDenied = permission !== null && !permission.granted
  const sheetHeight = Math.max(440, Math.round(windowHeight * 0.82))

  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={handleClose}
      title="Scan Solana Token QR"
      subtitle="Point at a Solana mint, Solana Pay, DexScreener, or Pump.fun QR"
      testID="qr-scanner-modal"
      maxHeightRatio={0.88}
      sheetStyle={{ height: sheetHeight }}
      contentStyle={styles.sheetContent}
    >
      {!permission ? (
        <View style={styles.centeredBox}>
          <Text style={styles.infoText}>Checking camera permission...</Text>
        </View>
      ) : permission.granted ? (
        <View style={styles.cameraWrapper}>
          <CameraView
            testID="qr-camera-view"
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleBarcodeScanned}
          />
          <View pointerEvents="none" style={styles.reticleOverlay}>
            <View style={styles.reticleFrame} />
            <View style={styles.reticleHintPill}>
              <Text style={styles.reticleHint}>
                Align QR inside frame to scan token
              </Text>
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.deniedWrapper}>
          <ErrorStateCard
            kind="camera_denied"
            onOpenSettings={() => void Linking.openSettings().catch(() => undefined)}
            onPickGallery={() => void handlePickGallery()}
          />
          {permission.canAskAgain ? (
            <GlassPill
              accessibilityRole="button"
              testID="qr-request-permission-button"
              tone="accent"
              active
              onPress={() => void requestPermission()}
              style={styles.requestButton}
            >
              <Text style={styles.requestButtonText}>Allow Camera Access</Text>
            </GlassPill>
          ) : null}
        </View>
      )}

      {scanError ? (
        <GlassCard testID="qr-scan-error" style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{scanError}</Text>
        </GlassCard>
      ) : null}

      {!permissionDenied ? (
        <View style={styles.footer}>
          <GlassPill
            accessibilityRole="button"
            disabled={galleryBusy}
            testID="qr-pick-gallery-button"
            tone="neutral"
            onPress={() => void handlePickGallery()}
            style={styles.galleryButton}
          >
            <Text style={styles.galleryButtonText}>
              {galleryBusy ? 'Decoding Image...' : 'Pick QR from Gallery'}
            </Text>
          </GlassPill>
        </View>
      ) : null}
    </InteractiveLiquidSheet>
  )
}

const styles = StyleSheet.create({
  sheetContent: {
    flex: 1,
    gap: 14,
  },
  centeredBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoText: {
    fontSize: 14,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  cameraWrapper: {
    flex: 1,
    minHeight: 240,
    borderRadius: GLASS_RADII.card,
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    position: 'relative',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  camera: {
    flex: 1,
  },
  reticleOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 24,
  },
  reticleFrame: {
    width: 216,
    height: 216,
    borderWidth: 2,
    borderColor: SUNLIT_COLORS.safe,
    borderRadius: GLASS_RADII.card,
    borderCurve: 'continuous',
    backgroundColor: 'transparent',
  },
  reticleHintPill: {
    backgroundColor: GLASS_COLORS.sheetBg,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: GLASS_RADII.pill,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  reticleHint: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
    textAlign: 'center',
  },
  deniedWrapper: {
    flex: 1,
    justifyContent: 'center',
    gap: 12,
  },
  requestButton: {
    minHeight: 48,
  },
  requestButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  errorBanner: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    padding: 12,
  },
  errorBannerText: {
    fontSize: 13,
    fontWeight: '500',
    color: SUNLIT_COLORS.warnFg,
  },
  footer: {
    paddingBottom: 2,
  },
  galleryButton: {
    minHeight: 48,
  },
  galleryButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
})
