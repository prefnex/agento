import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ChannelIdentity from '#models/channel_identity'

export interface CreateChannelIdentityData {
  userId: string
  channel: string
  externalId: string
  displayName: string | null
  notificationsEnabled: boolean
  approvalsEnabled: boolean
  linkedAt: DateTime
}

/**
 * Instance-level identity lookups (CH-05): ingest resolves a sender by
 * `(channel, external_id)` before knowing which user, if any, it belongs
 * to, so these methods deliberately do not take a `userId`.
 */
export default class ChannelIdentityRepository {
  findByChannelAndExternalId(
    channel: string,
    externalId: string,
    trx?: TransactionClientContract
  ): Promise<ChannelIdentity | null> {
    return ChannelIdentity.query(trx ? { client: trx } : undefined)
      .where('channel', channel)
      .where('externalId', externalId)
      .first()
  }

  createIdentity(
    data: CreateChannelIdentityData,
    trx: TransactionClientContract
  ): Promise<ChannelIdentity> {
    return ChannelIdentity.create(data, { client: trx })
  }

  findByIdForUser(
    id: string,
    userId: string,
    trx?: TransactionClientContract
  ): Promise<ChannelIdentity | null> {
    return ChannelIdentity.query(trx ? { client: trx } : undefined)
      .withScopes((scopes) => scopes.forUser(userId))
      .where('id', id)
      .first()
  }

  findForUserChannel(
    userId: string,
    channel: string,
    trx?: TransactionClientContract
  ): Promise<ChannelIdentity | null> {
    return ChannelIdentity.query(trx ? { client: trx } : undefined)
      .withScopes((scopes) => scopes.forUser(userId))
      .where('channel', channel)
      .first()
  }

  /** All of the owner's linked identities (approval routing, OVR-14). */
  findAllForUser(userId: string, trx?: TransactionClientContract): Promise<ChannelIdentity[]> {
    return ChannelIdentity.query(trx ? { client: trx } : undefined)
      .withScopes((scopes) => scopes.forUser(userId))
      .orderBy('linkedAt', 'asc')
  }

  /** Every linked identity of the owner (K046 everything scope). */
  async countForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await ChannelIdentity.query(trx ? { client: trx } : undefined)
      .withScopes((scopes) => scopes.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Bulk-delete every identity of the owner (K046 everything scope). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await ChannelIdentity.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .delete()
    return deleted
  }

  async deleteById(id: string, trx: TransactionClientContract): Promise<void> {
    await ChannelIdentity.query({ client: trx }).where('id', id).delete()
  }
}
