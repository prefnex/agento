import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ErasureService from '#services/privacy/erasure_service'

/**
 * Daily retention purge (K046/PRV-07): messages older than each
 * user's `message_retention_days` (null = forever) are hard-deleted
 * with their dedupe keys, chunked per transaction with a DB-clock
 * cutoff. Memories built from purged messages remain.
 */
export const retentionPurgeJob = defineJob({
  name: 'privacy.retentionPurge',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(ErasureService)
    await service.purgePastRetention()
  },
})
