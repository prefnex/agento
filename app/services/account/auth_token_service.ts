import { inject } from '@adonisjs/core'
import { createHash, randomBytes } from 'node:crypto'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AuthTokenRepository, {
  type AuthTokenPurpose,
} from '#repositories/account/auth_token_repository'
import type AuthToken from '#models/auth_token'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'

export type { AuthTokenPurpose }

export interface IssueAuthTokenParams {
  userId: string
  purpose: AuthTokenPurpose
  ttlMinutes: number
  newEmail?: string | null
  invalidatePrevious?: boolean
}

export interface IssueAuthTokenResult {
  rawToken: string
  expiresAt: DateTime
}

function hashRawToken(rawToken: string): Buffer {
  return createHash('sha256').update(rawToken).digest()
}

@inject()
export default class AuthTokenService {
  constructor(private tokens: AuthTokenRepository) {}

  /**
   * Issues a one-time token. Only the SHA-256 hash of the raw token is
   * stored (`token_hash bytea`); the raw token is returned to the caller
   * for delivery and is never persisted or logged (SCR-05).
   */
  async issue(
    params: IssueAuthTokenParams,
    trx?: TransactionClientContract
  ): Promise<IssueAuthTokenResult> {
    const now = DateTime.now()
    // K047-R9: clear expired-unconsumed rows first so the
    // one-active partial unique index never blocks a fresh issue
    // on a stale token.
    await this.tokens.deleteExpiredUnconsumed(params.userId, params.purpose, trx)
    if (params.invalidatePrevious) {
      await this.tokens.invalidateActiveForUser(params.userId, params.purpose, now, trx)
    }

    const rawToken = randomBytes(32).toString('base64url')
    const expiresAt = now.plus({ minutes: params.ttlMinutes })

    await this.tokens.createToken(
      {
        userId: params.userId,
        purpose: params.purpose,
        tokenHash: hashRawToken(rawToken),
        newEmail: params.newEmail ?? null,
        expiresAt,
      },
      trx
    )

    return { rawToken, expiresAt }
  }

  /** Non-consuming validity check (see repository `findValidToken`). */
  async peekValid(rawToken: string, purpose: AuthTokenPurpose, userId: string): Promise<boolean> {
    const token = await this.tokens.findValidToken(hashRawToken(rawToken), purpose, userId)
    return token !== null
  }

  /** The user's active token row for a purpose, or null (K047). */
  async findActiveForUser(userId: string, purpose: AuthTokenPurpose): Promise<AuthToken | null> {
    return this.tokens.findActiveForUser(userId, purpose)
  }

  /**
   * Consumes by the stored hash (K047): the session-scoped download
   * resolves the active row server-side and burns it by hash — the
   * raw token never needs to round-trip through the client.
   */
  async consumeByHash(tokenHash: Buffer, purpose: AuthTokenPurpose): Promise<AuthToken> {
    const token = await this.tokens.consumeValidToken(tokenHash, purpose, DateTime.now())
    if (!token) {
      throw new InvalidAuthTokenException()
    }
    return token
  }

  async consume(
    rawToken: string,
    purpose: AuthTokenPurpose,
    trx?: TransactionClientContract
  ): Promise<AuthToken> {
    const token = await this.tokens.consumeValidToken(
      hashRawToken(rawToken),
      purpose,
      DateTime.now(),
      trx
    )
    if (!token) {
      throw new InvalidAuthTokenException()
    }
    return token
  }
}
