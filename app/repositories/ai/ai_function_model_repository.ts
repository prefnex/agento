import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AiFunctionModel, { type AiFunction } from '#models/ai_function_model'

export interface FunctionModelChoice {
  modelId: string
  fallbackModelId: string | null
  voice?: string | null
}

export default class AiFunctionModelRepository {
  listAll(trx?: TransactionClientContract): Promise<AiFunctionModel[]> {
    return AiFunctionModel.query({ client: trx }).exec()
  }

  async save(
    name: AiFunction,
    choice: FunctionModelChoice,
    trx: TransactionClientContract
  ): Promise<void> {
    await AiFunctionModel.updateOrCreate({ function: name }, choice, { client: trx })
  }

  /** Forgets every choice of a provider's models: those functions go back to the usual order. */
  async clearProvider(providerId: string, trx: TransactionClientContract): Promise<void> {
    const models = () => trx.from('ai_models').select('id').where('provider_id', providerId)
    await AiFunctionModel.query({ client: trx }).whereIn('model_id', models()).delete()
    await AiFunctionModel.query({ client: trx })
      .whereIn('fallback_model_id', models())
      .update({ fallbackModelId: null })
  }

  async clear(name: AiFunction, trx: TransactionClientContract): Promise<void> {
    await AiFunctionModel.query({ client: trx }).where('function', name).delete()
  }
}
