import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Notification from '#models/notification'

export interface NewNotificationRecord {
  userId: string
  kind: string
  payload: Record<string, unknown>
  urgent: boolean
  groupKey: string | null
  deliverAfter: DateTime
}

/**
 * Background-task notifications (K053, database.md §7): Postgres is
 * the source of truth for delivery (BG-03 quiet hours ride
 * `deliver_after`); the delivery sweep claims due rows with a
 * conditional update so a row can never be sent twice.
 */
export default class NotificationRepository {
  create(record: NewNotificationRecord, trx?: TransactionClientContract): Promise<Notification> {
    return Notification.create(
      {
        userId: record.userId,
        kind: record.kind,
        payload: record.payload,
        urgent: record.urgent,
        groupKey: record.groupKey,
        deliverAfter: record.deliverAfter,
        deliveredAt: null,
      },
      { client: trx }
    )
  }

  /** Due, undelivered rows oldest first (the BG-03 delivery sweep). */
  findDue(now: DateTime, limit = 50, trx?: TransactionClientContract): Promise<Notification[]> {
    return Notification.query({ client: trx })
      .whereNull('deliveredAt')
      .where('deliverAfter', '<=', now.toJSDate())
      .orderBy('deliverAfter', 'asc')
      .limit(limit)
  }

  /** Conditional claim: stamps `deliveredAt` only while still undelivered. */
  async claimDelivery(
    notificationId: string,
    at: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Notification.query({ client: trx })
      .where('id', notificationId)
      .whereNull('deliveredAt')
      .update({ deliveredAt: at.toJSDate() })
    return updated > 0
  }

  /** A recent row with this dedupe key (pause-resume spam guard). */
  async findRecentByGroupKey(
    userId: string,
    groupKey: string,
    since: DateTime,
    trx?: TransactionClientContract
  ): Promise<Notification | null> {
    return (
      (await Notification.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('groupKey', groupKey)
        .where('createdAt', '>=', since.toJSDate())
        .orderBy('createdAt', 'desc')
        .first()) ?? null
    )
  }

  /** Every notification of the owner (K053 tests/dashboard reads). */
  findForUser(userId: string, trx?: TransactionClientContract): Promise<Notification[]> {
    return Notification.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
  }

  /** Owner-scoped wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await Notification.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
