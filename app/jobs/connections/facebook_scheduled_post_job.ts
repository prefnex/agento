import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FacebookPostScheduleService, {
  FACEBOOK_SCHEDULED_POST_JOB_NAME,
} from '#services/connections/facebook_post_schedule_service'

/**
 * K066 scheduled-post fire (INT-32/SCH-05): one delayed outbox job
 * per approved schedule. The handler re-verifies the K040 approval
 * (approved + hash-consistent + exact page/body/time) and the K062
 * publish gate at fire time before anything publishes; page
 * tokens are resolved at execution, never carried in the payload.
 * Safe to run twice: a duplicate fire finds the same approved
 * approval and would publish again — the outbox delivers each
 * scheduled job once, and the deterministic job id prevents
 * duplicate enqueue of the same schedule act.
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
  }),
  async handle(data) {
    const schedules = await app.container.make(FacebookPostScheduleService)
    await schedules.fire(data)
  },
})
