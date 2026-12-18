import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import RecoveryCode from '#models/recovery_code'

export default class RecoveryCodeRepository {
  async replaceAllForUser(
    userId: string,
    codeHashes: Buffer[],
    trx?: TransactionClientContract
  ): Promise<void> {
    await RecoveryCode.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .delete()

    if (codeHashes.length > 0) {
      await RecoveryCode.createMany(
        codeHashes.map((codeHash) => ({ userId, codeHash, usedAt: null })),
        { client: trx }
      )
    }
  }

  /**
   * Atomically consumes one unused recovery code by its hash (DAC-33): the
   * conditional UPDATE only matches a row that is still unused, so a code
   * cannot be spent twice even under concurrent sign-ins.
   */
  async consumeMatchingHashAtomic(
    userId: string,
    codeHash: Buffer,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await RecoveryCode.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('code_hash', codeHash)
      .whereNull('used_at')
      .update({ usedAt: DateTime.now() })
    return Number(rows[0] ?? 0) === 1
  }

  async countRemaining(userId: string, trx?: TransactionClientContract): Promise<number> {
    const rows = await RecoveryCode.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereNull('used_at')
      .count('* as total')
    return Number(rows[0]?.$extras?.total ?? 0)
  }
}
