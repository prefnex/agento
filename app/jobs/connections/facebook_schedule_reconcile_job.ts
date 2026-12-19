import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FacebookPostScheduleService, {
  FACEBOOK_SCHEDULE_RECONCILE_JOB_NAME,
} from '#services/connections/facebook_post_schedule_service'

/**
 * K066-R6 reconciler sweep (Q-06 Redis-loss rebuild): every
 * minute, approved facebook_schedule_post approvals whose
 * publishAt is due/near and whose deterministic
 * `facebook:scheduled:<approvalId>` job is absent from the queue
 * are re-enqueued from the approval payload (monitor-reconcile
 * pattern). Claimed approvals are skipped; fire re-verifies and
 * claims, so a rebuilt job can never double-publish.
 */
export const facebookScheduleReconcileJob = defineJob({
  name: FACEBOOK_SCHEDULE_RECONCILE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const schedules = await app.container.make(FacebookPostScheduleService)
    await schedules.reconcileSchedules()
  },
})
