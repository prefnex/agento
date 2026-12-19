import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for reminders (K055, IAM-12): foreign ids read as missing. */
export default class ReminderNotFoundException extends Exception {
  static status = 404
  static code = 'REMINDER_NOT_FOUND'

  constructor() {
    super('Reminder not found.', { code: 'REMINDER_NOT_FOUND', status: 404 })
  }
}
