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

  /** Holds the user's personalization until the transaction ends. */
  async lockForUser(userId: string, trx: TransactionClientContract): Promise<void> {
    await AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .forUpdate()
      .first()
  }

  /** Delete the owner's profile in the caller's tx (K046 everything scope). */
  async deleteForUser(userId: string, trx: TransactionClientContract): Promise<boolean> {
    const [deleted] = await AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted > 0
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
