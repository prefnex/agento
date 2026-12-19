import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import MonitorService, { MONITOR_RECONCILE_JOB_NAME } from '#services/monitoring/monitor_service'

/**
 * K057 reconciler sweep (Q-06): Postgres is the source of truth
 * for schedules, so every minute any active monitor whose BullMQ
 * job vanished (Redis wipe) is re-enqueued from `next_check_at`
 * with its deterministic occurrence job id. Scheduled every
 * minute on the maintenance queue from `start/queue.ts` (K055
 * reminder-reconciler pattern).
 */
export const monitorReconcileJob = defineJob({
  name: MONITOR_RECONCILE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const monitors = await app.container.make(MonitorService)
    await monitors.reconcileSchedules()
  },
})
