import vine from '@vinejs/vine'
import { AI_CAPABILITIES } from '#models/ai_model'
import { AI_FUNCTIONS } from '#models/ai_function_model'
import { AI_PROVIDER_PRESETS } from '#contracts/ai_gateway'
import { VOICE_WORKERS } from '#services/settings/voice_settings_service'

/** SDK provider ids with a shipped AI SDK package (AI-06, AI-07): adding another
 * provider later is a new package, a new entry here, and a catalog row. */
export const AI_SDK_PROVIDERS = ['openai', 'anthropic', 'google', 'openai_compatible'] as const
export type AiSdkProviderId = (typeof AI_SDK_PROVIDERS)[number]

const optionalTrimmed = () =>
  vine
    .string()
    .trim()
    .maxLength(2048)
    .optional()
    .transform((value) => (value ? value : undefined))

const optionalPreset = () =>
  vine
    .enum(AI_PROVIDER_PRESETS)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null))

export const createAiProviderValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120),
  sdkProvider: vine.enum(AI_SDK_PROVIDERS),
  preset: optionalPreset(),
  baseUrl: optionalTrimmed(),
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
  preset: optionalPreset(),
  baseUrl: optionalTrimmed(),
  apiKey: vine
    .string()
    .maxLength(4096)
    .optional()
    .transform((value) => (value ? value : undefined)),
  enabled: vine.boolean().optional(),
})

/** AIM-11: null gives the function back to the automatic order. */
export const chooseFunctionModelValidator = vine.create({
  params: vine.object({ function: vine.enum(AI_FUNCTIONS) }),
  modelId: vine.string().uuid().nullable(),
  fallbackModelId: vine.string().uuid().nullable(),
  // Sent to the provider as it is.
  voice: vine.string().trim().minLength(1).maxLength(100).nullable().optional(),
})

/** Who does the work in a voice conversation (P005 ACC-41). */
export const chooseVoiceWorkerValidator = vine.create({
  worker: vine.enum(VOICE_WORKERS),
})

/** AIM-09: the ID is sent to the provider as it is, so it holds no spaces. */
export const addAiModelValidator = vine.create({
  modelKey: vine.string().trim().minLength(1).maxLength(255).regex(/^\S+$/),
  capabilities: vine.array(vine.enum(AI_CAPABILITIES)).minLength(1),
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
