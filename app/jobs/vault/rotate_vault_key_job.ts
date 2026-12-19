import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { defineJob } from '#jobs/define_job'
import ActivityService from '#services/activity/activity_service'
import VaultKeyService, { VAULT_ROTATE_JOB_NAME } from '#services/keys/vault_key_service'

/**
 * Vault key rotation drain (K048, ENC-20/21): queued through the
 * outbox by `VaultKeyService.rotate` in the same transaction that
 * mints the pending successor, and re-queued by `rotate()` when a
 * previous drain finished without completing (K048-R1). The handler
 * only delegates to the service; the drain itself is chunked,
 * per-row transactional, and idempotent, so BullMQ retries simply
 * continue it. ENC-21 runs are paged: a run that stops mid-pass
 * enqueues a continuation carrying `enc21Cursor` (K048-R6).
 */
export const rotateVaultKeyJob = defineJob({
  name: VAULT_ROTATE_JOB_NAME,
  queue: 'maintenance',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    reencryptFiles: vine.boolean(),
    enc21Cursor: vine.string().uuid().optional(),
  }),
  async handle(data, context) {
    const service = await app.container.make(VaultKeyService)
    try {
      await service.drainRotation(data.userId, {
        reencryptFiles: data.reencryptFiles,
        enc21Cursor: data.enc21Cursor ?? null,
      })
    } catch (error) {
      // K048-R1: attempts exhausted with the rotation still pending —
      // record the failure (counts only, never key material) so the
      // user can see it and a later rotate() resumes the drain.
      if (context.isFinalAttempt) {
        const status = await service.rotationStatus(data.userId).catch(() => null)
        if (status) {
          const activity = await app.container.make(ActivityService)
          await db.transaction(async (trx) => {
            await activity.append(
              { userId: data.userId, via: 'job' },
              {
                action: 'vault_key.rotation_failed',
                decisionSource: 'automatic',
                result: 'failed',
                params: {
                  done: status.done,
                  total: status.total,
                  reencryptFiles: data.reencryptFiles,
                },
              },
              trx
            )
          })
        }
      }
      throw error
    }
  },
})
