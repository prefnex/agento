import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ErasureService from '#services/privacy/erasure_service'

/**
 * Backup-expiry closer (K046/FGT-04): flips `applied` deletion
 * requests whose `purge_before` (applied + 30d) has passed to
 * `purged`, closing the hard-delete proof loop.
 */
export const deletionExpiryJob = defineJob({
  name: 'privacy.deletionExpiry',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(ErasureService)
    await service.closeExpiredDeletionRequests()
  },
})
