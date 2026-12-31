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

  async clear(name: AiFunction, trx: TransactionClientContract): Promise<void> {
    await AiFunctionModel.query({ client: trx }).where('function', name).delete()
  }
}
