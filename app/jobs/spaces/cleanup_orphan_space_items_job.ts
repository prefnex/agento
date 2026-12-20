import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import SpaceService from '#services/spaces/space_service'

/**
 * Weekly orphan sweep (K069, database.md §7.2): the backstop that
 * deletes `space_items` rows whose grouped item no longer exists.
 * Owner permanent-removal hooks delete in-transaction; this only
 * mops up anything that slipped through.
 */
export const cleanupOrphanSpaceItemsJob = defineJob({
  name: 'spaces.cleanupOrphanItems',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(SpaceService)
    await service.purgeOrphans()
  },
})
