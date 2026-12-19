import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ChannelLinkCode from '#models/channel_link_code'

export interface CreateChannelLinkCodeData {
  userId: string
  channel: string
  codeHash: Buffer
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

/**
 * `channel_link_codes` rows (IAM-06): hash-only single-use codes. Mirrors
 * the `auth_tokens` repository (K018): invalidation stamps `used_at` and
 * consumption is one conditional UPDATE evaluated against the database
 * clock (DAC-33), never a read-then-write.
 */
export default class ChannelLinkCodeRepository {
  /**
   * Serializes code creation per user+channel (K035-R1): the transaction
   * advisory lock keyed on `hashtext(user_id || channel)` is held until
   * commit, so concurrent creates cannot both pass the single-active
   * invalidation and leave two live codes. Same mechanism as
   * `UserRepository.acquireFirstUserLock`.
   */
  async acquireUserChannelCreateLock(
    userId: string,
    channel: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(? || ?))', [userId, channel])
  }

  async createCode(
    data: CreateChannelLinkCodeData,
    trx?: TransactionClientContract
  ): Promise<ChannelLinkCode> {
    return ChannelLinkCode.create(
      {
        userId: data.userId,
        channel: data.channel,
        codeHash: data.codeHash,
        expiresAt: data.expiresAt,
        usedAt: null,
      },
      { client: trx }
    )
  }

  findByHash(codeHash: Buffer, trx?: TransactionClientContract): Promise<ChannelLinkCode | null> {
    return ChannelLinkCode.query(trx ? { client: trx } : undefined)
      .where('codeHash', codeHash)
      .first()
  }

  /**
   * Atomically claims a code (DAC-33): the single conditional UPDATE only
   * matches a code that is unused and unexpired at the database clock, so
   * concurrent redeems cannot consume the same code twice. Returns the
   * claimed row, or null when the code is unknown, used, or expired.
   */
  async claimByHash(
    codeHash: Buffer,
    channel: string,
    trx: TransactionClientContract
  ): Promise<ChannelLinkCode | null> {
    const result = await trx.rawQuery(
      `UPDATE channel_link_codes
       SET used_at = NOW()
       WHERE code_hash = ? AND channel = ? AND used_at IS NULL AND expires_at > NOW()
       RETURNING *`,
      [codeHash, channel]
    )
    const resultRows: Array<Record<string, unknown>> = []
    if (Array.isArray(result)) {
      for (const entry of result) {
        if (entry !== null && typeof entry === 'object') {
          resultRows.push(entry as Record<string, unknown>)
        }
      }
    } else if (
      result !== null &&
      typeof result === 'object' &&
      'rows' in result &&
      Array.isArray(result.rows)
    ) {
      for (const entry of result.rows) {
        if (entry !== null && typeof entry === 'object') {
          resultRows.push(entry as Record<string, unknown>)
        }
      }
    }
    const row = resultRows[0]
    if (!row) {
      return null
    }

    const rawHash = row.code_hash
    const code = new ChannelLinkCode()
    code.merge({
      id: row.id as string,
      userId: row.user_id as string,
      channel: row.channel as string,
      codeHash:
        rawHash instanceof Buffer
          ? rawHash
          : rawHash instanceof Uint8Array
            ? Buffer.from(rawHash)
            : Buffer.from(String(rawHash ?? '')),
      expiresAt: toDateTime(row.expires_at),
      usedAt: row.used_at ? toDateTime(row.used_at) : DateTime.now(),
    })
    return code
  }

  /**
   * Single-active-code invariant (K018 precedent): every still-unused code
   * for this user+channel is stamped used, so only the newest code can be
   * redeemed.
   */
  async invalidateActiveForUserChannel(
    userId: string,
    channel: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<void> {
    await ChannelLinkCode.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .where('channel', channel)
      .whereNull('used_at')
      .update({ usedAt: now.toJSDate() })
  }
}
