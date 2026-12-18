import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AssistantProfile from '#models/assistant_profile'

export interface UpsertAssistantProfileData {
  assistantName: string
  personalityPresetId: string | null
  stylePresetId: string | null
  customDescription: string
  avatarPreset: string
  avatarFileId: string | null
}

export default class AssistantProfileRepository {
  findByUserId(userId: string, trx?: TransactionClientContract): Promise<AssistantProfile | null> {
    return AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .first()
  }

  async upsertForUser(
    userId: string,
    data: UpsertAssistantProfileData,
    trx?: TransactionClientContract
  ): Promise<AssistantProfile> {
    const existing = await this.findByUserId(userId, trx)

    if (existing) {
      existing.merge(data)
      if (trx) {
        existing.useTransaction(trx)
      }
      await existing.save()
      return existing
    }

    return AssistantProfile.create({ userId, ...data }, { client: trx })
  }
}
