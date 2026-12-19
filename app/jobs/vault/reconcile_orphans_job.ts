import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import VaultService from '#services/vault/vault_service'
import DataExportService from '#services/privacy/data_export_service'

/**
 * Daily FS-14 orphan reconciler (K049): stuck pending uploads roll
 * back, orphan backend objects are deleted, rows without objects
 * are reported to the log and kept. Scheduled daily in
 * `start/queue.ts`.
 */
export const reconcileVaultOrphansJob = defineJob({
  name: 'vault.reconcileOrphans',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(VaultService)
    await service.reconcileOrphans()
    // K047: the same daily slot sweeps expired data-export archives
    // (storage/exports) next to the download-all temp zips.
    const exports = await app.container.make(DataExportService)
    await exports.sweepExpiredExports()
  },
})
