import vine from '@vinejs/vine'
import { AI_CAPABILITIES } from '#models/ai_model'

/** SDK provider ids with a shipped AI SDK package (AI-06): adding another
 * provider later is a new package, a new entry here, and a catalog row. */
export const AI_SDK_PROVIDERS = ['openai', 'anthropic'] as const
export type AiSdkProviderId = (typeof AI_SDK_PROVIDERS)[number]

export const createAiProviderValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120),
  sdkProvider: vine.enum(AI_SDK_PROVIDERS),
  // Write-only secret (AIM-01): optional so a provider can be created
  // before its key is at hand; blank on update keeps the stored key
  // (same blank-to-undefined transform as the mail secret, EML-10).
  apiKey: vine
    .string()
    .maxLength(4096)
    .optional()
    .transform((value) => (value ? value : undefined)),
  enabled: vine.boolean().optional(),
})

export const updateAiProviderValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120).optional(),
  sdkProvider: vine.enum(AI_SDK_PROVIDERS).optional(),
  apiKey: vine
    .string()
    .maxLength(4096)
    .optional()
    .transform((value) => (value ? value : undefined)),
  enabled: vine.boolean().optional(),
})

export const updateAiModelValidator = vine.create({
  // A model with zero capabilities can never be resolved — reject it here
  // (R9b); the catalog service asserts the same invariant in depth.
  capabilities: vine.array(vine.enum(AI_CAPABILITIES)).minLength(1).optional(),
  priceTier: vine.string().trim().minLength(1).maxLength(32).optional(),
  priority: vine.number().withoutDecimals().min(-10000).max(10000).optional(),
  costInputPerMtok: vine.number().min(0).max(1_000_000).optional(),
  costOutputPerMtok: vine.number().min(0).max(1_000_000).optional(),
  costCachePerMtok: vine.number().min(0).max(1_000_000).nullable().optional(),
  costPerMinute: vine.number().min(0).max(1_000_000).nullable().optional(),
  embeddingDims: vine.number().withoutDecimals().min(1).max(16384).optional(),
  enabled: vine.boolean().optional(),
})
