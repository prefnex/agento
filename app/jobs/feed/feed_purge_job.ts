import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FeedService, { FEED_RETENTION_PURGE_JOB_NAME } from '#services/feed/feed_service'

/**
 * K058 retention purge (§7.1): undiscussed items older than the
 * instance `feed_retention_days` (default 30) are deleted daily;
 * discussed items are retention-exempt.
 */
export const feedPurgeJob = defineJob({
  name: FEED_RETENTION_PURGE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const feeds = await app.container.make(FeedService)
    await feeds.purgeExpiredItems()
  },
})
