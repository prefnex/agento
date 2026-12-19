import { scope } from '@adonisjs/lucid/orm'
import { ReminderSchema } from '#database/schema'

/** Reminder kinds (database.md §7), mirrored by the migration CHECK. */
export const REMINDER_KINDS = ['self', 'third_party'] as const
export type ReminderKind = (typeof REMINDER_KINDS)[number]

/** Reminder states (database.md §7), mirrored by the migration CHECK. */
export const REMINDER_STATUSES = ['active', 'done', 'cancelled'] as const
export type ReminderStatus = (typeof REMINDER_STATUSES)[number]

export default class Reminder extends ReminderSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
