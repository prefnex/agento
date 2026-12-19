import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import MemoryImportService from '#services/memory/memory_import_service'

/**
 * Hourly sweeper (K045/MEM-09): deletes expired `memory_imports` rows
 * whole — candidates included — so no pasted-answer residue outlives
 * its 24h review window.
 */
export const sweepExpiredMemoryImportsJob = defineJob({
  name: 'maintenance.sweepExpiredMemoryImports',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(MemoryImportService)
    await service.sweepExpiredImports()
  },
})
