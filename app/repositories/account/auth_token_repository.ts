import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AuthToken from '#models/auth_token'

export type AuthTokenPurpose =
  | 'verify_email'
  | 'reset_password'
  | 'change_email'
  | 'reauth'
  | 'vault_download_all'
  | 'data_export'

export interface CreateAuthTokenData {
  userId: string
  purpose: AuthTokenPurpose
  tokenHash: Buffer
  newEmail?: string | null
  expiresAt: DateTime
}

function toDateTime(value: unknown): DateTime {
  if (value instanceof DateTime) {
    return value
  }
  if (value instanceof Date) {
    return DateTime.fromJSDate(value)
  }
  if (typeof value === 'string') {
    return DateTime.fromISO(value)
  }
  return DateTime.now()
}

export default class AuthTokenRepository {
  async createToken(
    data: CreateAuthTokenData,
    trx?: TransactionClientContract
  ): Promise<AuthToken> {
    return AuthToken.create(
      {
        userId: data.userId,
        purpose: data.purpose,
        tokenHash: data.tokenHash,
        newEmail: data.newEmail ?? null,
        expiresAt: data.expiresAt,
        usedAt: null,
      },
      { client: trx }
    )
  }

  /**
   * Atomically consumes a token (DAC-33): a single conditional UPDATE only
   * matches a token that is unused and unexpired at `now`, so concurrent
   * requests cannot consume the same token twice.
   */
  async consumeValidToken(
    tokenHash: Buffer,
    purpose: AuthTokenPurpose,
    now?: DateTime,
    trx?: TransactionClientContract
  ): Promise<AuthToken | null> {
    // T701: expiry and consumption are evaluated against the database clock
    // (PostgreSQL NOW()), not a caller-supplied timestamp. `now` is kept only
    // as an optional fallback for mapping the returned row.
    const client = trx ?? db
    const result = await client.rawQuery(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW()
       RETURNING *`,
      [tokenHash, purpose]
    )
    const rows: Array<Record<string, unknown>> = Array.isArray(result)
      ? (result as Array<Record<string, unknown>>)
      : ((result as { rows?: Array<Record<string, unknown>> }).rows ?? [])
    const row = rows[0]
    if (!row) {
      return null
    }

    const rawHash = row.token_hash
    const token = new AuthToken()
    token.merge({
      id: row.id as string,
      userId: row.user_id as string,
      purpose: row.purpose as string,
      tokenHash:
        rawHash instanceof Buffer
          ? rawHash
          : rawHash instanceof Uint8Array
            ? Buffer.from(rawHash)
            : Buffer.from(String(rawHash ?? '')),
      newEmail: (row.new_email as string | null) ?? null,
      expiresAt: toDateTime(row.expires_at),
      usedAt: row.used_at ? toDateTime(row.used_at) : (now ?? DateTime.now()),
    })
    return token
  }

  /**
   * Reads a still-valid token without consuming it (K049 download-all
   * status poll): same unused + unexpired rule as the consume UPDATE,
   * evaluated against the database clock.
   */
  async findValidToken(
    tokenHash: Buffer,
    purpose: AuthTokenPurpose,
    userId: string
  ): Promise<AuthToken | null> {
    return AuthToken.query()
      .withScopes((scopes) => scopes.forUser(userId))
      .where('purpose', purpose)
      .where('tokenHash', tokenHash)
      .whereNull('used_at')
      .whereRaw('expires_at > NOW()')
      .first()
  }

  /**
   * The user's currently valid token for a purpose (K047 export
   * dedupe/download): latest unconsumed, unexpired row by the DB
   * clock, or null. The caller never learns the raw token from it.
   */
  async findActiveForUser(userId: string, purpose: AuthTokenPurpose): Promise<AuthToken | null> {
    return AuthToken.query()
      .withScopes((scopes) => scopes.forUser(userId))
      .where('purpose', purpose)
      .whereNull('used_at')
      .whereRaw('expires_at > NOW()')
      .orderBy('expiresAt', 'desc')
      .first()
  }

  /**
   * Deletes expired-but-unconsumed rows for (user, purpose) — the
   * one-active partial unique index (K047-R9) counts them as active,
   * so the issue path clears them (DB clock) before inserting.
   */
  async deleteExpiredUnconsumed(
    userId: string,
    purpose: AuthTokenPurpose,
    trx?: TransactionClientContract
  ): Promise<void> {
    await AuthToken.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .where('purpose', purpose)
      .whereNull('used_at')
      .whereRaw('expires_at <= NOW()')
      .delete()
  }

  async invalidateActiveForUser(
    userId: string,
    purpose: AuthTokenPurpose,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<void> {
    await AuthToken.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .where('purpose', purpose)
      .whereNull('used_at')
      .update({ usedAt: now })
  }

  async listForUser(
    userId: string,
    purpose?: AuthTokenPurpose,
    trx?: TransactionClientContract
  ): Promise<AuthToken[]> {
    const query = AuthToken.query({ client: trx }).withScopes((scopes) => scopes.forUser(userId))
    if (purpose) {
      query.where('purpose', purpose)
    }
    return query.orderBy('expires_at', 'desc')
  }
}
