import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import DataExportService, { DATA_EXPORT_JOB_NAME } from '#services/privacy/data_export_service'

/**
 * Data-export archive build (K047, PRV-05): queued through the
 * outbox by `DataExportService.requestExport` in the same
 * transaction that issues the single-use token; builds the JSON
 * archive in the worker, never in the web process.
 */
/** K047-R6: hourly temp sweep of expired archives and partials. */
export const sweepExportsJob = defineJob({
  name: 'privacy.sweepExports',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(DataExportService)
    await service.sweepExpiredExports()
  },
})

export const dataExportJob = defineJob({
  name: DATA_EXPORT_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    archiveKey: vine.string().regex(/^[0-9a-f]{64}$/),
  }),
  async handle(data) {
    const service = await app.container.make(DataExportService)
    await service.buildExport(data.userId, data.archiveKey)
  },
})
