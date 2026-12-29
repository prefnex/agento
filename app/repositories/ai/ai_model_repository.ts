import { type DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AiModel, { type AiCapability } from '#models/ai_model'
import type AiProvider from '#models/ai_provider'

export interface CreateAiModelData {
  providerId: string
  modelKey: string
  capabilities: string[]
  priceTier: string
  priority: number
  costInputPerMtok: string
  costOutputPerMtok: string
  costCachePerMtok: string | null
  costPerMinute: string | null
  embeddingDims: number
  enabled: boolean
  missingSince: DateTime | null
  addedManually?: boolean
}

export type UpdateAiModelData = Partial<CreateAiModelData>

export interface ResolvedAiCandidate {
  model: AiModel
  provider: AiProvider
}

export default class AiModelRepository {
  listForProvider(providerId: string, trx?: TransactionClientContract): Promise<AiModel[]> {
    return AiModel.query({ client: trx })
      .where('provider_id', providerId)
      .orderBy('model_key', 'asc')
      .exec()
  }

  listAll(trx?: TransactionClientContract): Promise<AiModel[]> {
    return AiModel.query({ client: trx }).orderBy('model_key', 'asc').exec()
  }

  findById(id: string, trx?: TransactionClientContract): Promise<AiModel | null> {
    return AiModel.query({ client: trx }).where('id', id).first()
  }

  findByProviderAndKey(
    providerId: string,
    modelKey: string,
    trx?: TransactionClientContract
  ): Promise<AiModel | null> {
    return AiModel.query({ client: trx }).where({ providerId, modelKey }).first()
  }

  create(data: CreateAiModelData, trx?: TransactionClientContract): Promise<AiModel> {
    return AiModel.create(
      {
        providerId: data.providerId,
        modelKey: data.modelKey,
        capabilities: data.capabilities,
        priceTier: data.priceTier,
        priority: data.priority,
        costInputPerMtok: data.costInputPerMtok,
        costOutputPerMtok: data.costOutputPerMtok,
        costCachePerMtok: data.costCachePerMtok,
        costPerMinute: data.costPerMinute,
        embeddingDims: data.embeddingDims,
        enabled: data.enabled,
        missingSince: data.missingSince,
        addedManually: data.addedManually ?? false,
      },
      { client: trx }
    )
  }

  async update(
    id: string,
    data: UpdateAiModelData,
    trx?: TransactionClientContract
  ): Promise<AiModel | null> {
    const model = await this.findById(id, trx)
    if (!model) {
      return null
    }
    model.merge(data)
    if (trx) {
      model.useTransaction(trx)
    }
    await model.save()
    return model
  }

  /** Deletes the model unless usage records point at it. */
  async deleteUnused(id: string, trx: TransactionClientContract): Promise<boolean> {
    const [deleted] = await AiModel.query({ client: trx })
      .where('id', id)
      .whereNotExists((usage) => {
        usage.from('usage_records').whereColumn('usage_records.model_id', 'ai_models.id')
      })
      .delete()
    return Number(deleted) > 0
  }

  /**
   * Resolution candidates for a capability (AIM-07): enabled models that
   * have not vanished from their provider, under an enabled provider,
   * ordered by price tier ascending then priority descending. The caller
   * (gateway) restricts fallback to the primary candidate's tier.
   *
   * Q2 (intended semantics): this returns ALL candidates in resolution
   * order; the gateway usable-filters (key/support) before picking the
   * primary tier, so an emptier cheapest tier promotes the next tier to
   * primary by resolution — and exhaustion of that tier alerts admins.
   */
  async resolveCandidates(
    capability: AiCapability,
    providersById: Map<string, AiProvider>,
    trx?: TransactionClientContract
  ): Promise<ResolvedAiCandidate[]> {
    const models = await AiModel.query({ client: trx })
      .where('enabled', true)
      .whereNull('missing_since')
      .whereRaw('? = ANY (capabilities)', [capability])
      .orderBy('price_tier', 'asc')
      .orderBy('priority', 'desc')
      .orderBy('model_key', 'asc')
      .exec()

    const candidates: ResolvedAiCandidate[] = []
    for (const model of models) {
      const provider = providersById.get(model.providerId)
      if (provider && provider.enabled) {
        candidates.push({ model, provider })
      }
    }
    return candidates
  }

  /** Lowest existing price tier for a provider (fetch-models default). */
  async lowestPriceTierForProvider(
    providerId: string,
    trx?: TransactionClientContract
  ): Promise<string | null> {
    const rows = await AiModel.query({ client: trx })
      .where('provider_id', providerId)
      .orderBy('price_tier', 'asc')
      .limit(1)
      .exec()
    return rows[0]?.priceTier ?? null
  }
}
