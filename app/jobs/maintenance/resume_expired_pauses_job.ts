import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import AccountLifecycleService from '#services/account/account_lifecycle_service'

/**
 * ACC-13: resumes timed assistant pauses whose `paused_until` has
 * passed. Scheduled every 5 minutes on the maintenance queue from
 * `start/queue.ts` (QL-01); `isAssistantPaused` already reads expired
 * pauses as resumed, so this sweep only persists the state change.
 */
export const resumeExpiredPausesJob = defineJob({
  name: 'maintenance.resumeExpiredPauses',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(AccountLifecycleService)
    await service.resumeExpiredPauses()
  },
})
