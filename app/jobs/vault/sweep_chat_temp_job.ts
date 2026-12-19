import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import FileUnderstandingService from '#services/vault/file_understanding_service'

/**
 * Chat temp sweeper (K051 FIL-20): deletes temp attachment bytes
 * past the retention window so chat files never accumulate on disk.
 * Scheduled hourly in `start/queue.ts`.
 */
export const sweepChatTempJob = defineJob({
  name: 'chat.attachment.sweepTemp',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(FileUnderstandingService)
    await service.sweepExpiredChatTemp()
  },
})
