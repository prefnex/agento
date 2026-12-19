import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import rruleModule from 'rrule'
import type Reminder from '#models/reminder'
import ReminderRepository from '#repositories/schedule/reminder_repository'
import ActivityService from '#services/activity/activity_service'
import OutboxService from '#services/queue/outbox_service'
import UserRecipientService from '#services/account/user_recipient_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import ConversationService from '#services/conversations/conversation_service'
import type { Actor } from '#services/actor'
import ReminderNotFoundException from '#exceptions/schedule/reminder_not_found_exception'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'

// rrule ships CJS (`main`) without an `exports` map, so Node's ESM
// loader cannot see its named exports — take the default (the
// whole CJS surface) and destructure the one function we use.
const { rrulestr } = rruleModule

/** Fire job name (definition in `app/jobs/schedule/`). */
export const REMINDER_FIRE_JOB_NAME = 'schedule.reminder.fire'
/** Reconciler job name: re-enqueues active reminders whose jobs vanished (Q-06). */
export const REMINDER_RECONCILE_JOB_NAME = 'schedule.reminder.reconcile'

/**
 * Instance seam for R44 plan limits (K055): `reminders_max_active`
 * holds `{ maxActive: number | null }`; absent or null = unlimited.
 */
export const REMINDERS_MAX_ACTIVE_SETTING_KEY = 'reminders_max_active'

const BODY_MAX_LENGTH = 1000
const RECURRENCE_MAX_LENGTH = 500
/** A sane next fire must land within this window of the anchor. */
const NEXT_FIRE_WINDOW_YEARS = 10
const SNOOZE_MAX_MINUTES = 7 * 24 * 60
const OFFSET_SUFFIX = /([+-]\d{2}:?\d{2}|Z)$/i

/** The instant an active reminder next fires (snooze wins over schedule). */
export function effectiveFireAt(reminder: {
  nextFireAt: DateTime | null
  snoozedUntil: DateTime | null
}): DateTime | null {
  return reminder.snoozedUntil ?? reminder.nextFireAt
}

/** Deterministic BullMQ job id per occurrence (Q-03 idempotency). */
export function reminderOccurrenceJobId(reminderId: string, occurrence: DateTime): string {
  return `reminder:${reminderId}:${occurrence.toMillis()}`
}

function isValidTimezone(timezone: string): boolean {
  return DateTime.now().setZone(timezone).isValid
}

/** Wall-clock components of `instant` in `timezone`, faked as a UTC Date for rrule. */
function wallAsUtc(instant: DateTime, timezone: string): Date {
  const local = instant.setZone(timezone)
  return new Date(
    Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second)
  )
}

/** Inverse of `wallAsUtc`: a Date whose UTC fields are wall time in `timezone`. */
function utcWallInZone(date: Date, timezone: string): DateTime {
  return DateTime.fromObject(
    {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
    },
    { zone: timezone }
  )
}

/**
 * Split a proposed rule into its RRULE body. Bare `FREQ=...` text
 * and full `RRULE:FREQ=...` lines are both accepted; a `DTSTART`
 * line (without TZID semantics) only anchors the time-of-day for
 * rules without BYHOUR/BYMINUTE, because the service always
 * supplies the anchor instant itself (the user's zone is applied
 * by interpreting every occurrence as wall time, see below).
 */
function parseRuleParts(rule: string): { body: string; dtstartWall: Date | null } | null {
  const text = rule.trim()
  if (!text || text.length > RECURRENCE_MAX_LENGTH) {
    return null
  }
  let body = text
  let dtstartWall: Date | null = null
  if (text.includes('\n') || /BEGIN:|DTSTART/i.test(text)) {
    const lines = text.split(/\r?\n/)
    let rruleBody: string | null = null
    for (const rawLine of lines) {
      const line = rawLine.trim()
      const upper = line.toUpperCase()
      if (upper.startsWith('RRULE:')) {
        rruleBody = line.slice('RRULE:'.length)
      } else if (upper.startsWith('DTSTART')) {
        const match = line.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/)
        if (match) {
          dtstartWall = new Date(
            Date.UTC(
              Number(match[1]),
              Number(match[2]) - 1,
              Number(match[3]),
              Number(match[4]),
              Number(match[5]),
              Number(match[6])
            )
          )
        }
      }
    }
    if (!rruleBody) {
      return null
    }
    body = rruleBody
  } else if (/^RRULE:/i.test(text)) {
    body = text.slice('RRULE:'.length)
  }
  if (!/FREQ=/i.test(body)) {
    return null
  }
  // Sub-minute cadences would storm the worker; the product
  // cadences are hourly and slower (SCH-02).
  if (/FREQ=(SECONDLY|MINUTELY)/i.test(body)) {
    return null
  }
  return { body: body.trim(), dtstartWall }
}

/**
 * The next occurrence of `rule` strictly after `from`, computed in
 * the user's timezone (K055/SCH-02): rrule expands the rule over
 * wall-clock fields faked as UTC, then each occurrence's fields
 * are read back as wall time in `timezone` — so "every first
 * Thursday at 17:00" fires at 17:00 local across DST changes.
 * Returns null when the rule does not parse or no sane next fire
 * exists within ten years of the anchor.
 */
export function nextFireAfter(rule: string, from: DateTime, timezone: string): DateTime | null {
  const zone = isValidTimezone(timezone) ? timezone : 'UTC'
  const parts = parseRuleParts(rule)
  if (!parts) {
    return null
  }
  const fromWall = wallAsUtc(from, zone)
  let occurrence: Date | null
  try {
    const parsed = rrulestr(`RRULE:${parts.body}`, {
      dtstart: parts.dtstartWall ?? fromWall,
    })
    occurrence = parsed.after(fromWall, false)
  } catch {
    return null
  }
  if (!occurrence) {
    return null
  }
  const next = utcWallInZone(occurrence, zone)
  if (!next.isValid || next.toMillis() <= from.toMillis()) {
    return null
  }
  if (next.toMillis() > from.plus({ years: NEXT_FIRE_WINDOW_YEARS }).toMillis()) {
    return null
  }
  return next
}

/**
 * Parses a user/model supplied fire time. ISO values carrying an
 * offset keep their instant; offset-less values (the dashboard
 * `datetime-local` shape) are wall time in the user's timezone.
 */
export function parseFireAt(value: string, timezone: string): DateTime | null {
  const text = value.trim()
  if (!text) {
    return null
  }
  const zone = isValidTimezone(timezone) ? timezone : 'UTC'
  const parsed = OFFSET_SUFFIX.test(text)
    ? DateTime.fromISO(text)
    : DateTime.fromISO(text, { zone })
  return parsed.isValid ? parsed : null
}

/**
 * Localized human label for a stored RRULE (or one-shot), shown on
 * the dashboard row and the chat card (SCH-03/07, T103): the
 * monthly-ordinal-weekday pattern ("every first Thursday") gets
 * its own phrasing; anything unrecognized falls back to a custom
 * label — the raw rule stays available in the edit dialog.
 */
export function recurrenceLabel(locale: string, recurrence: string | null): string {
  const messages = i18nManager.locale(locale)
  if (!recurrence) {
    return messages.t('schedule.recurrence.oneShot')
  }
  const body = recurrence.replace(/^RRULE:/i, '')
  const freq = body.match(/FREQ=([A-Z]+)/i)?.[1]?.toUpperCase()
  const byday = body.match(/BYDAY=([+-]?\d*)(MO|TU|WE|TH|FR|SA|SU)/i)
  if (freq === 'MONTHLY' && byday && byday[1]) {
    const weekday = messages.t(`schedule.weekday.${byday[2].toLowerCase()}`)
    const ordinalKey = `schedule.ordinal.${byday[1]}`
    const translatedOrdinal = messages.t(ordinalKey)
    const ordinal = translatedOrdinal === ordinalKey ? byday[1] : translatedOrdinal
    return messages.t('schedule.recurrence.monthlyOrdinal', { ordinal, weekday })
  }
  switch (freq) {
    case 'DAILY':
      return messages.t('schedule.recurrence.daily')
    case 'WEEKLY': {
      const bydayList = body.match(/BYDAY=([^;]+)/i)?.[1] ?? ''
      const dayNames = bydayList
        .split(',')
        .map((day) => day.trim().slice(-2).toLowerCase())
        .filter((day) => ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'].includes(day))
        .map((day) => messages.t(`schedule.weekday.${day}`))
      return dayNames.length > 0
        ? messages.t('schedule.recurrence.weeklyOn', { days: dayNames.join('، ') })
        : messages.t('schedule.recurrence.weekly')
    }
    case 'MONTHLY':
      return messages.t('schedule.recurrence.monthly')
    case 'YEARLY':
      return messages.t('schedule.recurrence.yearly')
    case 'HOURLY':
      return messages.t('schedule.recurrence.hourly')
    default:
      return messages.t('schedule.recurrence.custom')
  }
}

export interface CreateReminderInput {
  body: string
  /** One-shot fire time (ISO string or DateTime); mutually exclusive with `recurrence`. */
  fireAt?: string | DateTime
  /** RRULE text proposed by the model/dashboard; mutually exclusive with `fireAt`. */
  recurrence?: string
  /** Origin conversation for the chat card + fire message; null from the dashboard. */
  conversationId?: string | null
  /** Explicit zone override; defaults to the owner's `users.timezone`. */
  timezone?: string
}

export interface UpdateReminderInput {
  body?: string
  fireAt?: string | DateTime
  recurrence?: string
}

export type FireOutcome = 'fired' | 'skipped'

/**
 * Reminders engine (K055, P014 SCH-01..03/07, T400 Q-01/Q-04/Q-06):
 * Postgres rows are the source of truth; each next occurrence is
 * enqueued as a delayed BullMQ job through the outbox (durable,
 * idempotent by occurrence job id), and the reconciler rebuilds
 * missing jobs from `next_fire_at` after any Redis loss. The
 * model proposes RRULE text in the chat tool; this service is
 * the validator — an unparseable rule or a past time is refused
 * with a clarification reason and nothing is persisted. User-set
 * times fire at their time even inside quiet hours: the time is
 * the user's explicit instruction (K053 defers only
 * assistant-initiated notifications).
 */
@inject()
export default class ReminderService {
  private nowFn: () => number = () => Date.now()

  constructor(
    private reminders: ReminderRepository,
    private activity: ActivityService,
    private outbox: OutboxService,
    private recipients: UserRecipientService,
    private instanceSettings: InstanceSettingStoreService,
    private outbound: OutboundDeliveryService,
    private conversations: ConversationService
  ) {}

  /** Test seam (precedent: NotificationService): fake wall clock, returns a restore fn. */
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

  private async timezoneFor(userId: string, override?: string): Promise<string> {
    if (override && isValidTimezone(override)) {
      return override
    }
    const recipient = await this.recipients.findRecipientById(userId)
    const timezone = recipient?.timezone ?? 'UTC'
    return isValidTimezone(timezone) ? timezone : 'UTC'
  }

  private async localeText(userId: string, key: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? i18nManager.defaultLocale
    return i18nManager.locale(locale).t(key)
  }

  /** The instance active-reminder cap (null = unlimited), read at create time. */
  async maxActiveReminders(): Promise<number | null> {
    const row = await this.instanceSettings.read(REMINDERS_MAX_ACTIVE_SETTING_KEY)
    const value = row?.value.maxActive
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
  }

  /**
   * Validates a proposed RRULE and computes its next fire after
   * `from`; throws `invalid_recurrence` (nothing persisted) when
   * the rule does not parse or has no sane next occurrence.
   */
  validateRecurrence(
    rule: string,
    from: DateTime,
    timezone: string
  ): { recurrence: string; nextFireAt: DateTime } {
    const next = nextFireAfter(rule, from, timezone)
    if (!next) {
      throw new InvalidReminderRequestException('invalid_recurrence')
    }
    const parts = parseRuleParts(rule)
    return { recurrence: `RRULE:${parts?.body ?? rule.trim()}`, nextFireAt: next }
  }

  private resolveSchedule(
    input: { fireAt?: string | DateTime; recurrence?: string },
    timezone: string,
    from: DateTime
  ): { recurrence: string | null; nextFireAt: DateTime } {
    const hasFireAt = input.fireAt !== undefined && input.fireAt !== null && input.fireAt !== ''
    const hasRecurrence =
      input.recurrence !== undefined && input.recurrence !== null && input.recurrence.trim() !== ''
    if (hasFireAt === hasRecurrence) {
      throw new InvalidReminderRequestException('schedule_required')
    }
    if (hasRecurrence) {
      const validated = this.validateRecurrence(input.recurrence as string, from, timezone)
      return { recurrence: validated.recurrence, nextFireAt: validated.nextFireAt }
    }
    const fireAt =
      input.fireAt instanceof DateTime
        ? input.fireAt
        : parseFireAt(input.fireAt as string, timezone)
    if (!fireAt || !fireAt.isValid) {
      throw new InvalidReminderRequestException('invalid_fire_at')
    }
    if (fireAt.toMillis() <= from.toMillis()) {
      throw new InvalidReminderRequestException('fire_at_in_past')
    }
    return { recurrence: null, nextFireAt: fireAt }
  }

  private async enqueueFire(
    userId: string,
    reminder: Reminder,
    occurrence: DateTime,
    trx: TransactionClientContract
  ): Promise<void> {
    const delay = Math.max(0, occurrence.toMillis() - this.now().toMillis())
    await this.outbox.add(
      userId,
      REMINDER_FIRE_JOB_NAME,
      { reminderId: reminder.id, occurrenceAt: occurrence.toISO() },
      trx,
      { delay, jobId: reminderOccurrenceJobId(reminder.id, occurrence) }
    )
  }

  async createReminder(actor: Actor, input: CreateReminderInput): Promise<Reminder> {
    const body = input.body?.trim()
    if (!body || body.length > BODY_MAX_LENGTH) {
      throw new InvalidReminderRequestException('body_required')
    }
    const now = this.now()
    const timezone = await this.timezoneFor(actor.userId, input.timezone)
    const schedule = this.resolveSchedule(input, timezone, now)
    const createdCardText = await this.localeText(actor.userId, 'schedule.card.createdMessage')
    return db.transaction(async (trx) => {
      const maxActive = await this.maxActiveReminders()
      if (maxActive !== null) {
        const active = await this.reminders.countActiveForUser(actor.userId, trx)
        if (active >= maxActive) {
          throw new InvalidReminderRequestException('over_limit')
        }
      }
      const reminder = await this.reminders.create(
        {
          userId: actor.userId,
          conversationId: input.conversationId ?? null,
          kind: 'self',
          body,
          recurrence: schedule.recurrence,
          timezone,
          nextFireAt: schedule.nextFireAt,
          snoozedUntil: null,
          approvalId: null,
          status: 'active',
        },
        trx
      )
      await this.enqueueFire(actor.userId, reminder, schedule.nextFireAt, trx)
      if (reminder.conversationId) {
        // SCH-07: the card lives on the create message in the
        // origin chat (time + recurrence + open/cancel actions,
        // resolved live at render time).
        await this.conversations.appendMessage(
          actor,
          {
            conversationId: reminder.conversationId,
            role: 'system',
            inputType: 'text',
            content: createdCardText,
            card: { type: 'reminder', id: reminder.id },
          },
          trx
        )
      }
      await this.activity.append(
        actor,
        {
          action: 'reminder.created',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          // Id + kind only (P018): the body never rides the log.
          params: { reminderId: reminder.id, kind: 'self' },
        },
        trx
      )
      return reminder
    })
  }

  /** The owner's reminders (dashboard tab + chat list tool). */
  async listRemindersForUser(userId: string): Promise<Reminder[]> {
    return this.reminders.findForUser(userId)
  }

  /** One owned reminder; foreign/unknown ids 404 (existence hiding). */
  async getForUser(userId: string, reminderId: string): Promise<Reminder> {
    const reminder = await this.reminders.findByIdForUser(userId, reminderId)
    if (!reminder) {
      throw new ReminderNotFoundException()
    }
    return reminder
  }

  async updateReminder(
    actor: Actor,
    reminderId: string,
    input: UpdateReminderInput
  ): Promise<Reminder> {
    const body = input.body?.trim()
    if (input.body !== undefined && (!body || body.length > BODY_MAX_LENGTH)) {
      throw new InvalidReminderRequestException('body_required')
    }
    const now = this.now()
    return db.transaction(async (trx) => {
      const reminder = await this.reminders.findByIdForUser(actor.userId, reminderId, trx)
      if (!reminder) {
        throw new ReminderNotFoundException()
      }
      if (reminder.status !== 'active') {
        throw new InvalidReminderRequestException('not_active')
      }
      const patch: Parameters<ReminderRepository['update']>[1] = {}
      if (body) {
        patch.body = body
      }
      let rescheduleTo: DateTime | null = null
      if (input.fireAt !== undefined || input.recurrence !== undefined) {
        const schedule = this.resolveSchedule(
          { fireAt: input.fireAt, recurrence: input.recurrence },
          reminder.timezone,
          now
        )
        patch.recurrence = schedule.recurrence
        patch.nextFireAt = schedule.nextFireAt
        patch.snoozedUntil = null
        rescheduleTo = schedule.nextFireAt
      }
      await this.reminders.update(reminder.id, patch, trx)
      const updated = (await this.reminders.findByIdForUser(actor.userId, reminderId, trx))!
      if (rescheduleTo) {
        await this.enqueueFire(actor.userId, updated, rescheduleTo, trx)
      }
      await this.activity.append(
        actor,
        {
          action: 'reminder.updated',
          decisionSource: 'user',
          result: 'success',
          params: { reminderId: reminder.id, kind: reminder.kind },
        },
        trx
      )
      return updated
    })
  }

  async cancelReminder(actor: Actor, reminderId: string): Promise<Reminder> {
    return db.transaction(async (trx) => {
      const reminder = await this.reminders.findByIdForUser(actor.userId, reminderId, trx)
      if (!reminder) {
        throw new ReminderNotFoundException()
      }
      if (reminder.status !== 'cancelled') {
        await this.reminders.update(reminder.id, { status: 'cancelled', snoozedUntil: null }, trx)
        await this.activity.append(
          actor,
          {
            action: 'reminder.cancelled',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'success',
            params: { reminderId: reminder.id, kind: reminder.kind },
          },
          trx
        )
      }
      return (await this.reminders.findByIdForUser(actor.userId, reminderId, trx))!
    })
  }

  /**
   * SCH-02 snooze: defers the current occurrence by `minutes`
   * exactly once — the deferred fire consumes the snooze and
   * recurring cadence resumes from the original schedule. On an
   * already-fired one-shot (`done`) the snooze re-arms it one
   * interval from now.
   *
   * R2 (P014 AC3, "from the message itself"): when the caller
   * names the occurrence it presses snooze on — a delivered fire
   * card carries its occurrence instant as a routing hint — and
   * that instant is already behind the row's `next_fire_at`, the
   * occurrence has been delivered, so the snooze re-fires
   * `minutes` from NOW without touching the cadence anchor
   * (`next_fire_at` unchanged; the re-fire consumes only
   * `snoozed_until`). The hint is never trusted: the guard is
   * re-derived from the row — a named instant strictly before
   * `next_fire_at` can only be an occurrence the row has already
   * advanced past (delivered), the cadence anchor being the
   * first not-yet-delivered occurrence. Any other named (or
   * absent) occurrence keeps the pending-defer semantics below.
   */
  async snoozeReminder(
    actor: Actor,
    reminderId: string,
    minutes = 60,
    occurrenceAt?: string | DateTime | null
  ): Promise<Reminder> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > SNOOZE_MAX_MINUTES) {
      throw new InvalidReminderRequestException('invalid_snooze')
    }
    const named =
      occurrenceAt === undefined || occurrenceAt === null
        ? null
        : occurrenceAt instanceof DateTime
          ? occurrenceAt
          : DateTime.fromISO(occurrenceAt)
    if (named && !named.isValid) {
      throw new InvalidReminderRequestException('invalid_snooze')
    }
    const now = this.now()
    return db.transaction(async (trx) => {
      const reminder = await this.reminders.findByIdForUser(actor.userId, reminderId, trx)
      if (!reminder) {
        throw new ReminderNotFoundException()
      }
      if (reminder.status === 'cancelled') {
        throw new InvalidReminderRequestException('cancelled')
      }
      const delivered =
        reminder.status === 'active' &&
        reminder.recurrence !== null &&
        named !== null &&
        reminder.nextFireAt !== null &&
        named.toMillis() < reminder.nextFireAt.toMillis()
      let occurrence: DateTime
      if (delivered) {
        occurrence = now.plus({ minutes })
        await this.reminders.update(reminder.id, { snoozedUntil: occurrence }, trx)
      } else if (reminder.status === 'done') {
        occurrence = now.plus({ minutes })
        await this.reminders.update(
          reminder.id,
          { status: 'active', nextFireAt: occurrence, snoozedUntil: null },
          trx
        )
      } else {
        const effective = effectiveFireAt(reminder) ?? now
        const base = effective.toMillis() > now.toMillis() ? effective : now
        occurrence = base.plus({ minutes })
        await this.reminders.update(reminder.id, { snoozedUntil: occurrence }, trx)
      }
      const updated = (await this.reminders.findByIdForUser(actor.userId, reminderId, trx))!
      await this.enqueueFire(actor.userId, updated, occurrence, trx)
      await this.activity.append(
        actor,
        {
          action: 'reminder.snoozed',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { reminderId: reminder.id, kind: reminder.kind },
        },
        trx
      )
      return updated
    })
  }

  /**
   * Fires one occurrence (the BullMQ job entry point): advances
   * the row conditionally on the expected occurrence (Q-03 — a
   * replay or a superseded job delivers nothing), writes the
   * delivery into the origin conversation with the reminder
   * card, enqueues the next occurrence for recurring rules, and
   * sends to the owner's notification channels with snooze /
   * cancel buttons where the channel supports them. Missed
   * occurrences (worker was down) fire once and skip straight
   * to the next future occurrence — no catch-up storm (Q-04).
   * User-set times fire even inside quiet hours (explicit
   * instruction) — no quiet-hours deferral here ever.
   */
  async fireReminder(reminderId: string, occurrenceAtIso: string): Promise<FireOutcome> {
    const now = this.now()
    const expected = DateTime.fromISO(occurrenceAtIso)
    if (!expected.isValid) {
      return 'skipped'
    }
    const existing = await this.reminders.findById(reminderId)
    const recipient = existing ? await this.recipients.findRecipientById(existing.userId) : null
    const locale = recipient?.locale ?? i18nManager.defaultLocale
    let snapshot: Reminder | null = null
    let missed = false
    const outcome = await db.transaction(async (trx): Promise<FireOutcome> => {
      const reminder = await this.reminders.findById(reminderId, trx)
      if (!reminder || reminder.status !== 'active') {
        return 'skipped'
      }
      const effective = effectiveFireAt(reminder)
      if (!effective || effective.toMillis() !== expected.toMillis()) {
        // Superseded (edited/snoozed) or already advanced: stale job.
        return 'skipped'
      }
      // R2 delivered-occurrence re-fire: a snooze taken on an
      // already-delivered occurrence parks `snoozed_until` BEFORE
      // the cadence anchor (`next_fire_at`). This job is that
      // re-fire — clear only the snooze and deliver; the anchor
      // and its already-queued job stay untouched. (A pending
      // defer parks `snoozed_until` AFTER the anchor and takes
      // the normal advance path below.) The conditional advance
      // keyed on both instants keeps replays idempotent: once
      // cleared, `effective` no longer matches this job.
      const isRefire =
        reminder.snoozedUntil !== null &&
        reminder.nextFireAt !== null &&
        reminder.snoozedUntil.toMillis() < reminder.nextFireAt.toMillis()
      if (isRefire) {
        const cleared = await this.reminders.advanceOccurrence(
          reminder.id,
          reminder.nextFireAt,
          reminder.snoozedUntil,
          { snoozedUntil: null },
          trx
        )
        if (!cleared) {
          return 'skipped'
        }
        snapshot = reminder
        const actor: Actor = { userId: reminder.userId, via: 'job' }
        const conversation = reminder.conversationId
          ? await this.conversations.getConversationForUser(
              reminder.userId,
              reminder.conversationId,
              trx
            )
          : await this.conversations.getOrProvisionMain(reminder.userId, trx)
        await this.conversations.appendMessage(
          actor,
          {
            conversationId: conversation.id,
            role: 'system',
            inputType: 'text',
            content: reminder.body,
            card: { type: 'reminder', id: reminder.id, occurrenceAt: expected.toISO() },
          },
          trx
        )
        await this.activity.append(
          actor,
          {
            action: 'reminder.fired',
            decisionSource: 'automatic',
            result: 'success',
            params: { reminderId: reminder.id, kind: reminder.kind, refire: true },
          },
          trx
        )
        return 'fired'
      }
      missed = effective.toMillis() < now.toMillis() - 60_000
      const actor: Actor = { userId: reminder.userId, via: 'job' }
      let nextFireAt: DateTime | null = reminder.nextFireAt
      let done = false
      if (!reminder.recurrence) {
        done = true
      } else {
        const anchor = reminder.nextFireAt ?? effective
        let next = nextFireAfter(reminder.recurrence, anchor, reminder.timezone)
        if (!next || next.toMillis() <= now.toMillis()) {
          // Occurrences missed while down are skipped, not replayed.
          next = nextFireAfter(reminder.recurrence, now, reminder.timezone)
        }
        if (!next) {
          done = true
        } else {
          nextFireAt = next
        }
      }
      const advanced = await this.reminders.advanceOccurrence(
        reminder.id,
        reminder.nextFireAt,
        reminder.snoozedUntil,
        {
          status: done ? 'done' : 'active',
          nextFireAt,
          snoozedUntil: null,
        },
        trx
      )
      if (!advanced) {
        return 'skipped'
      }
      snapshot = reminder
      const conversation = reminder.conversationId
        ? await this.conversations.getConversationForUser(
            reminder.userId,
            reminder.conversationId,
            trx
          )
        : await this.conversations.getOrProvisionMain(reminder.userId, trx)
      await this.conversations.appendMessage(
        actor,
        {
          conversationId: conversation.id,
          role: 'system',
          inputType: 'text',
          content: reminder.body,
          // R2: the fire card carries its delivered instant as a
          // snooze-routing hint (re-validated server-side).
          card: { type: 'reminder', id: reminder.id, occurrenceAt: expected.toISO() },
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'reminder.fired',
          decisionSource: 'automatic',
          result: 'success',
          params: {
            reminderId: reminder.id,
            kind: reminder.kind,
            ...(missed ? { missed: true } : {}),
          },
        },
        trx
      )
      if (done) {
        await this.activity.append(
          actor,
          {
            action: 'reminder.done',
            decisionSource: 'automatic',
            result: 'success',
            params: { reminderId: reminder.id, kind: reminder.kind },
          },
          trx
        )
      } else if (nextFireAt) {
        await this.enqueueFire(reminder.userId, reminder, nextFireAt, trx)
      }
      return 'fired'
    })
    if (outcome !== 'fired' || !snapshot) {
      return outcome
    }
    // Channel delivery after commit (DAC-22): the conversation
    // message + row advance are already durable; a channel
    // failure only logs keyed and never rolls the fire back.
    const fired = snapshot as Reminder
    const labels = i18nManager.locale(locale)
    const identities = await this.outbound.listOutboundIdentitiesForUser(fired.userId)
    for (const identity of identities.filter((item) => item.notificationsEnabled)) {
      try {
        await this.outbound.send(identity, fired.body, {
          kind: 'reminder',
          deliveryKey: `reminder:${fired.id}:${expected.toMillis()}:${identity.id}`,
          buttons: [
            {
              label: labels.t('schedule.card.snooze1h'),
              // Epoch SECONDS keep the payload within Telegram's
              // 64-byte callback_data cap (15+36+1+10 = 62); the
              // millis form would be 65. Legacy buttons without
              // the suffix still parse (pending/next semantics).
              callbackData: `reminder_snooze:${fired.id}:${Math.floor(expected.toMillis() / 1000)}`,
            },
            {
              label: labels.t('schedule.card.cancel'),
              callbackData: `reminder_cancel:${fired.id}`,
            },
          ],
        })
      } catch (error) {
        logger.use('app').warn(
          {
            reminderId: fired.id,
            identityId: identity.id,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Reminder channel delivery failed; the in-chat fire already landed'
        )
      }
    }
    return 'fired'
  }

  /**
   * Q-06 reconciler: every active reminder whose BullMQ job is
   * missing (Redis wipe, dropped queue) gets its next occurrence
   * re-enqueued from the DB with the deterministic occurrence job
   * id, so a live job is never duplicated. Runs every minute
   * from `start/queue.ts`; a Redis outage during the sweep only
   * defers to the next minute.
   */
  async reconcileSchedules(): Promise<number> {
    const queue = await app.container.make('queue')
    const definition = queue.getDefinition(REMINDER_FIRE_JOB_NAME)
    const now = this.now()
    const active = await this.reminders.findActiveScheduled(500)
    let enqueued = 0
    for (const reminder of active) {
      const occurrence = effectiveFireAt(reminder)
      if (!occurrence) {
        continue
      }
      const jobId = reminderOccurrenceJobId(reminder.id, occurrence)
      try {
        const state = await queue.getJobState(REMINDER_FIRE_JOB_NAME, jobId)
        if (state !== undefined) {
          continue
        }
        await queue.enqueue(
          REMINDER_FIRE_JOB_NAME,
          { reminderId: reminder.id, occurrenceAt: occurrence.toISO() },
          {
            jobId,
            version: definition?.version,
            delay: Math.max(0, occurrence.toMillis() - now.toMillis()),
          }
        )
        enqueued++
      } catch (error) {
        logger.use('app').warn(
          {
            reminderId: reminder.id,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Reminder reconcile enqueue failed; the next sweep retries'
        )
      }
    }
    return enqueued
  }

  /**
   * Telegram button presses on a fired reminder (K036 callbacks):
   * `reminder_snooze:<id>[:<epoch>]` defers one hour — with the
   * epoch suffix (seconds; millis accepted) it names the delivered
   * occurrence and takes the R2 re-fire path, without it the
   * legacy pending/next semantics apply — and
   * `reminder_cancel:<id>` cancels. Foreign ids answer
   * "not available" (existence hiding, K040 precedent) and never act.
   */
  async handleChannelCallback(input: {
    userId: string
    callbackData: string | undefined | null
  }): Promise<{ outcome: 'snoozed' | 'cancelled' | 'ignored'; text: string }> {
    const data = input.callbackData ?? ''
    const snooze = data.match(/^reminder_snooze:([0-9a-f-]{36})(?::(\d{9,13}))?$/i)
    const cancel = data.match(/^reminder_cancel:([0-9a-f-]{36})$/i)
    const actor: Actor = { userId: input.userId, via: 'channel' }
    try {
      if (snooze) {
        const rawEpoch = snooze[2] ? Number(snooze[2]) : null
        const occurrenceAt =
          rawEpoch === null
            ? null
            : DateTime.fromMillis(rawEpoch >= 100_000_000_000 ? rawEpoch : rawEpoch * 1000)
        await this.snoozeReminder(actor, snooze[1], 60, occurrenceAt)
        return {
          outcome: 'snoozed',
          text: await this.localeText(input.userId, 'schedule.callback.snoozed'),
        }
      }
      if (cancel) {
        await this.cancelReminder(actor, cancel[1])
        return {
          outcome: 'cancelled',
          text: await this.localeText(input.userId, 'schedule.callback.cancelled'),
        }
      }
    } catch (error) {
      if (
        error instanceof ReminderNotFoundException ||
        error instanceof InvalidReminderRequestException
      ) {
        return {
          outcome: 'ignored',
          text: await this.localeText(input.userId, 'schedule.callback.notAvailable'),
        }
      }
      throw error
    }
    return {
      outcome: 'ignored',
      text: await this.localeText(input.userId, 'schedule.callback.notAvailable'),
    }
  }

  /** Tx-joining wipe of every reminder of the owner (K046 everything erasure). */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.reminders.deleteAllForUser(userId, trx)
  }
}
