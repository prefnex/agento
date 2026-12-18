import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import DeviceService from '#services/account/device_service'

export const cleanupStaleDevicesJob = defineJob({
  name: 'maintenance.cleanupStaleDevices',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(DeviceService)
    await service.cleanupStaleDevices()
  },
})
