import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import StorageLocationService from '#services/vault/storage_location_service'

/**
 * Daily external-deletion sweep (K050, VLT-17): Drive blobs that
 * vanished outside Agento mark their files `missing` and notify
 * the owner. Scheduled daily in `start/queue.ts`.
 */
export const sweepExternalDeletionsJob = defineJob({
  name: 'vault.sweepExternalDeletions',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(StorageLocationService)
    await service.sweepExternalDeletions()
  },
})
