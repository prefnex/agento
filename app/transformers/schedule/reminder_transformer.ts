import { BaseTransformer } from '@adonisjs/core/transformers'

/** Plain reminder row produced by the schedule read side (K055). */
export interface ReminderResource {
  id: string
  body: string
  kind: string
  status: string
  recurrence: string | null
  recurrenceLabel: string
  timezone: string
  nextFireAt: string | null
  snoozedUntil: string | null
  /** The instant it actually fires next (snooze wins), ISO or null. */
  effectiveFireAt: string | null
  /** K056 third-party rows: the approved recipient snapshot (null for self). */
  recipientChannel: string | null
  recipientExternalId: string | null
  channel: string
  conversationId: string | null
  createdAt: string | null
  updatedAt: string | null
}

export type ReminderData = ReminderResource

/** One reminder row of the `/schedule` reminders tab (screens §3.7). */
export default class ReminderTransformer extends BaseTransformer<ReminderResource> {
  toObject(): ReminderData {
    return { ...this.resource }
  }
}
