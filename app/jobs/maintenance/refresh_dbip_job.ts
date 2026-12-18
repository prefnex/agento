import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import DeviceService from '#services/account/device_service'

export const refreshDbipJob = defineJob({
  name: 'maintenance.refreshDbip',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(DeviceService)
    // The locator keeps the existing database untouched on any failure;
    // a refresh problem must never fail the job noisily (IAM-16).
    await service.refreshGeoipDatabase()
  },
})
