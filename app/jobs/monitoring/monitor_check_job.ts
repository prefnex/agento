import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import MonitorService, { MONITOR_CHECK_JOB_NAME } from '#services/monitoring/monitor_service'

/**
 * K057 monitor check (MON-01/03/06, Q-03/Q-04): one delayed job
 * per scheduled check, enqueued through the outbox with a
 * deterministic occurrence job id. The handler advances the row
 * conditionally on the expected check instant, so a replayed or
 * superseded job (extended/stopped since enqueue) checks nothing.
 */
export const monitorCheckJob = defineJob({
  name: MONITOR_CHECK_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    monitorId: vine.string().trim().uuid(),
    occurrenceAt: vine.string().trim().minLength(1),
  }),
  async handle(data) {
    const monitors = await app.container.make(MonitorService)
    await monitors.checkMonitor(data.monitorId, data.occurrenceAt)
  },
})
