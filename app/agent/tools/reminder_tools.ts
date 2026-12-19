import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import type Reminder from '#models/reminder'
import ReminderService, { effectiveFireAt } from '#services/schedule/reminder_service'
import type { Actor } from '#services/actor'
import ReminderNotFoundException from '#exceptions/schedule/reminder_not_found_exception'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'

export interface ReminderToolDeps {
  reminders: ReminderService
}

export type ReminderToolDepsResolver = () => Promise<ReminderToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveReminderToolDepsFromContainer(): Promise<ReminderToolDeps> {
  return { reminders: await app.container.make(ReminderService) }
}

function actorFor(ctx: AssistantToolContext): Actor {
  return { userId: ctx.userId, via: 'channel' }
}

function invalidReminderOutcome(error: unknown): Record<string, unknown> | null {
  if (error instanceof InvalidReminderRequestException) {
    return {
      outcome: error.reason === 'invalid_recurrence' ? 'invalid_recurrence' : 'invalid',
      reason: error.reason,
      // Honest failure (K055): the model asks the user to clarify
      // the cadence/time; nothing was persisted.
      instruction: 'ask_user_to_clarify',
    }
  }
  if (error instanceof ReminderNotFoundException) {
    return { outcome: 'not_found' }
  }
  return null
}

function reminderSummary(reminder: Reminder): Record<string, unknown> {
  const effective = effectiveFireAt(reminder)
  return {
    reminderId: reminder.id,
    body: reminder.body,
    status: reminder.status,
    recurrence: reminder.recurrence,
    timezone: reminder.timezone,
    nextFireAt: effective ? effective.toISO() : null,
  }
}

/**
 * `create_reminder` (K055, SCH-01/02): the model parses the
 * user's words into either a one-shot ISO `fireAt` or an RRULE
 * string (the persisted truth). The service validates both —
 * a badly-formed recurrence is refused with `invalid_recurrence`
 * and nothing is persisted. Non-sensitive inline.
 */
export class CreateReminderTool implements AssistantTool {
  name = 'create_reminder'
  description =
    'Create a reminder. For a one-shot, give fireAt as an ISO datetime (with offset when known, e.g. 2026-12-20T17:00:00+02:00). For a repeating reminder, translate the cadence into an RRULE string such as RRULE:FREQ=MONTHLY;BYDAY=1TH;BYHOUR=17;BYMINUTE=0 for "every first Thursday of the month at 5pm" (include BYHOUR/BYMINUTE for the local time of day). Give exactly one of fireAt/recurrence. Times are interpreted in the user timezone when no offset is given.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      body: { type: 'string' },
      fireAt: { type: 'string' },
      recurrence: { type: 'string' },
    },
    required: ['body'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    body: vine.string().trim().minLength(1).maxLength(1000),
    fireAt: vine.string().trim().minLength(1).maxLength(80).optional(),
    recurrence: vine.string().trim().minLength(1).maxLength(500).optional(),
  })

  constructor(private resolveDeps: ReminderToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { reminders } = await this.resolveDeps()
    try {
      const reminder = await reminders.createReminder(actorFor(ctx), {
        body: args.body as string,
        fireAt: args.fireAt as string | undefined,
        recurrence: args.recurrence as string | undefined,
        conversationId: ctx.conversationId,
      })
      return { outcome: 'created', ...reminderSummary(reminder) }
    } catch (error) {
      const mapped = invalidReminderOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/** `list_reminders` (K055, SCH-03 chat half): the owner's reminders with next fires. */
export class ListRemindersTool implements AssistantTool {
  name = 'list_reminders'
  description =
    "List the user's reminders (active first, with their next fire time and recurrence rule)."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = { type: 'object', properties: {}, additionalProperties: false }
  parametersValidator = vine.create({})

  constructor(private resolveDeps: ReminderToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, _args: Record<string, unknown>): Promise<unknown> {
    const { reminders } = await this.resolveDeps()
    const listed = await reminders.listRemindersForUser(ctx.userId)
    return { outcome: 'listed', reminders: listed.map((reminder) => reminderSummary(reminder)) }
  }
}

/** `cancel_reminder` (K055, SCH-03): cancel by id from `list_reminders`. */
export class CancelReminderTool implements AssistantTool {
  name = 'cancel_reminder'
  description = 'Cancel a reminder by its id (from list_reminders).'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: { reminderId: { type: 'string' } },
    required: ['reminderId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    reminderId: vine.string().trim().uuid(),
  })

  constructor(private resolveDeps: ReminderToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { reminders } = await this.resolveDeps()
    try {
      const reminder = await reminders.cancelReminder(actorFor(ctx), args.reminderId as string)
      return { outcome: 'cancelled', reminderId: reminder.id, status: reminder.status }
    } catch (error) {
      const mapped = invalidReminderOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/**
 * `snooze_reminder` (K055, SCH-02): defer the current occurrence
 * by `minutes` (default 60) exactly once; recurring cadence
 * resumes from the original schedule after the deferred fire.
 */
export class SnoozeReminderTool implements AssistantTool {
  name = 'snooze_reminder'
  description = 'Snooze a reminder by its id: defer its current occurrence by minutes (default 60).'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      reminderId: { type: 'string' },
      minutes: { type: 'integer' },
    },
    required: ['reminderId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    reminderId: vine.string().trim().uuid(),
    minutes: vine.number().withoutDecimals().min(1).max(10080).optional(),
  })

  constructor(private resolveDeps: ReminderToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { reminders } = await this.resolveDeps()
    try {
      const reminder = await reminders.snoozeReminder(
        actorFor(ctx),
        args.reminderId as string,
        (args.minutes as number | undefined) ?? 60
      )
      return { outcome: 'snoozed', ...reminderSummary(reminder) }
    } catch (error) {
      const mapped = invalidReminderOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/** Every K055 reminder tool, registered in the AI provider (AG-02). */
export function createReminderTools(resolveDeps: ReminderToolDepsResolver): AssistantTool[] {
  return [
    new CreateReminderTool(resolveDeps),
    new ListRemindersTool(resolveDeps),
    new CancelReminderTool(resolveDeps),
    new SnoozeReminderTool(resolveDeps),
  ]
}
