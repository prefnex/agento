import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'
import UpdateCheckService from '#services/system/update_check_service'

/**
 * Daily zero-telemetry GitHub Releases update check (K075, OSS-10, P011).
 * Skips silently when `UPDATE_CHECK_ENABLED=false`.
 */
export const updateCheckJob = defineJob({
  name: 'system.checkUpdates',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(UpdateCheckService)
    try {
      await service.checkNow()
    } catch (error) {
      logger.warn(
        { errName: error instanceof Error ? error.name : 'UnknownError' },
        'Background update check failed; keeping previous cached release info'
      )
    }
  },
})
