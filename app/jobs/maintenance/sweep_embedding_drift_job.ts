import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import EmbeddingDriftService from '#services/memory/embedding_drift_service'

/**
 * Daily embedding-drift sweep (VEC-34, K061): scheduled every 24h on
 * the maintenance queue from `start/queue.ts`, like the other
 * maintenance sweeps. Detects users whose stored embedding models
 * differ from the currently resolved candidate and enqueues their
 * per-user re-embed jobs; a no-op when everyone is aligned.
 */
export const sweepEmbeddingDriftJob = defineJob({
  name: 'maintenance.sweepEmbeddingDrift',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const service = await app.container.make(EmbeddingDriftService)
    await service.sweep()
  },
})
