import { Exception } from '@adonisjs/core/exceptions'

/** Stable refusal reasons the chat tool returns to the model. */
export type InvalidReminderReason =
  | 'invalid_recurrence'
  | 'invalid_fire_at'
  | 'fire_at_in_past'
  | 'body_required'
  | 'schedule_required'
  | 'not_active'
  | 'cancelled'
  | 'invalid_snooze'
  | 'over_limit'

/**
 * Honest refusal of a malformed reminder request (K055): a badly
 * formed RRULE from the model, a past fire time, or an over-limit
 * create persists nothing and asks for clarification instead.
 */
export default class InvalidReminderRequestException extends Exception {
  static status = 422
  static code = 'INVALID_REMINDER_REQUEST'

  readonly reason: InvalidReminderReason

  constructor(reason: InvalidReminderReason, message?: string) {
    const defaults: Record<InvalidReminderReason, string> = {
      invalid_recurrence: 'The recurrence rule could not be understood.',
      invalid_fire_at: 'The reminder time could not be understood.',
      fire_at_in_past: 'The reminder time is in the past.',
      body_required: 'Reminder text is required.',
      schedule_required: 'Give either a fire time or a recurrence rule.',
      not_active: 'Only an active reminder can be changed.',
      cancelled: 'A cancelled reminder cannot be snoozed.',
      invalid_snooze: 'Snooze must be between 1 minute and 7 days.',
      over_limit: 'The active reminder limit for this instance is reached.',
    }
    super(message ?? defaults[reason], { code: 'INVALID_REMINDER_REQUEST', status: 422 })
    this.reason = reason
  }
}
