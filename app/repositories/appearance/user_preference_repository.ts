import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UserPreference from '#models/user_preference'

export interface UpsertAppearancePreferencesData {
  themeMode?: string
  themeAccent?: string | null
  themePreset?: string | null
  reduceTransparency?: boolean
  reduceMotion?: boolean
  /** PRV-02 auto-save switch (memory dashboard + settings share it). */
  autoMemory?: boolean
}

/**
 * Owns the `user_preferences` row (one per user). Every read/write is
 * scoped by the mandatory `userId` (IAM-12, DAC-22) so a caller can
 * never reach another user's preferences.
 */
export default class UserPreferenceRepository {
  findByUserId(userId: string, trx?: TransactionClientContract): Promise<UserPreference | null> {
    return UserPreference.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .first()
  }

  async upsertAppearance(
    userId: string,
    patch: UpsertAppearancePreferencesData,
    trx?: TransactionClientContract
  ): Promise<UserPreference> {
    const existing = await this.findByUserId(userId, trx)

    if (existing) {
      existing.merge(patch)
      if (trx) {
        existing.useTransaction(trx)
      }
      await existing.save()
      return existing
    }

    return UserPreference.create({ userId, ...patch }, { client: trx })
  }
}
