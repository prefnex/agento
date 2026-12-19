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
  /** PRV-07 message retention pick; null = keep forever. */
  messageRetentionDays?: number | null
  /** BG-03 quiet-hours window ("HH:MM" local); null = product default. */
  quietStart?: string | null
  quietEnd?: string | null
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

  /**
   * Users who picked a finite message retention (K046 purge job):
   * `message_retention_days` null means keep forever and never appears.
   */
  async listWithRetention(
    trx?: TransactionClientContract
  ): Promise<Array<{ userId: string; retentionDays: number }>> {
    const rows = await UserPreference.query({ client: trx })
      .whereNotNull('message_retention_days')
      .select('userId', 'messageRetentionDays')
    return rows.map((row) => ({ userId: row.userId, retentionDays: row.messageRetentionDays! }))
  }

  /** Reset the row entirely (K046 everything scope: defaults re-apply). */
  async deleteForUser(userId: string, trx: TransactionClientContract): Promise<boolean> {
    const [deleted] = await UserPreference.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted > 0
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

  /** ENC-42 deep-file-search opt-in (K051): same upsert discipline. */
  async upsertDeepFileSearch(
    userId: string,
    enabled: boolean,
    trx?: TransactionClientContract
  ): Promise<UserPreference> {
    const existing = await this.findByUserId(userId, trx)
    if (existing) {
      existing.merge({ deepFileSearch: enabled })
      if (trx) {
        existing.useTransaction(trx)
      }
      await existing.save()
      return existing
    }
    return UserPreference.create({ userId, deepFileSearch: enabled }, { client: trx })
  }
}
