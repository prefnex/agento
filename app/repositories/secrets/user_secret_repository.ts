import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import UserKey from '#models/user_key'
import UserSecret from '#models/user_secret'

export interface CreateUserKeyData {
  userId: string
  version: number
  wrappedKey: Buffer
  nonce: Buffer
  keyProvider: string
  masterKeyRef: string | null
}

export interface CreateUserSecretData {
  userId: string
  userKeyId: string
  kind: string
  label: string
  allowedHost: string
  ciphertext: Buffer
  nonce: Buffer
  connectionId: string | null
  aiProviderId: string | null
  expiresAt: Date | null
}

/**
 * All `user_secrets` + `user_keys` queries (ARC-10/11): every method is
 * owner-scoped through the models' `forUser` scope, so a foreign user's
 * rows never come back. The service decides what a missing row means
 * (existence-hiding 404); the repository only fetches and writes.
 */
export default class UserSecretRepository {
  listForUser(userId: string, trx?: TransactionClientContract): Promise<UserSecret[]> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .orderBy('created_at', 'desc')
      .exec()
  }

  findForUser(
    userId: string,
    secretId: string,
    trx?: TransactionClientContract
  ): Promise<UserSecret | null> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', secretId)
      .first()
  }

  /**
   * The newest matching BYOK secret for one provider (byok resolution,
   * K041-R2): a replacement secret wins over the one it replaced, so an
   * expired or wrong-host oldest row can no longer mask a valid newer
   * secret. A refused newest still shadows older valid ones — by
   * design: the newest row represents current intent.
   */
  findByokForProvider(
    userId: string,
    aiProviderId: string,
    trx?: TransactionClientContract
  ): Promise<UserSecret | null> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('kind', 'byok')
      .where('ai_provider_id', aiProviderId)
      .orderBy('created_at', 'desc')
      .first()
  }

  /**
   * Serializes first-use user-key minting per user (K041-R1): held to
   * the end of the caller's transaction (channel_link_code precedent),
   * so two concurrent first-secret creates cannot both mint past the
   * one-active partial unique index.
   */
  async lockUserKeyMint(userId: string, trx: TransactionClientContract): Promise<void> {
    await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(? || ?))', ['user_key:', userId])
  }

  createSecret(data: CreateUserSecretData, trx?: TransactionClientContract): Promise<UserSecret> {
    return UserSecret.create(
      {
        ...data,
        expiresAt: data.expiresAt ? DateTime.fromJSDate(data.expiresAt) : null,
      },
      { client: trx }
    )
  }

  /** Owner secret count, values never read (K046 everything preview). */
  async countForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /**
   * The newest secret of one kind bound to one connection (K062
   * token resolution): OAuth access/refresh rows are keyed by
   * `connection_id` + kind, newest wins like the BYOK read.
   */
  findByConnectionKind(
    userId: string,
    connectionId: string,
    kind: string,
    trx?: TransactionClientContract
  ): Promise<UserSecret | null> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('kind', kind)
      .where('connection_id', connectionId)
      .orderBy('created_at', 'desc')
      .first()
  }

  listByConnection(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<UserSecret[]> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('connection_id', connectionId)
      .orderBy('created_at', 'desc')
      .exec()
  }

  /** Delete every secret bound to one connection in the caller's tx (K062 disconnect cascade). */
  async deleteByConnection(
    userId: string,
    connectionId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    const [deleted] = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('connection_id', connectionId)
      .delete()
    return deleted
  }

  /** Wipe every secret value of the owner in the caller's tx (K046). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .delete()
    return deleted
  }

  deleteSecret(secret: UserSecret, trx?: TransactionClientContract): Promise<void> {
    return trx ? secret.useTransaction(trx).delete() : secret.delete()
  }

  findActiveUserKey(userId: string, trx?: TransactionClientContract): Promise<UserKey | null> {
    return UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('status', 'active')
      .first()
  }

  findUserKeyById(
    userId: string,
    userKeyId: string,
    trx?: TransactionClientContract
  ): Promise<UserKey | null> {
    return UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', userKeyId)
      .first()
  }

  createUserKey(data: CreateUserKeyData, trx?: TransactionClientContract): Promise<UserKey> {
    return UserKey.create(
      {
        userId: data.userId,
        version: data.version,
        wrappedKey: data.wrappedKey,
        nonce: data.nonce,
        keyProvider: data.keyProvider,
        masterKeyRef: data.masterKeyRef,
        status: 'active',
      },
      { client: trx }
    )
  }

  /** Highest key version for the user (next rotation version). */
  async maxUserKeyVersion(userId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .max('version as version')
      .first()
    return row?.version ?? 0
  }
}
