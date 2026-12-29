import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

const TABLE = 'auth_access_tokens'

/**
 * Deletes the app's access tokens (T109). Creating and verifying them
 * belongs to the auth package (`User.accessTokens`).
 */
export default class AccessTokenRepository {
  async deleteForDevice(
    userId: string,
    deviceId: string,
    trx?: TransactionClientContract
  ): Promise<void> {
    await (trx ?? db).from(TABLE).where('tokenable_id', userId).where('name', deviceId).delete()
  }

  /** Deletes every token whose device is revoked or gone. */
  async deleteWithoutActiveDevice(trx?: TransactionClientContract): Promise<void> {
    await (trx ?? db)
      .from(TABLE)
      .whereNotExists((query) => {
        query
          .from('user_devices')
          .whereNull('user_devices.revoked_at')
          .whereColumn('user_devices.user_id', `${TABLE}.tokenable_id`)
          .whereRaw(`user_devices.id::text = ${TABLE}.name`)
      })
      .delete()
  }
}
