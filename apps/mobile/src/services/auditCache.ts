import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  isValidSolanaAddress,
  type OverallRiskStatus,
  type RadarResponse,
  RadarResponseSchema,
  type TokenAuditResponse,
  TokenAuditResponseSchema,
} from '@tapcheck/shared'

export const LAST_AUDITED_MINT_KEY = 'tapcheck:last_audited_mint:v1'
export const TOKEN_AUDIT_KEY_PREFIX = 'tapcheck:token_audit:v1:'
export const RADAR_SOLANA_CACHE_KEY = 'tapcheck:radar:solana:v1'
export const GLASS_SHELF_STORAGE_KEY = 'tapcheck:glass_shelf:v1'
export const MAX_GLASS_SHELF_ITEMS = 8

export interface CachedTokenAudit {
  audit: TokenAuditResponse
  cachedAt: number
}

export interface GlassShelfItem {
  mint: string
  symbol: string
  name: string
  priceUsd: number | null
  priceChange24h: number | null
  status: OverallRiskStatus
  score: number
  savedAt: number
}

export async function getLastAuditedMint(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_AUDITED_MINT_KEY)
    if (!raw) {
      return null
    }
    const trimmed = raw.trim()
    if (!isValidSolanaAddress(trimmed)) {
      return null
    }
    return trimmed
  } catch {
    return null
  }
}

export async function getCachedTokenAudit(mint: string): Promise<CachedTokenAudit | null> {
  if (!isValidSolanaAddress(mint)) {
    return null
  }
  try {
    const raw = await AsyncStorage.getItem(`${TOKEN_AUDIT_KEY_PREFIX}${mint}`)
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return null
    }

    const record = parsed as Record<string, unknown>
    const candidateAudit = 'audit' in record ? record.audit : record
    const validated = TokenAuditResponseSchema.safeParse(candidateAudit)
    if (!validated.success) {
      return null
    }

    const cachedAt =
      typeof record.cachedAt === 'number' && Number.isFinite(record.cachedAt)
        ? record.cachedAt
        : Date.parse(validated.data.fetchedAt) || Date.now()

    return {
      audit: validated.data,
      cachedAt,
    }
  } catch {
    return null
  }
}

export async function saveCachedTokenAudit(audit: TokenAuditResponse): Promise<void> {
  const validated = TokenAuditResponseSchema.safeParse(audit)
  if (!validated.success) {
    return
  }
  const payload: CachedTokenAudit = {
    audit: validated.data,
    cachedAt: Date.now(),
  }
  try {
    await Promise.all([
      AsyncStorage.setItem(
        `${TOKEN_AUDIT_KEY_PREFIX}${validated.data.mint}`,
        JSON.stringify(payload),
      ),
      AsyncStorage.setItem(LAST_AUDITED_MINT_KEY, validated.data.mint),
    ])
  } catch {
    // Ignore storage write errors so live UI flow is never interrupted
  }
}

export async function getCachedSolanaRadar(): Promise<RadarResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(RADAR_SOLANA_CACHE_KEY)
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    const validated = RadarResponseSchema.safeParse(parsed)
    if (!validated.success) {
      return null
    }
    return validated.data
  } catch {
    return null
  }
}

export async function saveCachedSolanaRadar(radar: RadarResponse): Promise<void> {
  const validated = RadarResponseSchema.safeParse(radar)
  if (!validated.success) {
    return
  }
  try {
    await AsyncStorage.setItem(RADAR_SOLANA_CACHE_KEY, JSON.stringify(validated.data))
  } catch {
    // Ignore storage write errors so live UI flow is never interrupted
  }
}

function isOverallRiskStatus(value: unknown): value is OverallRiskStatus {
  return value === 'SAFE' || value === 'WARN' || value === 'DANGER'
}

function sanitizeGlassShelfItem(raw: unknown): GlassShelfItem | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const rec = raw as Record<string, unknown>
  if (typeof rec.mint !== 'string' || !isValidSolanaAddress(rec.mint)) {
    return null
  }
  if (typeof rec.symbol !== 'string' || rec.symbol.trim().length === 0) {
    return null
  }
  if (typeof rec.name !== 'string' || rec.name.trim().length === 0) {
    return null
  }
  if (!isOverallRiskStatus(rec.status)) {
    return null
  }
  if (typeof rec.score !== 'number' || !Number.isFinite(rec.score)) {
    return null
  }
  if (typeof rec.savedAt !== 'number' || !Number.isFinite(rec.savedAt)) {
    return null
  }
  const priceUsd =
    rec.priceUsd === null || (typeof rec.priceUsd === 'number' && Number.isFinite(rec.priceUsd))
      ? rec.priceUsd
      : null
  const priceChange24h =
    rec.priceChange24h === null ||
    (typeof rec.priceChange24h === 'number' && Number.isFinite(rec.priceChange24h))
      ? rec.priceChange24h
      : null

  return {
    mint: rec.mint,
    symbol: rec.symbol.trim().slice(0, 16),
    name: rec.name.trim().slice(0, 48),
    priceUsd,
    priceChange24h,
    status: rec.status,
    score: Math.max(0, Math.min(100, Math.round(rec.score))),
    savedAt: rec.savedAt,
  }
}

function dedupeAndSortShelf(items: readonly GlassShelfItem[]): GlassShelfItem[] {
  const byMint = new Map<string, GlassShelfItem>()
  for (const item of items) {
    const existing = byMint.get(item.mint)
    if (!existing || item.savedAt > existing.savedAt) {
      byMint.set(item.mint, item)
    }
  }
  return Array.from(byMint.values())
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_GLASS_SHELF_ITEMS)
}

export async function getGlassShelf(): Promise<GlassShelfItem[]> {
  try {
    const raw = await AsyncStorage.getItem(GLASS_SHELF_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const sanitized: GlassShelfItem[] = []
    for (const entry of parsed) {
      const item = sanitizeGlassShelfItem(entry)
      if (item) {
        sanitized.push(item)
      }
    }
    return dedupeAndSortShelf(sanitized)
  } catch {
    return []
  }
}

export async function upsertGlassShelfItem(audit: TokenAuditResponse): Promise<GlassShelfItem[]> {
  const validated = TokenAuditResponseSchema.safeParse(audit)
  const source = validated.success ? validated.data : audit
  if (!source || typeof source.mint !== 'string' || !isValidSolanaAddress(source.mint)) {
    return getGlassShelf()
  }

  const nextItem: GlassShelfItem = {
    mint: source.mint,
    symbol: (source.token?.symbol ?? source.mint.slice(0, 6)).toUpperCase(),
    name: source.token?.name ?? 'Unknown Token',
    priceUsd: source.token?.priceUsd ?? source.primaryPool?.priceUsd ?? null,
    priceChange24h: source.token?.priceChange24hPct ?? source.primaryPool?.priceChange24hPct ?? null,
    status: isOverallRiskStatus(source.riskScore?.overallStatus)
      ? source.riskScore.overallStatus
      : 'WARN',
    score:
      typeof source.riskScore?.totalScore === 'number' && Number.isFinite(source.riskScore.totalScore)
        ? Math.max(0, Math.min(100, Math.round(source.riskScore.totalScore)))
        : 0,
    savedAt: Date.now(),
  }

  try {
    const existing = await getGlassShelf()
    const next = dedupeAndSortShelf([nextItem, ...existing.filter((item) => item.mint !== nextItem.mint)])
    await AsyncStorage.setItem(GLASS_SHELF_STORAGE_KEY, JSON.stringify(next))
    return next
  } catch {
    return [nextItem]
  }
}

export async function removeGlassShelfItem(mint: string): Promise<GlassShelfItem[]> {
  try {
    const existing = await getGlassShelf()
    const next = existing.filter((item) => item.mint !== mint)
    await AsyncStorage.setItem(GLASS_SHELF_STORAGE_KEY, JSON.stringify(next))
    return next
  } catch {
    return []
  }
}
