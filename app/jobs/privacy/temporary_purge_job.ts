import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ErasureService from '#services/privacy/erasure_service'

/**
 * Temporary-conversation sweeper (K046/PRV-03): ends temporary chats
 * idle past the 24h rule (no K038 end mechanism exists yet — the
 * sweep IS the end), purging messages, dedupe keys, and the row.
 */
export const temporaryPurgeJob = defineJob({
  name: 'privacy.temporaryPurge',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(ErasureService)
    await service.purgeAbandonedTemporary()
  },
})
