import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import NotificationRepository from '#repositories/tasks/notification_repository'
import ThemeService from '#services/appearance/theme_service'
import UserRecipientService from '#services/account/user_recipient_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import OutboxService from '#services/queue/outbox_service'

/** Notification delivery job name (definition in `app/jobs/tasks/`). */
export const TASK_NOTIFICATION_JOB_NAME = 'task.notification.deliver'

/** BG-03 product default window when the user never picked one. */
export const DEFAULT_QUIET_START = '23:00'
export const DEFAULT_QUIET_END = '07:00'

// Accepts HH:MM and the HH:MM:SS shape Postgres `time` columns return.
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

function minutesOfDay(value: string): number {
  const [h, m] = value.split(':').map(Number)
  return h * 60 + m
}

function atMinutes(local: DateTime, minutes: number): DateTime {
  return local.startOf('day').plus({ hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

/**
 * The moment a notification created at `now` may deliver (BG-03):
 * urgent rows and rows outside quiet hours deliver immediately;
 * non-urgent rows inside the window wait until the window ends, in
 * the user's timezone. Overnight windows (start > end) wrap past
 * midnight. Exported pure for the K053 AC tests.
 */
export function quietDeliverAfter(
  now: DateTime,
  timezone: string,
  quietStart: string | null,
  quietEnd: string | null,
  urgent: boolean
): DateTime {
  if (urgent) {
    return now
  }
  const start = quietStart && HH_MM.test(quietStart) ? quietStart : DEFAULT_QUIET_START
  const end = quietEnd && HH_MM.test(quietEnd) ? quietEnd : DEFAULT_QUIET_END
  const zone = timezone && timezone.trim() ? timezone.trim() : 'UTC'
  const local = now.setZone(zone)
  if (!local.isValid) {
    return now
  }
  const startMin = minutesOfDay(start)
  const endMin = minutesOfDay(end)
  const nowMin = local.hour * 60 + local.minute
  if (startMin === endMin) {
    return now
  }
  if (startMin < endMin) {
    // Same-day window.
    return nowMin >= startMin && nowMin < endMin ? atMinutes(local, endMin) : now
  }
  // Overnight window wrapping midnight.
  if (nowMin >= startMin) {
    return atMinutes(local, endMin).plus({ days: 1 })
  }
  if (nowMin < endMin) {
    return atMinutes(local, endMin)
  }
  return now
}

/** Alert lines kept verbatim in one grouped row before a `+N more` trailer (K057-R1). */
export const GROUPED_ALERT_MAX_LINES = 10

export interface CreateGroupedNotificationInput {
  userId: string
  kind: string
  text: string
  groupKey: string
  /** Bucket-close instant: the row delivers no earlier (K057-R1). */
  deliverAfter: DateTime
}

export interface CreateTaskNotificationInput {
  userId: string
  kind: string
  taskId: string | null
  /** Short user-facing text persisted in the payload (ids + text only). */
  text: string
  urgent: boolean
  /** Dedupe key; recent duplicates inside the window are skipped. */
  groupKey?: string | null
}

/**
 * Task notification rows + channel delivery (K053, BG-02/03):
 * creates the `notifications` row (quiet-hours aware `deliver_after`)
 * and wakes the delivery job; the job claims due rows conditionally
 * and sends through `OutboundDeliveryService` to the user's
 * notification-enabled channels. Postgres stays the source of truth
 * — a Redis wipe loses only the wake-up, the per-minute sweep
 * re-derives due work from the rows.
 */
@inject()
export default class NotificationService {
  /** Tx-joining wipe of every notification of the owner (K046 everything erasure). */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.notifications.deleteAllForUser(userId, trx)
  }
  private nowFn: () => number = () => Date.now()

  constructor(
    private notifications: NotificationRepository,
    private theme: ThemeService,
    private recipients: UserRecipientService,
    private outbound: OutboundDeliveryService,
    private outbox: OutboxService
  ) {}

  /** Test seam (precedent): fake wall clock, returns a restore fn. */
  setClockForTesting(nowFn: () => number): () => void {
    const previous = this.nowFn
    this.nowFn = nowFn
    return () => {
      this.nowFn = previous
    }
  }

  private now(): DateTime {
    return DateTime.fromJSDate(new Date(this.nowFn()))
  }

  /**
   * Creates the notification row inside the caller's transition
   * transaction and enqueues the delivery wake-up. Returns the row
   * id, or null when a recent duplicate (same group key) was skipped.
   */
  async createTaskNotification(
    input: CreateTaskNotificationInput,
    trx: TransactionClientContract
  ): Promise<string | null> {
    const now = this.now()
    const groupKey = input.groupKey ?? null
    if (groupKey) {
      const recent = await this.notifications.findRecentByGroupKey(
        input.userId,
        groupKey,
        now.minus({ minutes: 10 }),
        trx
      )
      if (recent) {
        return null
      }
    }
    const recipient = await this.recipients.findRecipientById(input.userId)
    const quiet = await this.theme.getQuietHours(input.userId)
    const deliverAfter = quietDeliverAfter(
      now,
      recipient?.timezone ?? 'UTC',
      quiet.quietStart,
      quiet.quietEnd,
      input.urgent
    )
    const row = await this.notifications.create(
      {
        userId: input.userId,
        kind: input.kind,
        payload: {
          taskId: input.taskId,
          text: input.text,
        },
        urgent: input.urgent,
        groupKey,
        deliverAfter,
      },
      trx
    )
    await this.outbox.add(input.userId, TASK_NOTIFICATION_JOB_NAME, {}, trx, {
      delay: Math.max(0, deliverAfter.toMillis() - now.toMillis()),
    })
    return row.id
  }

  /**
   * Creates the first row of a grouped alert bucket (K057-R1,
   * MON-06): no dedupe suppression — later alerts in the bucket
   * append into this row via {@link appendToGroupedNotification}
   * — and `deliver_after` is the bucket close, so appends land
   * before the delivery sweep can claim the row. The wake-up job
   * carries the same delay; the per-minute sweep is the safety net.
   */
  async createGroupedNotification(
    input: CreateGroupedNotificationInput,
    trx: TransactionClientContract
  ): Promise<string> {
    const now = this.now()
    const row = await this.notifications.create(
      {
        userId: input.userId,
        kind: input.kind,
        payload: { taskId: null, text: input.text },
        urgent: false,
        groupKey: input.groupKey,
        deliverAfter: input.deliverAfter,
      },
      trx
    )
    await this.outbox.add(input.userId, TASK_NOTIFICATION_JOB_NAME, {}, trx, {
      delay: Math.max(0, input.deliverAfter.toMillis() - now.toMillis()),
    })
    return row.id
  }

  /**
   * Appends one alert line into the bucket's pending row
   * (K057-R1): true when the line landed (cap/trailer handled in
   * the repository), false when no undelivered bucket row exists
   * and the caller must create one.
   */
  async appendToGroupedNotification(
    userId: string,
    groupKey: string,
    line: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const row = await this.notifications.findUndeliveredByGroupKey(userId, groupKey, trx)
    if (!row) {
      return false
    }
    return this.notifications.appendToGroupText(row.id, line, GROUPED_ALERT_MAX_LINES, trx)
  }

  /**
   * K053-R4: a recent row with this dedupe key (same 10-minute
   * window `createTaskNotification` uses), checked by the runner
   * BEFORE it writes the conversation notice so a pause/resume
   * cycle cannot duplicate the system message either.
   */
  async hasRecentNotification(
    userId: string,
    groupKey: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const recent = await this.notifications.findRecentByGroupKey(
      userId,
      groupKey,
      this.now().minus({ minutes: 10 }),
      trx
    )
    return recent !== null
  }

  /**
   * Sends every due notification (K053-R3/R8): rows are claimed
   * with a conditional `delivered_at` stamp only AFTER every
   * channel send was enqueued successfully — a send failure leaves
   * the row undelivered for the next sweep, and the deterministic
   * `deliveryKey` guards replay of the successful sends.
   */
  async deliverDue(): Promise<number> {
    const now = this.now()
    const due = await this.notifications.findDue(now, 50)
    let delivered = 0
    for (const row of due) {
      const payload = row.payload as { taskId?: string | null; text?: string } | null
      const text = typeof payload?.text === 'string' ? payload.text : ''
      if (!text) {
        if (await this.notifications.claimDelivery(row.id, now)) {
          delivered++
        }
        continue
      }
      const identities = await this.outbound.listOutboundIdentitiesForUser(row.userId)
      let failed = false
      for (const identity of identities.filter((item) => item.notificationsEnabled)) {
        try {
          await this.outbound.send(identity, text, {
            kind: 'notification',
            deliveryKey: `notification:${row.id}:${identity.id}`,
          })
        } catch (error) {
          failed = true
          logger.use('app').warn(
            {
              notificationId: row.id,
              identityId: identity.id,
              errName: error instanceof Error ? error.name : 'UnknownError',
            },
            'Task notification channel delivery failed; row stays undelivered for the next sweep'
          )
        }
      }
      if (failed) {
        continue
      }
      if (await this.notifications.claimDelivery(row.id, now)) {
        delivered++
      }
    }
    return delivered
  }
}
