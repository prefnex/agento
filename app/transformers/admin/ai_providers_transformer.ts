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
}

export interface AdminAiProviderResource {
  id: string
  name: string
  sdkProvider: string
  enabled: boolean
  /** Whether a key is stored; the key itself never leaves the server (AIM-01). */
  hasKey: boolean
  models: AdminAiModelResource[]
}

export interface AdminAiProvidersResource {
  providers: AdminAiProviderResource[]
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

export interface AdminAiProvidersData {
  providers: AdminAiProviderResource[]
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
  }
}

function toProviderResource(
  provider: AiProviderCatalogRow,
  models: AiModelCatalogRow[]
): AdminAiProviderResource {
  return {
    id: provider.id,
    name: provider.name,
    sdkProvider: provider.sdkProvider,
    enabled: provider.enabled,
    hasKey: provider.apiKeyEncrypted !== null,
    models: models.map(toModelResource),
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
        })),
      })),
      mailConfigured: this.resource.mailConfigured,
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }

  static fromCatalog(
    catalog: Array<{ provider: AiProviderCatalogRow; models: AiModelCatalogRow[] }>,
    mailConfigured: boolean,
    extensionPages: readonly AdminExtensionPage[]
  ): AdminAiProvidersResource {
    return {
      providers: catalog.map(({ provider, models }) => toProviderResource(provider, models)),
      mailConfigured,
      extensionPages: extensionPages.map((page) => ({ ...page })),
    }
  }
}
