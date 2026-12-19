import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FeedService, { FEED_REFRESH_JOB_NAME } from '#services/feed/feed_service'

/**
 * K058 feed refresh (MON-07, Q-04): one delayed job per scheduled
 * refresh, enqueued through the outbox with a deterministic
 * occurrence job id (`manual` runs carry no occurrence). The
 * handler advances the row conditionally on the expected refresh
 * instant, so a replayed or superseded job refreshes nothing.
 */
export const feedRefreshJob = defineJob({
  name: FEED_REFRESH_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().trim().uuid(),
    occurrenceAt: vine.string().trim().minLength(1).nullable(),
    manual: vine.boolean(),
  }),
  async handle(data) {
    const feeds = await app.container.make(FeedService)
    await feeds.refresh(data.userId, { occurrenceAt: data.occurrenceAt, manual: data.manual })
  },
})
