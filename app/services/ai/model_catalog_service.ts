import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AiGateway, {
  AI_SDK_EMBEDDING_SUPPORT,
  decryptAiProviderKey,
  encryptAiProviderKey,
} from '#contracts/ai_gateway'
import AiModelRepository, { type UpdateAiModelData } from '#repositories/ai/ai_model_repository'
import AiProviderRepository, {
  type CreateAiProviderData,
  type UpdateAiProviderData,
} from '#repositories/ai/ai_provider_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import type AiModel from '#models/ai_model'
import type AiProvider from '#models/ai_provider'
import AiProviderNotFoundException from '#exceptions/ai/ai_provider_not_found_exception'
import AiModelNotFoundException from '#exceptions/ai/ai_model_not_found_exception'
import AiModelFetchFailedException from '#exceptions/ai/ai_model_fetch_failed_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import EmbeddingDimsMismatchException from '#exceptions/ai/embedding_dims_mismatch_exception'

export interface ProviderWithModels {
  provider: AiProvider
  models: AiModel[]
}

export interface CreateProviderInput {
  name: string
  sdkProvider: string
  /** Blank/absent on create means the provider starts without a stored key. */
  apiKey?: string
  enabled: boolean
}

export interface UpdateProviderInput {
  name?: string
  sdkProvider?: string
  /** Write-only: blank/absent keeps the existing stored key untouched. */
  apiKey?: string
  enabled?: boolean
}

export type UpdateModelInput = UpdateAiModelData

export interface FetchModelsSummary {
  addedCount: number
  missingCount: number
  restoredCount: number
  totalCount: number
}

/**
 * Admin operations over the AI catalog (P020, AIM-01..04). Provider keys
 * are write-only (EML-10 precedent): encrypted at rest with APP_KEY,
 * never returned, logged, or written into activity params. Every change
 * appends a keyed activity entry in the same transaction (P018).
 */
@inject()
export default class ModelCatalogService {
  constructor(
    private providerRepository: AiProviderRepository,
    private modelRepository: AiModelRepository,
    private gateway: AiGateway,
    private activityService: ActivityService
  ) {}

  /** Provider rows only (K041 BYOK binding options; no keys, no models). */
  async listProviders(): Promise<AiProvider[]> {
    return this.providerRepository.listAll()
  }

  /** Whether a catalog provider id exists (K041-Q2 BYOK binding check). */
  async providerExists(providerId: string): Promise<boolean> {
    return (await this.providerRepository.findById(providerId)) !== null
  }

  async listCatalog(): Promise<ProviderWithModels[]> {
    const providers = await this.providerRepository.listAll()
    const models = await this.modelRepository.listAll()
    const byProvider = new Map<string, AiModel[]>()
    for (const model of models) {
      const list = byProvider.get(model.providerId) ?? []
      list.push(model)
      byProvider.set(model.providerId, list)
    }
    return providers.map((provider) => ({
      provider,
      models: byProvider.get(provider.id) ?? [],
    }))
  }

  async createProvider(actor: Actor, input: CreateProviderInput): Promise<AiProvider> {
    const data: CreateAiProviderData = {
      name: input.name,
      sdkProvider: input.sdkProvider,
      apiKeyEncrypted: input.apiKey ? encryptAiProviderKey(input.apiKey) : null,
      enabled: input.enabled,
    }

    return db.transaction(async (trx) => {
      const provider = await this.providerRepository.create(data, trx)
      await this.activityService.append(
        actor,
        {
          action: 'ai_provider.created',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { providerId: provider.id, sdkProvider: provider.sdkProvider },
        },
        trx
      )
      return provider
    })
  }

  async updateProvider(
    actor: Actor,
    providerId: string,
    input: UpdateProviderInput
  ): Promise<AiProvider> {
    const data: UpdateAiProviderData = {}
    if (input.name !== undefined) {
      data.name = input.name
    }
    if (input.sdkProvider !== undefined) {
      data.sdkProvider = input.sdkProvider
    }
    if (input.enabled !== undefined) {
      data.enabled = input.enabled
    }
    if (input.apiKey) {
      data.apiKeyEncrypted = encryptAiProviderKey(input.apiKey)
    }

    return db.transaction(async (trx) => {
      const provider = await this.providerRepository.update(providerId, data, trx)
      if (!provider) {
        throw new AiProviderNotFoundException()
      }
      await this.activityService.append(
        actor,
        {
          action: 'ai_provider.updated',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { providerId: provider.id, sdkProvider: provider.sdkProvider },
        },
        trx
      )
      return provider
    })
  }

  /**
   * AIM-02/03 fetch-models sync: live ids come from the gateway; new
   * models are inserted disabled with neutral defaults (capability
   * `chat`, the provider's lowest existing price tier or `1`, zero costs
   * until the admin prices them); vanished models get `missing_since`
   * and are never deleted; reappearing models clear the mark. Admin's
   * settings on surviving models are never overwritten here.
   */
  async fetchProviderModels(actor: Actor, providerId: string): Promise<FetchModelsSummary> {
    const provider = await this.providerRepository.findById(providerId)
    if (!provider) {
      throw new AiProviderNotFoundException()
    }
    const apiKey = this.#decryptProviderKey(provider)
    if (!apiKey) {
      throw new AiModelFetchFailedException()
    }

    let liveModelIds: string[]
    try {
      liveModelIds = await this.gateway.listProviderModelIds({
        sdkProvider: provider.sdkProvider,
        apiKey,
      })
    } catch {
      // Provider errors can echo key material; the admin gets an honest,
      // generic fetch failure instead.
      throw new AiModelFetchFailedException()
    }
    const liveIds = [...new Set(liveModelIds)]

    return db.transaction(async (trx) => {
      const existing = await this.modelRepository.listForProvider(provider.id, trx)
      const existingByKey = new Map(existing.map((model) => [model.modelKey, model]))
      const liveSet = new Set(liveIds)
      const defaultTier =
        (await this.modelRepository.lowestPriceTierForProvider(provider.id, trx)) ?? '1'
      const now = DateTime.now()

      let addedCount = 0
      let missingCount = 0
      let restoredCount = 0

      for (const modelKey of liveIds) {
        if (!existingByKey.has(modelKey)) {
          await this.modelRepository.create(
            {
              providerId: provider.id,
              modelKey,
              capabilities: ['chat'],
              priceTier: defaultTier,
              priority: 0,
              costInputPerMtok: '0',
              costOutputPerMtok: '0',
              costCachePerMtok: null,
              costPerMinute: null,
              embeddingDims: 1024,
              enabled: false,
              missingSince: null,
            },
            trx
          )
          addedCount += 1
        }
      }

      for (const model of existing) {
        const isLive = liveSet.has(model.modelKey)
        if (!isLive && !model.missingSince) {
          await this.modelRepository.update(model.id, { missingSince: now }, trx)
          missingCount += 1
        } else if (isLive && model.missingSince) {
          await this.modelRepository.update(model.id, { missingSince: null }, trx)
          restoredCount += 1
        }
      }

      const summary: FetchModelsSummary = {
        addedCount,
        missingCount,
        restoredCount,
        totalCount: liveIds.length,
      }

      await this.activityService.append(
        actor,
        {
          action: 'ai_provider.models_fetched',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: {
            providerId: provider.id,
            addedCount,
            missingCount,
            restoredCount,
          },
        },
        trx
      )

      return summary
    })
  }

  /**
   * The model that may serve embeddings (VEC-31/32): the first enabled
   * candidate in resolution order (price tier asc, priority desc) whose
   * width is the fixed 1024 AND whose provider can actually serve
   * embeddings through the gateway (AI_SDK_EMBEDDING_SUPPORT — an
   * Anthropic embedding model resolves to null here, not a call-time
   * failure; K043-R3 single eligibility source of truth) AND whose
   * provider carries a stored instance key (K061-R5: the gateway
   * pool's provider-key arm returns null without one, so a keyless
   * candidate would resolve here but never serve). Null when no such
   * model exists — callers degrade (keyword-only recall) instead of
   * embedding at a wrong width.
   *
   * Known limitation (K061-R5): candidacy is system-key based. If the
   * gateway ends up serving a user's BYOK model instead of this system
   * candidate, that user's rows land under the BYOK model key and the
   * drift sweep keeps seeing drift for them (re-enqueueing re-embed
   * jobs that re-embed under the served model again). BYOK-aware
   * candidacy is deliberately out of scope here.
   */
  async resolveEmbeddingCandidate(): Promise<{
    id: string
    modelKey: string
    providerId: string
  } | null> {
    const providers = await this.providerRepository.listAll()
    const providersById = new Map(providers.map((provider) => [provider.id, provider]))
    const candidates = await this.modelRepository.resolveCandidates('embedding', providersById)
    const candidate = candidates.find(
      (entry) =>
        entry.model.embeddingDims === 1024 &&
        AI_SDK_EMBEDDING_SUPPORT[entry.provider.sdkProvider] === true &&
        entry.provider.apiKeyEncrypted !== null
    )
    return candidate
      ? {
          id: candidate.model.id,
          modelKey: candidate.model.modelKey,
          providerId: candidate.provider.id,
        }
      : null
  }

  /** Catalog model key by row id (the gateway serves ids, VEC-33 records keys). */
  async findModelKey(modelId: string): Promise<string | null> {
    const model = await this.modelRepository.findById(modelId)
    return model?.modelKey ?? null
  }

  async updateModel(actor: Actor, modelId: string, input: UpdateModelInput): Promise<AiModel> {
    // R9b defense in depth: the Vine validator enforces this at the HTTP
    // edge; the service refuses a capability-less model regardless.
    if (input.capabilities !== undefined && input.capabilities.length === 0) {
      throw new AiRequestRejectedException()
    }
    return db.transaction(async (trx) => {
      // VEC-32: a model enabled for embeddings must produce exactly the
      // fixed 1024 width the vector store holds — enabling the capability
      // (or widening/narrowing the dims of an enabled embedding model)
      // at any other width is rejected before anything is written.
      const existing = await this.modelRepository.findById(modelId, trx)
      if (existing) {
        const capabilities = input.capabilities ?? existing.capabilities
        const enabled = input.enabled ?? existing.enabled
        const embeddingDims = input.embeddingDims ?? existing.embeddingDims
        if (enabled && capabilities.includes('embedding') && embeddingDims !== 1024) {
          throw new EmbeddingDimsMismatchException()
        }
      }
      const model = await this.modelRepository.update(modelId, input, trx)
      if (!model) {
        throw new AiModelNotFoundException()
      }
      await this.activityService.append(
        actor,
        {
          action: 'ai_model.updated',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { modelId: model.id, providerId: model.providerId },
        },
        trx
      )
      return model
    })
  }

  #decryptProviderKey(provider: AiProvider): string | null {
    if (!provider.apiKeyEncrypted) {
      return null
    }
    try {
      return decryptAiProviderKey(provider.apiKeyEncrypted)
    } catch {
      return null
    }
  }
}
