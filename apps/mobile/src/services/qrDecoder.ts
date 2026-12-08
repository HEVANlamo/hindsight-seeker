import { extractSolanaMintFromInput } from '@tapcheck/shared'
import { Buffer } from 'buffer'
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import jpeg from 'jpeg-js'
import jsQR from 'jsqr'
import { PNG } from 'pngjs/browser'

export const QR_MAX_DIMENSION_PX = 800

export interface QrDecodeResult {
  rawText: string | null
  mint: string | null
}

export interface GalleryQrResult extends QrDecodeResult {
  canceled: boolean
  permissionDenied: boolean
}

function isJpegSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
}

function isPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
}

export function decodeQrFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null
  }
  const result = jsQR(rgba, width, height, {
    inversionAttempts: 'attemptBoth',
  })
  return result?.data ? result.data.trim() : null
}

export function decodeQrFromImageBytes(
  bytes: Uint8Array,
  hint?: 'jpeg' | 'png',
): string | null {
  if (!bytes || bytes.length === 0) {
    return null
  }

  const format: 'jpeg' | 'png' | null =
    hint ?? (isPngSignature(bytes) ? 'png' : isJpegSignature(bytes) ? 'jpeg' : null)

  if (format === 'png') {
    const decoded = PNG.sync.read(Buffer.from(bytes))
    const rgba = new Uint8ClampedArray(
      decoded.data.buffer,
      decoded.data.byteOffset,
      decoded.data.byteLength,
    )
    return decodeQrFromRgba(rgba, decoded.width, decoded.height)
  }

  if (format === 'jpeg') {
    const decoded = jpeg.decode(bytes, { useTArray: true })
    const rgba = new Uint8ClampedArray(
      decoded.data.buffer,
      decoded.data.byteOffset,
      decoded.data.byteLength,
    )
    return decodeQrFromRgba(rgba, decoded.width, decoded.height)
  }

  return null
}

export async function decodeQrFromImageUri(
  uri: string,
  dimensions?: { width?: number; height?: number },
): Promise<QrDecodeResult> {
  const resizeAction =
    dimensions?.height && (!dimensions?.width || dimensions.height > dimensions.width)
      ? { resize: { height: QR_MAX_DIMENSION_PX } }
      : { resize: { width: QR_MAX_DIMENSION_PX } }

  const manipulated = await manipulateAsync(uri, [resizeAction], {
    compress: 0.9,
    format: SaveFormat.JPEG,
    base64: true,
  })

  if (!manipulated.base64) {
    return { rawText: null, mint: null }
  }

  const bytes = Uint8Array.from(Buffer.from(manipulated.base64, 'base64'))
  const rawText = decodeQrFromImageBytes(bytes, 'jpeg')
  const mint = rawText ? extractSolanaMintFromInput(rawText) : null
  return { rawText, mint }
}

export async function pickAndDecodeQrFromGallery(): Promise<GalleryQrResult> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!permission.granted) {
    return {
      canceled: false,
      permissionDenied: true,
      rawText: null,
      mint: null,
    }
  }

  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    quality: 1,
    exif: false,
  })

  if (picked.canceled || !picked.assets || picked.assets.length === 0) {
    return {
      canceled: true,
      permissionDenied: false,
      rawText: null,
      mint: null,
    }
  }

  const asset = picked.assets[0]
  const decoded = await decodeQrFromImageUri(asset.uri, {
    width: asset.width,
    height: asset.height,
  })

  return {
    canceled: false,
    permissionDenied: false,
    rawText: decoded.rawText,
    mint: decoded.mint,
  }
}
