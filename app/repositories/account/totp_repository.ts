import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UserTotp from '#models/user_totp'

export default class TotpRepository {
  findByUserId(userId: string, trx?: TransactionClientContract): Promise<UserTotp | null> {
    return UserTotp.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .first()
  }

  async upsert(
    userId: string,
    secretEncrypted: Buffer,
    trx?: TransactionClientContract,
    lastUsedStep: number | null = null
  ): Promise<UserTotp> {
    const existing = await this.findByUserId(userId, trx)
    if (existing) {
      existing.merge({ secretEncrypted, enabledAt: DateTime.now(), lastUsedStep })
      if (trx) existing.useTransaction(trx)
      await existing.save()
      return existing
    }

    return UserTotp.create(
      {
        userId,
        secretEncrypted,
        lastUsedStep,
        enabledAt: DateTime.now(),
      },
      { client: trx }
    )
  }

  /**
   * Atomically advances the last-used TOTP step (DAC-33): the conditional
   * UPDATE only matches a row whose recorded step is still older than the
   * candidate, so two concurrent uses of the same code cannot both pass
   * (IAM-07 anti-replay).
   */
  async updateLastUsedStepAtomic(
    userId: string,
    step: number,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await UserTotp.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where((query) => {
        query.whereNull('last_used_step').orWhere('last_used_step', '<', step)
      })
      .update({ lastUsedStep: step })
    return Number(rows[0] ?? 0) === 1
  }

  async deleteByUserId(userId: string, trx?: TransactionClientContract): Promise<void> {
    await UserTotp.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .delete()
  }
}
