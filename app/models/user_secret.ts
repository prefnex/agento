import { column, scope } from '@adonisjs/lucid/orm'
import { UserSecretSchema } from '#database/schema'

/**
 * Secret kinds (SEC-05): API keys and official-link OAuth tokens only.
 * There is deliberately no `password` kind in this version — the
 * migration CHECK mirrors this list exactly.
 */
export const USER_SECRET_KINDS = ['oauth_access', 'oauth_refresh', 'api_key', 'byok'] as const
export type UserSecretKind = (typeof USER_SECRET_KINDS)[number]

/**
 * One user credential encrypted under the user's key (SCR-01, ENC-30):
 * only `ciphertext` + `nonce` bytes are stored, labeled with the single
 * host it may be sent to (SCR-04). The ciphertext columns are excluded
 * from default serialization so a stray `toJSON()` can never carry them
 * (SCR-05); the plaintext is never stored at all.
 */
export default class UserSecret extends UserSecretSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  @column({ serializeAs: null })
  declare ciphertext: Buffer

  @column({ serializeAs: null })
  declare nonce: Buffer
}
