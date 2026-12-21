import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AiProvider from '#models/ai_provider'

export interface CreateAiProviderData {
  name: string
  sdkProvider: string
  baseUrl?: string | null
  preset?: string | null
  apiKeyEncrypted: Buffer | null
  enabled: boolean
}

export type UpdateAiProviderData = Partial<CreateAiProviderData>

export default class AiProviderRepository {
  listAll(trx?: TransactionClientContract): Promise<AiProvider[]> {
    return AiProvider.query({ client: trx }).orderBy('name', 'asc').exec()
  }

  findById(id: string, trx?: TransactionClientContract): Promise<AiProvider | null> {
    return AiProvider.query({ client: trx }).where('id', id).first()
  }

  findByIds(ids: string[], trx?: TransactionClientContract): Promise<AiProvider[]> {
    if (ids.length === 0) {
      return Promise.resolve([])
    }
    return AiProvider.query({ client: trx }).whereIn('id', ids).exec()
  }

  create(data: CreateAiProviderData, trx?: TransactionClientContract): Promise<AiProvider> {
    return AiProvider.create(
      {
        name: data.name,
        sdkProvider: data.sdkProvider,
        baseUrl: data.baseUrl ?? null,
        preset: data.preset ?? null,
        apiKeyEncrypted: data.apiKeyEncrypted,
        enabled: data.enabled,
      },
      { client: trx }
    )
  }

  async update(
    id: string,
    data: UpdateAiProviderData,
    trx?: TransactionClientContract
  ): Promise<AiProvider | null> {
    const provider = await this.findById(id, trx)
    if (!provider) {
      return null
    }
    provider.merge(data)
    if (trx) {
      provider.useTransaction(trx)
    }
    await provider.save()
    return provider
  }
}
