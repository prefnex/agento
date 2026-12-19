import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Reminder from '#models/reminder'

export interface NewReminderRecord {
  userId: string
  conversationId: string | null
  kind: string
  body: string
  recurrence: string | null
  timezone: string
  nextFireAt: DateTime
  snoozedUntil: DateTime | null
  approvalId: string | null
  status: string
}

export interface ReminderPatch {
  body?: string
  recurrence?: string | null
  nextFireAt?: DateTime | null
  snoozedUntil?: DateTime | null
  status?: string
  approvalId?: string | null
}

/**
 * Reminders (K055, database.md §7): Postgres is the source of
 * truth for schedules; BullMQ delayed jobs are a derived wake-up
 * rebuilt from `next_fire_at` by the reconciler after any Redis
 * loss (Q-06). Occurrence advance is a conditional update keyed
 * on the expected fire instant, so a replayed fire job can never
 * deliver the same occurrence twice (Q-03).
 */
export default class ReminderRepository {
  create(record: NewReminderRecord, trx?: TransactionClientContract): Promise<Reminder> {
    return Reminder.create(
      {
        userId: record.userId,
        conversationId: record.conversationId,
        kind: record.kind,
        body: record.body,
        recurrence: record.recurrence,
        timezone: record.timezone,
        nextFireAt: record.nextFireAt,
        snoozedUntil: record.snoozedUntil,
        approvalId: record.approvalId,
        status: record.status,
      },
      { client: trx }
    )
  }

  /**
   * Owner-scoped read locking the row `FOR UPDATE` (K056-R5): the
   * third-party edit swap holds it while withdrawing the old
   * approval and replacing snapshot + approval id atomically, so
   * the fire job and the refusal sweep can never observe a
   * half-swapped row.
   */
  findByIdForUserLocked(
    userId: string,
    reminderId: string,
    trx: TransactionClientContract
  ): Promise<Reminder | null> {
    return Reminder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', reminderId)
      .forUpdate()
      .first()
      .then((row) => row ?? null)
  }

  async findByIdForUser(
    userId: string,
    reminderId: string,
    trx?: TransactionClientContract
  ): Promise<Reminder | null> {
    return (
      (await Reminder.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('id', reminderId)
        .first()) ?? null
    )
  }

  /** Any owner's row by id (the fire job + reconciler read side). */
  async findById(reminderId: string, trx?: TransactionClientContract): Promise<Reminder | null> {
    return (await Reminder.query({ client: trx }).where('id', reminderId).first()) ?? null
  }

  /** Active reminders first by next fire, then finished newest first. */
  findForUser(userId: string, trx?: TransactionClientContract): Promise<Reminder[]> {
    return Reminder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderByRaw(
        `CASE WHEN status = 'active' THEN 0 ELSE 1 END,
         next_fire_at ASC NULLS LAST,
         created_at DESC`
      )
  }

  countActiveForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    return Reminder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('status', 'active')
      .count('* as total')
      .then((rows) => Number(rows[0].$extras.total))
  }

  /** Every active reminder with a scheduled fire (the Q-06 reconciler). */
  findActiveScheduled(limit = 500, trx?: TransactionClientContract): Promise<Reminder[]> {
    return Reminder.query({ client: trx })
      .where('status', 'active')
      .whereNotNull('next_fire_at')
      .orderBy('next_fire_at', 'asc')
      .limit(limit)
  }

  /**
   * Every active third-party reminder (K056): the approval-state
   * sweep cancels rows whose `scheduled_message` approval was
   * rejected/expired/withdrawn before their fire job runs. Paused
   * rows (`next_fire_at` null after a failed fire) are included —
   * their approval state is re-checked here too.
   */
  findActiveThirdParty(limit = 500, trx?: TransactionClientContract): Promise<Reminder[]> {
    return Reminder.query({ client: trx })
      .where('status', 'active')
      .where('kind', 'third_party')
      .orderBy('created_at', 'asc')
      .limit(limit)
  }

  async update(
    reminderId: string,
    patch: ReminderPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const data: Record<string, unknown> = {}
    if (patch.body !== undefined) data.body = patch.body
    if (patch.recurrence !== undefined) data.recurrence = patch.recurrence
    if (patch.nextFireAt !== undefined) data.nextFireAt = patch.nextFireAt?.toJSDate() ?? null
    if (patch.snoozedUntil !== undefined) data.snoozedUntil = patch.snoozedUntil?.toJSDate() ?? null
    if (patch.status !== undefined) data.status = patch.status
    if (patch.approvalId !== undefined) data.approvalId = patch.approvalId
    const [updated] = await Reminder.query({ client: trx }).where('id', reminderId).update(data)
    return updated > 0
  }

  /**
   * Conditional occurrence advance (Q-03): the patch lands only
   * while the row still sits on the expected occurrence — a
   * replayed or superseded fire job matches nothing and the
   * caller delivers nothing.
   */
  async advanceOccurrence(
    reminderId: string,
    expectedNextFireAt: DateTime | null,
    expectedSnoozedUntil: DateTime | null,
    patch: ReminderPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const data: Record<string, unknown> = {}
    if (patch.body !== undefined) data.body = patch.body
    if (patch.recurrence !== undefined) data.recurrence = patch.recurrence
    if (patch.nextFireAt !== undefined) data.nextFireAt = patch.nextFireAt?.toJSDate() ?? null
    if (patch.snoozedUntil !== undefined) data.snoozedUntil = patch.snoozedUntil?.toJSDate() ?? null
    if (patch.status !== undefined) data.status = patch.status
    if (patch.approvalId !== undefined) data.approvalId = patch.approvalId
    const query = Reminder.query({ client: trx }).where('id', reminderId).where('status', 'active')
    if (expectedNextFireAt) {
      query.where('next_fire_at', expectedNextFireAt.toJSDate())
    } else {
      query.whereNull('next_fire_at')
    }
    if (expectedSnoozedUntil) {
      query.where('snoozed_until', expectedSnoozedUntil.toJSDate())
    } else {
      query.whereNull('snoozed_until')
    }
    const [updated] = await query.update(data)
    return updated > 0
  }

  /** Owner-scoped wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await Reminder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
