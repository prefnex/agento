import { DateTime } from 'luxon'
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

/** Every read leaves out the deleted providers (AIM-14). */
export default class AiProviderRepository {
  listAll(trx?: TransactionClientContract): Promise<AiProvider[]> {
    return AiProvider.query({ client: trx }).whereNull('deleted_at').orderBy('name', 'asc').exec()
  }

  findById(id: string, trx?: TransactionClientContract): Promise<AiProvider | null> {
    return AiProvider.query({ client: trx }).where('id', id).whereNull('deleted_at').first()
  }

  findByIds(ids: string[], trx?: TransactionClientContract): Promise<AiProvider[]> {
    if (ids.length === 0) {
      return Promise.resolve([])
    }
    return AiProvider.query({ client: trx }).whereIn('id', ids).whereNull('deleted_at').exec()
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

  async delete(provider: AiProvider, trx: TransactionClientContract): Promise<void> {
    await provider.useTransaction(trx).delete()
  }

  /** Hides a provider whose models have usage records, and forgets its key. */
  async hide(provider: AiProvider, trx: TransactionClientContract): Promise<void> {
    await provider
      .merge({ deletedAt: DateTime.now(), apiKeyEncrypted: null, enabled: false })
      .useTransaction(trx)
      .save()
  }
}
