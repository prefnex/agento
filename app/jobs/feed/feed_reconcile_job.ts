import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FeedService, { FEED_RECONCILE_JOB_NAME } from '#services/feed/feed_service'

/**
 * K058 reconciler sweep (Q-06): Postgres is the source of truth
 * for schedules, so every minute any active feed whose BullMQ
 * job vanished (Redis wipe) is re-enqueued from
 * `next_refresh_at` with its deterministic occurrence job id.
 * Scheduled every minute on the maintenance queue from
 * `start/queue.ts` (K055/K057 reminder/monitor pattern).
 */
export const feedReconcileJob = defineJob({
  name: FEED_RECONCILE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const feeds = await app.container.make(FeedService)
    await feeds.reconcileSchedules()
  },
})
