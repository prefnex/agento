import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FacebookPostScheduleService, {
  FACEBOOK_SCHEDULED_POST_JOB_NAME,
} from '#services/connections/facebook_post_schedule_service'

/**
 * K066 scheduled-post fire (INT-32/SCH-05): one delayed job per
 * approved schedule, enqueued with the deterministic id
 * `facebook:scheduled:<approvalId>` (K066-R3). The handler
 * re-verifies the K040 approval (approved + hash-consistent +
 * exact page/body/time, user-bound), claims it via the consumed
 * stamp pair BEFORE publishing, and only then publishes — so a
 * duplicate delivery (retry, reconciler rebuild, redelivery)
 * finds the claim lost and publishes nothing. Retryable
 * pre-accept Graph failures release the claim and throw so the
 * queue retries; indeterminate failures stay consumed. Page
 * tokens resolve at execution, never carried in the payload.
 * Safe to run twice by construction (the claim decides).
 */
export const facebookScheduledPostJob = defineJob({
  name: FACEBOOK_SCHEDULED_POST_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().trim().uuid(),
    connectionId: vine.string().trim().uuid(),
    pageId: vine.string().trim().minLength(1).maxLength(200),
    pageRef: vine.string().trim().maxLength(200).nullable(),
    body: vine.string().maxLength(63206),
    publishAt: vine.string().trim().minLength(1).maxLength(100),
    // K066-R3 claim coordinates (absent on pre-R3 in-flight jobs).
    approvalId: vine.string().trim().uuid().nullable().optional(),
    approvalDecidedAt: vine.string().trim().maxLength(100).nullable().optional(),
    approvalExpiresAt: vine.string().trim().maxLength(100).nullable().optional(),
  }),
  async handle(data) {
    const schedules = await app.container.make(FacebookPostScheduleService)
    await schedules.fire(data)
  },
})
