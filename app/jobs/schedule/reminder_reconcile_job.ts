import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ReminderService, { REMINDER_RECONCILE_JOB_NAME } from '#services/schedule/reminder_service'

/**
 * K055 reconciler sweep (Q-06): Postgres is the source of truth
 * for schedules, so every minute any active reminder whose
 * BullMQ job vanished (Redis wipe) is re-enqueued from
 * `next_fire_at` with its deterministic occurrence job id.
 * Scheduled every minute on the maintenance queue from
 * `start/queue.ts` (K053 sweeper pattern).
 */
export const reminderReconcileJob = defineJob({
  name: REMINDER_RECONCILE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const reminders = await app.container.make(ReminderService)
    await reminders.reconcileSchedules()
  },
})
