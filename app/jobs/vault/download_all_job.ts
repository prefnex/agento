import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import VaultService, { VAULT_DOWNLOAD_ALL_JOB_NAME } from '#services/vault/vault_service'

/**
 * Download-all zip build (K049, VLT-24): queued through the outbox
 * by `VaultService.requestDownloadAll` in the same transaction that
 * issues the single-use token; streams every live file decrypted
 * into the temp zip the token unlocks.
 */
export const downloadAllVaultJob = defineJob({
  name: VAULT_DOWNLOAD_ALL_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    archiveKey: vine.string().regex(/^[0-9a-f]{64}$/),
  }),
  async handle(data) {
    const service = await app.container.make(VaultService)
    await service.buildDownloadAll(data.userId, data.archiveKey)
  },
})
