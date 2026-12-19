import { column, scope } from '@adonisjs/lucid/orm'
import { UserKeySchema } from '#database/schema'

/**
 * `pending` (K048, ENC-20): a rotation successor minted while the old
 * version stays `active` and keeps serving new writes; it becomes the
 * single active version only when the drain completes and the old
 * version is retired in the same transaction.
 */
export const USER_KEY_STATUSES = ['active', 'retired', 'pending'] as const
export type UserKeyStatus = (typeof USER_KEY_STATUSES)[number]

/**
 * A user's encryption key wrapped by the master key (ENC-01, ENC-10):
 * `wrappedKey`/`nonce` are the K007 KeyProvider wrap output, safe to
 * store — the raw key itself never touches the database.
 */
export default class UserKey extends UserKeySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  // Parity with UserSecret (K041-R6): wrapped key material never
  // serializes out of a model by accident (SCR-05).
  @column({ serializeAs: null })
  declare wrappedKey: Buffer

  @column({ serializeAs: null })
  declare nonce: Buffer
}
