import type { AiTokenUsage } from '#contracts/ai_gateway'

export interface AiModelPricing {
  costInputPerMtok: string
  costOutputPerMtok: string
  costCachePerMtok: string | null
  costPerMinute?: string | null
}

/**
 * True provider cost in USD from the catalog model's per-million-token
 * prices (AIM-04/AI-03). Cached input tokens are priced at
 * `cost_cache_per_mtok` when the admin set one, otherwise at the input
 * rate. No margin multiplier lives here — that is Cloud-side (EXT-02).
 * Sound is priced by the minute when the admin set `cost_per_minute`.
 * Rounded to 6 decimal places to match the `numeric(20,6)` ledger column.
 */
export function computeProviderCostUsd(
  pricing: AiModelPricing,
  usage: AiTokenUsage,
  audioSeconds = 0
): number {
  const inputRate = Number(pricing.costInputPerMtok) || 0
  const outputRate = Number(pricing.costOutputPerMtok) || 0
  const cacheRate =
    pricing.costCachePerMtok === null ? inputRate : Number(pricing.costCachePerMtok) || 0

  const nonCachedInput = Math.max(0, usage.inputTokens - usage.cachedTokens)
  const cost =
    (nonCachedInput * inputRate +
      usage.cachedTokens * cacheRate +
      usage.outputTokens * outputRate) /
      1_000_000 +
    (audioSeconds / 60) * (Number(pricing.costPerMinute) || 0)

  return Math.round(cost * 1_000_000) / 1_000_000
}
