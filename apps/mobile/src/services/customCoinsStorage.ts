import AsyncStorage from '@react-native-async-storage/async-storage'

export const CUSTOM_COINS_STORAGE_KEY = 'hindsight:custom_coins:v1'
export const MAX_CUSTOM_COINS = 24

export interface SavedCustomCoin {
  mint: string
  symbol: string
  name: string
}

function normalizeCustomCoin(raw: unknown): SavedCustomCoin | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  const mint = typeof obj.mint === 'string' ? obj.mint.trim() : ''
  const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!mint) {
    return null
  }
  return {
    mint,
    symbol: symbol || `${mint.slice(0, 4)}...${mint.slice(-4)}`,
    name: name || symbol || `${mint.slice(0, 4)}...${mint.slice(-4)}`,
  }
}

function dedupeAndCap(coins: SavedCustomCoin[]): SavedCustomCoin[] {
  const seen = new Set<string>()
  const result: SavedCustomCoin[] = []
  for (const coin of coins) {
    if (!seen.has(coin.mint)) {
      seen.add(coin.mint)
      result.push(coin)
      if (result.length >= MAX_CUSTOM_COINS) {
        break
      }
    }
  }
  return result
}

/**
 * Loads user-saved custom tokens added via "+ Any Coin" from AsyncStorage.
 */
export async function loadCustomCoins(): Promise<SavedCustomCoin[]> {
  try {
    const raw = await AsyncStorage.getItem(CUSTOM_COINS_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }
    const normalized = parsed
      .map(normalizeCustomCoin)
      .filter((coin): coin is SavedCustomCoin => coin !== null)
    return dedupeAndCap(normalized)
  } catch {
    return []
  }
}

/**
 * Adds or updates a custom coin in AsyncStorage, preserving most-recent order and deduplicating by mint.
 */
export async function addCustomCoin(coin: SavedCustomCoin): Promise<SavedCustomCoin[]> {
  const normalized = normalizeCustomCoin(coin)
  const existing = await loadCustomCoins()
  if (!normalized) {
    return existing
  }
  const updated = dedupeAndCap([
    normalized,
    ...existing.filter((item) => item.mint !== normalized.mint),
  ])
  await AsyncStorage.setItem(CUSTOM_COINS_STORAGE_KEY, JSON.stringify(updated))
  return updated
}

/**
 * Removes a saved custom coin by mint address from AsyncStorage.
 */
export async function removeCustomCoin(mint: string): Promise<SavedCustomCoin[]> {
  const targetMint = mint.trim()
  const existing = await loadCustomCoins()
  if (!targetMint) {
    return existing
  }
  const updated = existing.filter((item) => item.mint !== targetMint)
  await AsyncStorage.setItem(CUSTOM_COINS_STORAGE_KEY, JSON.stringify(updated))
  return updated
}
