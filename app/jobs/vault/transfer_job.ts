import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import VaultTransferService, {
  VAULT_TRANSFER_JOB_NAME,
} from '#services/vault/vault_transfer_service'

/**
 * Inter-location transfer copy (K050, FS-07): queued through the
 * outbox by the location/transfer services; the handler is safe to
 * run any number of times — flipped files are skipped on resume.
 */
export const transferVaultJob = defineJob({
  name: VAULT_TRANSFER_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    transferId: vine.string().uuid(),
  }),
  async handle(data) {
    const service = await app.container.make(VaultTransferService)
    await service.runTransfer(data.transferId)
  },
})
