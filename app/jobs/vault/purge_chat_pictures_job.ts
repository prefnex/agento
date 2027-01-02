import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import VaultService from '#services/vault/vault_service'

/** Hourly: the pictures of messages that are gone, however they were deleted (T304 FIL-23). */
export const purgeChatPicturesJob = defineJob({
  name: 'vault.purgeChatPictures',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(VaultService)
    await service.purgeChatPictures()
  },
})
