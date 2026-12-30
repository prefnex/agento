import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'
import FileReembedService from '#services/vault/file_reembed_service'
import ReembedService, {
  ReembedRunError,
  type ReembedCounts,
} from '#services/memory/reembed_service'

const ZERO_COUNTS: ReembedCounts = { total: 0, done: 0, failed: 0 }

/**
 * Per-user embedding-model migration (VEC-34, K061): re-embeds the
 * user's memories, then the files (AIM-11), under the model resolved at job start (the payload
 * carries only the user; the sweep's jobId digest is just the dedupe
 * key, K061-R4). Enqueued by the daily drift sweep with bounded
 * attempts and exponential backoff, so a crashed run lands in the
 * failed state — which the next sweep clears and re-enqueues
 * (K061-R1). Per-memory failures keep the old vector and are reported
 * as counts in the `memory.reembedded` activity entry.
 *
 * The activity entry is also written on the throw path (K061-R2):
 * best-effort, with the partial counts the service attaches to its
 * error (zeros when none are known), guarded so a recording failure
 * never masks the original error — then the error rethrows for
 * BullMQ retry/DLQ handling. Empty runs write no entry (K061-Q3)
 * inside the service's recording.
 */
export const reembedJob = defineJob({
  name: 'memory.reembed',
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
  }),
  async handle(data) {
    const service = await app.container.make(ReembedService)
    try {
      await service.reembedUser(data.userId)
    } catch (error) {
      const counts = error instanceof ReembedRunError ? error.counts : ZERO_COUNTS
      try {
        await service.recordFailedRun(data.userId, counts)
      } catch (recordError) {
        logger
          .use('app')
          .warn(
            { userId: data.userId, reason: 'reembed_failure_record_failed', err: recordError },
            'Could not record the re-embed failure activity entry; rethrowing the original error'
          )
      }
      throw error
    }
    const files = await app.container.make(FileReembedService)
    await files.reembedUser(data.userId)
  },
})
