import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import VaultService from '#services/vault/vault_service'

/**
 * Daily vault purge (K049): trashed files past 30 days and draft
 * files past their 7-day expiry lose their bytes, then their row
 * (FS-13 reverse order, VLT-02). Scheduled daily in `start/queue.ts`.
 */
export const purgeExpiredVaultJob = defineJob({
  name: 'vault.purgeExpired',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(VaultService)
    await service.purgeExpired()
  },
})
