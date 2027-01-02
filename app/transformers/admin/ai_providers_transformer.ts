import { BaseTransformer } from '@adonisjs/core/transformers'
import type { DateTime } from 'luxon'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'

/**
 * Structural catalog shapes (ARC-31: transformers must not import the ai
 * module's models; the catalog service's rows satisfy these shapes).
 */
export interface AiProviderCatalogRow {
  id: string
  name: string
  sdkProvider: string
  baseUrl: string | null
  preset: string | null
  enabled: boolean
  apiKeyEncrypted: unknown
}

export interface AiModelCatalogRow {
  id: string
  providerId: string
  modelKey: string
  capabilities: unknown
  priceTier: string
  priority: number
  costInputPerMtok: string
  costOutputPerMtok: string
  costCachePerMtok: string | null
  costPerMinute: string | null
  embeddingDims: number
  enabled: boolean
  missingSince: DateTime | null
  addedManually: boolean
  voices: unknown
}

export interface AdminAiModelResource {
  id: string
  providerId: string
  modelKey: string
  capabilities: string[]
  priceTier: string
  priority: number
  costInputPerMtok: number
  costOutputPerMtok: number
  costCachePerMtok: number | null
  costPerMinute: number | null
  embeddingDims: number
  enabled: boolean
  missingSince: string | null
  addedManually: boolean
  /** The voices it speaks with. Empty when its provider lists none. */
  voices: string[]
}

export interface AdminAiProviderResource {
  id: string
  name: string
  sdkProvider: string
  baseUrl: string | null
  preset: string | null
  /** Derived display kind (K081/K082): openai | anthropic | google | pollinations | opencode | opencode_go | custom. */
  kind: string
  enabled: boolean
  /** Whether a key is stored; the key itself never leaves the server (AIM-01). */
  hasKey: boolean
  modelCount: number
  enabledModelCount: number
  missingModelCount: number
  models: AdminAiModelResource[]
}

export interface FunctionModelsRow {
  name: string
  modelId: string | null
  fallbackModelId: string | null
  speaks: boolean
  voice: string | null
  options: Array<{ model: AiModelCatalogRow; provider: AiProviderCatalogRow; usable: boolean }>
}

export interface AdminFunctionModelOption {
  id: string
  modelKey: string
  providerName: string
  priceTier: string
  usable: boolean
  /** The voices it speaks with. Empty when its provider lists none. */
  voices: string[]
}

/** Which model serves one function (AIM-11). */
export interface AdminFunctionModels {
  name: string
  modelId: string | null
  fallbackModelId: string | null
  speaks: boolean
  voice: string | null
  options: AdminFunctionModelOption[]
}

export interface AdminAiProvidersResource {
  providers: AdminAiProviderResource[]
  functions: AdminFunctionModels[]
  /** Who does the work in a voice conversation (P005 ACC-41). */
  voiceWorker: string
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

export interface AdminAiProvidersData {
  providers: AdminAiProviderResource[]
  functions: AdminFunctionModels[]
  /** Who does the work in a voice conversation (P005 ACC-41). */
  voiceWorker: string
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

function toModelResource(model: AiModelCatalogRow): AdminAiModelResource {
  return {
    id: model.id,
    providerId: model.providerId,
    modelKey: model.modelKey,
    capabilities: Array.isArray(model.capabilities) ? [...(model.capabilities as string[])] : [],
    priceTier: model.priceTier,
    priority: model.priority,
    costInputPerMtok: Number(model.costInputPerMtok),
    costOutputPerMtok: Number(model.costOutputPerMtok),
    costCachePerMtok: model.costCachePerMtok === null ? null : Number(model.costCachePerMtok),
    costPerMinute: model.costPerMinute === null ? null : Number(model.costPerMinute),
    embeddingDims: model.embeddingDims,
    enabled: model.enabled,
    missingSince: model.missingSince ? model.missingSince.toISO() : null,
    addedManually: model.addedManually,
    voices: Array.isArray(model.voices) ? [...(model.voices as string[])] : [],
  }
}

function resolveProviderKind(provider: AiProviderCatalogRow): string {
  if (provider.sdkProvider === 'openai_compatible') {
    return provider.preset ?? 'custom'
  }
  return provider.sdkProvider
}

function toProviderResource(
  provider: AiProviderCatalogRow,
  models: AiModelCatalogRow[]
): AdminAiProviderResource {
  const modelResources = models.map(toModelResource)
  return {
    id: provider.id,
    name: provider.name,
    sdkProvider: provider.sdkProvider,
    baseUrl: provider.baseUrl,
    preset: provider.preset,
    kind: resolveProviderKind(provider),
    enabled: provider.enabled,
    hasKey: provider.apiKeyEncrypted !== null,
    modelCount: modelResources.length,
    enabledModelCount: modelResources.filter((m) => m.enabled).length,
    missingModelCount: modelResources.filter((m) => m.missingSince !== null).length,
    models: modelResources,
  }
}

/**
 * Serializes the admin AI providers screen props (WEB-20). This is an
 * admin-only transformer: model names appear here and nowhere
 * user-facing (AIM-08), and no key material ever passes through (AIM-01).
 */
export default class AdminAiProvidersTransformer extends BaseTransformer<AdminAiProvidersResource> {
  toObject(): AdminAiProvidersData {
    return {
      providers: this.resource.providers.map((provider) => ({
        ...provider,
        models: provider.models.map((model) => ({
          ...model,
          capabilities: [...model.capabilities],
          voices: [...model.voices],
        })),
      })),
      functions: this.resource.functions.map((entry) => ({
        ...entry,
        options: entry.options.map((option) => ({ ...option, voices: [...option.voices] })),
      })),
      voiceWorker: this.resource.voiceWorker,
      mailConfigured: this.resource.mailConfigured,
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }

  static fromCatalog(
    catalog: Array<{ provider: AiProviderCatalogRow; models: AiModelCatalogRow[] }>,
    functions: FunctionModelsRow[],
    voiceWorker: string,
    mailConfigured: boolean,
    extensionPages: readonly AdminExtensionPage[]
  ): AdminAiProvidersResource {
    return {
      providers: catalog.map(({ provider, models }) => toProviderResource(provider, models)),
      functions: functions.map((entry) => ({
        ...entry,
        options: entry.options.map(({ model, provider, usable }) => ({
          id: model.id,
          modelKey: model.modelKey,
          providerName: provider.name,
          priceTier: model.priceTier,
          usable,
          voices: Array.isArray(model.voices) ? (model.voices as string[]) : [],
        })),
      })),
      voiceWorker,
      mailConfigured,
      extensionPages: extensionPages.map((page) => ({ ...page })),
    }
  }
}
