import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AiGateway, {
  AI_SDK_EMBEDDING_SUPPORT,
  PRESET_ENDPOINTS,
  decryptAiProviderKey,
  encryptAiProviderKey,
  type AiProviderPreset,
  type AiListedModel,
} from '#contracts/ai_gateway'
import AiRouting from '#contracts/ai_routing'
import {
  assertSafeProviderUrl,
  normalizeCustomProviderBaseUrl,
  UnsafeProviderUrlError,
} from '#contracts/provider_url'
import AiModelRepository, { type UpdateAiModelData } from '#repositories/ai/ai_model_repository'
import AiProviderRepository, {
  type CreateAiProviderData,
  type UpdateAiProviderData,
} from '#repositories/ai/ai_provider_repository'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import type { AiCapability } from '#models/ai_model'
import type AiModel from '#models/ai_model'
import type AiProvider from '#models/ai_provider'
import AiProviderNotFoundException from '#exceptions/ai/ai_provider_not_found_exception'
import AiModelNotFoundException from '#exceptions/ai/ai_model_not_found_exception'
import AiModelExistsException from '#exceptions/ai/ai_model_exists_exception'
import AiModelInUseException from '#exceptions/ai/ai_model_in_use_exception'
import AiModelFetchFailedException from '#exceptions/ai/ai_model_fetch_failed_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import EmbeddingDimsMismatchException from '#exceptions/ai/embedding_dims_mismatch_exception'
import ModelActivationRefusedException from '#exceptions/ai/model_activation_refused_exception'
import type ProviderPolicy from '#contracts/extensions/provider_policy'

export interface ProviderWithModels {
  provider: AiProvider
  models: AiModel[]
}

export interface CreateProviderInput {
  name: string
  sdkProvider: string
  preset?: AiProviderPreset | null
  baseUrl?: string | null
  /** Blank/absent on create means the provider starts without a stored key. */
  apiKey?: string
  enabled: boolean
}

export interface UpdateProviderInput {
  name?: string
  sdkProvider?: string
  preset?: AiProviderPreset | null
  baseUrl?: string | null
  /** Write-only: blank/absent keeps the existing stored key untouched. */
  apiKey?: string
  enabled?: boolean
}

export interface AddModelInput {
  modelKey: string
  capabilities: string[]
}

export type UpdateModelInput = UpdateAiModelData

export interface FetchModelsSummary {
  addedCount: number
  missingCount: number
  restoredCount: number
  totalCount: number
}

/** Which features a model has says nothing about whether the admin edited its set. */
function withoutFeatures(capabilities: readonly AiCapability[]): string {
  return capabilities
    .filter((cap) => cap !== 'tools' && cap !== 'reasoning')
    .sort()
    .join()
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
    private functionModelRepository: AiFunctionModelRepository,
    private gateway: AiGateway,
    private activityService: ActivityService,
    private routing: AiRouting,
    private providerPolicy: ProviderPolicy
  ) {}

  /**
   * EXT-16: activation is checked before anything is persisted. A refusal
   * throws with only its reason code, so the caller's transaction (when
   * there is one) rolls back and no activity success is recorded.
   */
  async #assertActivationAllowed(
    actor: Actor,
    providerId: string,
    modelId: string | null,
    modelKey: string | null,
    capabilities: readonly string[]
  ): Promise<void> {
    const decision = await this.providerPolicy.mayActivateModel({
      actor,
      providerId,
      modelId,
      modelKey,
      capabilities,
    })
    if (!decision.allowed) {
      throw new ModelActivationRefusedException(decision.reasonCode)
    }
  }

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

  private async resolveProviderEndpoint(
    sdkProvider: string,
    preset: AiProviderPreset | null | undefined,
    baseUrl: string | null | undefined
  ): Promise<{ preset: AiProviderPreset | null; baseUrl: string | null }> {
    if (sdkProvider !== 'openai_compatible') {
      if (preset || baseUrl) {
        throw new AiRequestRejectedException(400)
      }
      return { preset: null, baseUrl: null }
    }

    if (preset) {
      const endpoint = PRESET_ENDPOINTS[preset]
      if (!endpoint) {
        throw new AiRequestRejectedException(400)
      }
      return { preset, baseUrl: endpoint.chatBaseUrl }
    }

    if (!baseUrl || !baseUrl.trim()) {
      throw new AiRequestRejectedException(400)
    }

    try {
      const normalized = normalizeCustomProviderBaseUrl(baseUrl)
      await assertSafeProviderUrl(normalized)
      return { preset: null, baseUrl: normalized }
    } catch (error) {
      if (error instanceof UnsafeProviderUrlError) {
        throw new AiRequestRejectedException(400)
      }
      throw error
    }
  }

  async createProvider(actor: Actor, input: CreateProviderInput): Promise<AiProvider> {
    const endpoint = await this.resolveProviderEndpoint(
      input.sdkProvider,
      input.preset,
      input.baseUrl
    )
    const data: CreateAiProviderData = {
      name: input.name,
      sdkProvider: input.sdkProvider,
      preset: endpoint.preset,
      baseUrl: endpoint.baseUrl,
      apiKeyEncrypted: input.apiKey ? encryptAiProviderKey(input.apiKey) : null,
      enabled: input.enabled,
    }

    return db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
      const provider = await this.providerRepository.create(data, trx)
      await this.activityService.append(
        actor,
        {
          action: 'ai_provider.created',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: {
            providerId: provider.id,
            sdkProvider: provider.sdkProvider,
            ...(provider.preset ? { preset: provider.preset } : {}),
            baseUrlChanged: Boolean(provider.baseUrl),
          },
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
    const existing = await this.providerRepository.findById(providerId)
    if (!existing) {
      throw new AiProviderNotFoundException()
    }

    const nextSdkProvider = input.sdkProvider ?? existing.sdkProvider
    const nextPreset =
      input.preset !== undefined ? input.preset : (existing.preset as AiProviderPreset | null)

    const data: UpdateAiProviderData = {}
    let baseUrlChanged = false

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

    if (nextSdkProvider !== 'openai_compatible') {
      if (input.baseUrl !== undefined && input.baseUrl !== null) {
        throw new AiRequestRejectedException(400)
      }
      if (existing.preset !== null) {
        data.preset = null
      }
      if (existing.baseUrl !== null) {
        data.baseUrl = null
        baseUrlChanged = true
      }
    } else if (nextPreset) {
      // Preset endpoints are fixed in code and cannot be edited by the admin.
      const endpoint = PRESET_ENDPOINTS[nextPreset]
      if (!endpoint) {
        throw new AiRequestRejectedException(400)
      }
      if (existing.preset !== nextPreset) {
        data.preset = nextPreset
      }
      if (existing.baseUrl !== endpoint.chatBaseUrl) {
        data.baseUrl = endpoint.chatBaseUrl
        baseUrlChanged = true
      }
    } else if (input.baseUrl !== undefined) {
      const endpoint = await this.resolveProviderEndpoint('openai_compatible', null, input.baseUrl)
      if (endpoint.baseUrl !== existing.baseUrl) {
        data.baseUrl = endpoint.baseUrl
        baseUrlChanged = true
      }
      data.preset = null
    }

    return db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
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
          params: {
            providerId: provider.id,
            sdkProvider: provider.sdkProvider,
            ...(provider.preset ? { preset: provider.preset } : {}),
            baseUrlChanged,
          },
        },
        trx
      )
      return provider
    })
  }

  /** AIM-14: the provider, its key and its models go; what was used stays for the usage records. */
  async deleteProvider(actor: Actor, providerId: string): Promise<void> {
    await db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
      const provider = await this.providerRepository.findById(providerId, trx)
      if (!provider) {
        throw new AiProviderNotFoundException()
      }
      await this.functionModelRepository.clearProvider(providerId, trx)
      if ((await this.modelRepository.deleteUnusedOf(providerId, trx)) > 0) {
        await this.providerRepository.hide(provider, trx)
      } else {
        await this.providerRepository.delete(provider, trx)
      }
      await this.activityService.append(
        actor,
        {
          action: 'ai_provider.deleted',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { providerId, sdkProvider: provider.sdkProvider },
        },
        trx
      )
    })
  }

  /**
   * AIM-02/03 fetch-models sync: live ids come from the gateway; new
   * models are inserted disabled with neutral defaults (capability
   * `chat`, the provider's lowest existing price tier or `1`, zero costs
   * until the admin prices them); vanished models get `missing_since`
   * and are never deleted; reappearing models clear the mark. Admin's
   * settings on surviving models are never overwritten here. A model the
   * admin added by hand is never marked missing (AIM-09).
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

    let liveModels: AiListedModel[]
    try {
      liveModels = await this.gateway.listProviderModels({
        sdkProvider: provider.sdkProvider,
        apiKey,
        baseUrl: provider.baseUrl,
        preset: provider.preset,
      })
    } catch {
      // Provider errors can echo key material; the admin gets an honest,
      // generic fetch failure instead.
      throw new AiModelFetchFailedException()
    }
    const liveById = new Map<string, AiListedModel>()
    for (const model of liveModels) {
      if (!liveById.has(model.id)) {
        liveById.set(model.id, model)
      }
    }
    const liveIds = [...liveById.keys()]

    return db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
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
        const {
          capabilities: inferred,
          guessedFromName = [],
          voices = [],
        } = liveById.get(modelKey) ?? {}
        // `undefined` means the listing had no metadata (ID-only fallback); an empty
        // inferred set is a video or 3D model that is never a chat model.
        const capabilities = inferred ?? ['chat']
        const current = existingByKey.get(modelKey)
        if (!current) {
          await this.modelRepository.create(
            {
              providerId: provider.id,
              modelKey,
              capabilities,
              priceTier: defaultTier,
              priority: 0,
              costInputPerMtok: '0',
              costOutputPerMtok: '0',
              costCachePerMtok: null,
              costPerMinute: null,
              embeddingDims: 1024,
              enabled: false,
              missingSince: null,
              voices,
            },
            trx
          )
          addedCount += 1
          continue
        }
        if (voices.join() !== current.voices.join()) {
          await this.modelRepository.update(current.id, { voices }, trx)
        }
        if (inferred) {
          const existingCaps = Array.isArray(current.capabilities)
            ? (current.capabilities as AiCapability[])
            : []
          if (!current.enabled) {
            const changed =
              existingCaps.length !== inferred.length ||
              inferred.some((cap) => !existingCaps.includes(cap))
            // Never overwrite an admin edit: replace only what we stored
            // ourselves, which is the default (`['chat']`) or a guess from
            // the name, or a set the new inference only adds to.
            const untouched =
              (existingCaps.length === 1 && existingCaps[0] === 'chat') ||
              (guessedFromName.length > 0 &&
                withoutFeatures(existingCaps) === withoutFeatures(guessedFromName))
            const onlyAdds = existingCaps.every((cap) => inferred.includes(cap))
            if (changed && (untouched || onlyAdds)) {
              await this.modelRepository.update(current.id, { capabilities: inferred }, trx)
            }
          } else {
            // An enabled model only gains what it can also do, and never loses
            // a capability the admin chose. Vision needs the provider's word:
            // a guess from the name would bring back one the admin removed.
            const canGain: AiCapability[] = ['tools', 'reasoning']
            if (existingCaps.includes('chat') && !guessedFromName.includes('vision')) {
              canGain.push('vision')
            }
            const extras = inferred.filter(
              (cap) => canGain.includes(cap) && !existingCaps.includes(cap)
            )
            if (extras.length > 0) {
              await this.modelRepository.update(
                current.id,
                { capabilities: [...existingCaps, ...extras] },
                trx
              )
            }
          }
        }
      }

      for (const model of existing) {
        const isLive = liveSet.has(model.modelKey)
        if (!isLive && !model.missingSince && !model.addedManually) {
          await this.modelRepository.update(model.id, { missingSince: now }, trx)
          missingCount += 1
        } else if (isLive && model.missingSince) {
          // EXT-16: a reappearing enabled model is re-activated by this
          // sync, so activation is checked before persistence. A refusal
          // clears the missing mark (the model is listed again) but the
          // model stays disabled.
          if (model.enabled) {
            const decision = await this.providerPolicy.mayActivateModel({
              actor,
              providerId: provider.id,
              modelId: model.id,
              modelKey: model.modelKey,
              capabilities: Array.isArray(model.capabilities) ? model.capabilities : [],
            })
            if (!decision.allowed) {
              await this.modelRepository.update(
                model.id,
                { missingSince: null, enabled: false },
                trx
              )
              restoredCount += 1
              continue
            }
          }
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
   * The model that may serve embeddings (VEC-31/32): the admin's choice
   * (AIM-11), then the first enabled candidate in resolution order (price tier asc, priority desc) whose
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
    const { chosen, automatic } = await this.routing.candidates('embedding')
    const candidate = [...chosen, ...automatic].find(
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

  /** Whether an enabled model with this capability has a provider with a stored key. */
  async hasServableModel(capability: AiCapability): Promise<boolean> {
    const { automatic } = await this.routing.candidates(capability)
    return automatic.some(({ provider }) => provider.apiKeyEncrypted !== null)
  }

  /** Catalog model key by row id (the gateway serves ids, VEC-33 records keys). */
  async findModelKey(modelId: string): Promise<string | null> {
    const model = await this.modelRepository.findById(modelId)
    return model?.modelKey ?? null
  }

  /**
   * AIM-09: a model the provider's list does not show, added by its ID. It
   * starts disabled like a fetched one. An ID that went missing from the
   * list comes back with the settings it had.
   */
  async addModel(actor: Actor, providerId: string, input: AddModelInput): Promise<AiModel> {
    if (input.capabilities.length === 0) {
      throw new AiRequestRejectedException()
    }
    return db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
      const provider = await this.providerRepository.findById(providerId, trx)
      if (!provider) {
        throw new AiProviderNotFoundException()
      }
      const existing = await this.modelRepository.findByProviderAndKey(
        providerId,
        input.modelKey,
        trx
      )
      if (existing && !existing.missingSince) {
        throw new AiModelExistsException()
      }
      const model = existing
        ? await this.modelRepository.update(
            existing.id,
            { addedManually: true, missingSince: null },
            trx
          )
        : await this.modelRepository.create(
            {
              providerId,
              modelKey: input.modelKey,
              capabilities: input.capabilities,
              priceTier:
                (await this.modelRepository.lowestPriceTierForProvider(providerId, trx)) ?? '1',
              priority: 0,
              costInputPerMtok: '0',
              costOutputPerMtok: '0',
              costCachePerMtok: null,
              costPerMinute: null,
              embeddingDims: 1024,
              enabled: false,
              missingSince: null,
              addedManually: true,
            },
            trx
          )
      if (!model) {
        throw new AiModelNotFoundException()
      }
      await this.activityService.append(
        actor,
        {
          action: 'ai_model.added',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { modelId: model.id, providerId },
        },
        trx
      )
      return model
    })
  }

  /** AIM-10: only a model the admin added, and only while it was never used. */
  async deleteModel(actor: Actor, providerId: string, modelId: string): Promise<void> {
    await db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
      const model = await this.modelRepository.findById(modelId, trx)
      if (!model || model.providerId !== providerId || !model.addedManually) {
        throw new AiModelNotFoundException()
      }
      if (!(await this.modelRepository.deleteUnused(modelId, trx))) {
        throw new AiModelInUseException()
      }
      await this.activityService.append(
        actor,
        {
          action: 'ai_model.deleted',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { modelId, providerId },
        },
        trx
      )
    })
  }

  async updateModel(actor: Actor, modelId: string, input: UpdateModelInput): Promise<AiModel> {
    // R9b defense in depth: the Vine validator enforces this at the HTTP
    // edge; the service refuses a capability-less model regardless.
    if (input.capabilities !== undefined && input.capabilities.length === 0) {
      throw new AiRequestRejectedException()
    }
    // EXT-16: turning a model on is activation — checked before the
    // transaction opens, so a refusal persists nothing at all.
    const existingBefore = await this.modelRepository.findById(modelId)
    if (existingBefore && input.enabled === true && !existingBefore.enabled) {
      await this.#assertActivationAllowed(
        actor,
        existingBefore.providerId,
        existingBefore.id,
        input.modelKey ?? existingBefore.modelKey,
        input.capabilities ?? existingBefore.capabilities
      )
    }
    return db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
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
