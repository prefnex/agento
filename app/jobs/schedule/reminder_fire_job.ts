import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ReminderService, { REMINDER_FIRE_JOB_NAME } from '#services/schedule/reminder_service'

/**
 * K055 reminder fire (SCH-01/02, Q-03/Q-04): one delayed job per
 * occurrence, enqueued through the outbox with a deterministic
 * occurrence job id. The handler advances the row conditionally
 * on the expected occurrence, so a replayed or superseded job
 * (edited/snoozed since enqueue) delivers nothing.
 */
export const reminderFireJob = defineJob({
  name: REMINDER_FIRE_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    reminderId: vine.string().trim().uuid(),
    occurrenceAt: vine.string().trim().minLength(1),
  }),
  async handle(data) {
    const reminders = await app.container.make(ReminderService)
    await reminders.fireReminder(data.reminderId, data.occurrenceAt)
  },
})
