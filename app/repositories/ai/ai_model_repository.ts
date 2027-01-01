import { type DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AiModel from '#models/ai_model'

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
  /** The voices the provider lists for the model. Empty when it lists none. */
  voices?: string[]
}

export type UpdateAiModelData = Partial<CreateAiModelData>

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
        voices: data.voices ?? [],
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

  /** Deletes a provider's models, and turns off those usage records point at. Says how many stayed. */
  async deleteUnusedOf(providerId: string, trx: TransactionClientContract): Promise<number> {
    await AiModel.query({ client: trx })
      .where('provider_id', providerId)
      .whereNotExists((usage) => {
        usage.from('usage_records').whereColumn('usage_records.model_id', 'ai_models.id')
      })
      .delete()
    const [kept] = await AiModel.query({ client: trx })
      .where('provider_id', providerId)
      .update({ enabled: false })
    return Number(kept)
  }

  /**
   * Enabled models that have not vanished from their provider, in
   * resolution order (AIM-07): price tier ascending, then priority
   * descending. The gateway keeps the fallback inside the first usable
   * one's tier.
   */
  listServable(): Promise<AiModel[]> {
    return AiModel.query()
      .where('enabled', true)
      .whereNull('missing_since')
      .orderBy('price_tier', 'asc')
      .orderBy('priority', 'desc')
      .orderBy('model_key', 'asc')
      .exec()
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
