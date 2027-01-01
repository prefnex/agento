import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import type { DateTime } from 'luxon'
import AssistantProfile from '#models/assistant_profile'
import type { Welcome } from '#services/personalization/welcome'

export interface UpsertAssistantProfileData {
  assistantName: string
  personalityPresetId: string | null
  stylePresetId: string | null
  customDescription: string
  avatarPreset: string
  avatarFileId: string | null
  voice?: string | null
}

export default class AssistantProfileRepository {
  findByUserId(userId: string, trx?: TransactionClientContract): Promise<AssistantProfile | null> {
    return AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .first()
  }

  /** Holds the user's personalization until the transaction ends. */
  lockForUser(userId: string, trx: TransactionClientContract): Promise<AssistantProfile | null> {
    return AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .forUpdate()
      .first()
  }

  async updateWelcome(
    userId: string,
    data: { welcome: Welcome | null; welcomedAt?: DateTime },
    trx?: TransactionClientContract
  ): Promise<void> {
    await AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .update(data)
  }

  /** Delete the owner's profile in the caller's tx (K046 everything scope). */
  async deleteForUser(userId: string, trx: TransactionClientContract): Promise<boolean> {
    const [deleted] = await AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted > 0
  }

  /** The first profile of a user. A page reads it in several places at once: the first one wins. */
  async provisionForUser(
    userId: string,
    data: UpsertAssistantProfileData,
    trx?: TransactionClientContract
  ): Promise<AssistantProfile> {
    await (trx ?? db).rawQuery(
      `INSERT INTO assistant_profiles
         (user_id, assistant_name, personality_preset_id, style_preset_id,
          custom_description, avatar_preset, avatar_file_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO NOTHING`,
      [
        userId,
        data.assistantName,
        data.personalityPresetId,
        data.stylePresetId,
        data.customDescription,
        data.avatarPreset,
        data.avatarFileId,
      ]
    )
    return AssistantProfile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .firstOrFail()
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
