import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import OutboxService from '#services/queue/outbox_service'

export const reconcileOutboxJob = defineJob({
  name: 'queue.reconcile',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(OutboxService)
    await service.reconcile()
  },
})
