import AsyncStorage from '@react-native-async-storage/async-storage'
import { isValidSolanaAddress, SAMPLE_MINTS } from '@tapcheck/shared'

export const GUEST_OWNER_ID_KEY = 'hindsight:guest_owner_id:v1'
export const GUEST_ALERT_TOKEN_KEY = 'hindsight:guest_alert_token:v1'

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export interface GuestAlertCredentials {
  ownerId: string
  alertToken: string
}

let cachedCredentials: GuestAlertCredentials | null = null
let pendingPromise: Promise<GuestAlertCredentials> | null = null

function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return ''
  let zeros = 0
  while (zeros < bytes.length && bytes[zeros] === 0) {
    zeros += 1
  }

  const digits: number[] = []
  for (let i = zeros; i < bytes.length; i += 1) {
    let carry = bytes[i]
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8
      digits[j] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }

  let out = '1'.repeat(zeros)
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]]
  }
  return out
}

function generateRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  const cryptoObj = globalThis.crypto
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes)
    return bytes
  }
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256)
  }
  return bytes
}

function generateGuestOwnerId(): string {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const bytes = generateRandomBytes(32)
    // Ensure non-zero leading byte so Base58 length stays >= 32 chars
    bytes[0] = bytes[0] || 1
    const candidate = encodeBase58(bytes)
    if (isValidSolanaAddress(candidate) && candidate !== SAMPLE_MINTS.SOL) {
      return candidate
    }
  }
  throw new Error('Unable to generate valid Base58 guest owner ID')
}

function generateAlertToken(): string {
  const bytes = generateRandomBytes(32)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Resets the in-memory guest identity cache (for unit tests).
 */
export function resetGuestIdentityCacheForTests(): void {
  cachedCredentials = null
  pendingPromise = null
}

/**
 * Returns a persisted, cryptographically random 32-byte Base58 guest owner ID
 * and 32-byte hex bearer secret for isolated watch-only alerts.
 */
export async function getOrCreateGuestAlertCredentials(): Promise<GuestAlertCredentials> {
  if (cachedCredentials) {
    return cachedCredentials
  }
  if (pendingPromise) {
    return pendingPromise
  }

  pendingPromise = (async (): Promise<GuestAlertCredentials> => {
    let storedOwnerId: string | null = null
    let storedToken: string | null = null
    try {
      const [rawOwner, rawToken] = await Promise.all([
        AsyncStorage.getItem(GUEST_OWNER_ID_KEY),
        AsyncStorage.getItem(GUEST_ALERT_TOKEN_KEY),
      ])
      storedOwnerId = rawOwner?.trim() ?? null
      storedToken = rawToken?.trim() ?? null
    } catch {
      // Ignore storage read errors
    }

    if (
      storedOwnerId &&
      isValidSolanaAddress(storedOwnerId) &&
      storedOwnerId !== SAMPLE_MINTS.SOL &&
      storedToken &&
      storedToken.length >= 32
    ) {
      const creds: GuestAlertCredentials = {
        ownerId: storedOwnerId,
        alertToken: storedToken,
      }
      cachedCredentials = creds
      return creds
    }

    const fresh: GuestAlertCredentials = {
      ownerId: generateGuestOwnerId(),
      alertToken: generateAlertToken(),
    }
    try {
      await Promise.all([
        AsyncStorage.setItem(GUEST_OWNER_ID_KEY, fresh.ownerId),
        AsyncStorage.setItem(GUEST_ALERT_TOKEN_KEY, fresh.alertToken),
      ])
    } catch {
      // Ignore storage write errors
    }
    cachedCredentials = fresh
    return fresh
  })().finally(() => {
    pendingPromise = null
  })

  return pendingPromise
}
