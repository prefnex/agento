import { createHash } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import MemoryEmbeddingRepository from '#repositories/memory/memory_embedding_repository'
import EmbeddingService from '#services/memory/embedding_service'
import FileReembedService from '#services/vault/file_reembed_service'
import { reembedJob } from '#jobs/memory/reembed_job'

/** Job name of the per-user re-embed job (see `app/jobs/memory/reembed_job.ts`). */
export const REEMBED_JOB_NAME = reembedJob.name

/** Bounded BullMQ retries for one user's re-embed job, with backoff (K061). */
export const REEMBED_ATTEMPTS = 3

/**
 * The BullMQ jobId for one user's re-embed run (K061-R3):
 * `reembed-<userId>-<first12hex(sha256(modelKey))>`. The model segment
 * is a digest, never the provider-verbatim model key — keys like
 * `nomic-embed-text:latest` contain `:` and would break the sweep for
 * everyone under the colon form. The digest is only a dedupe key; the
 * job re-resolves its actual target model when it starts.
 */
export function reembedJobId(userId: string, modelKey: string): string {
  const digest = createHash('sha256').update(modelKey).digest('hex').slice(0, 12)
  return `reembed-${userId}-${digest}`
}

/** Terminal BullMQ states whose job hash is kept and must be cleared before re-enqueue (K061-R1). */
const TERMINAL_BURNED_STATES: Record<string, true> = { completed: true, failed: true }

/**
 * The daily embedding-drift sweep (VEC-34, K061): resolves the current
 * embedding candidate once and enqueues a per-user re-embed job for
 * every user whose stored embedding models are not exactly that
 * candidate (missing, stale models alongside, or memories with no
 * embedding row at all), or whose files are (AIM-11). No candidate means no-op with a keyed
 * warning — the next sweep retries once an eligible model exists, and
 * a failed re-embed job is likewise recovered by the next day's sweep.
 *
 * A custom BullMQ jobId is burned forever by a completed/failed job
 * (its hash is kept and duplicate adds silently no-op), so before
 * adding, the sweep inspects the existing job: a terminal
 * completed/failed job is removed first (the `memory.reembedded`
 * activity entry is the failure record — the QL-25 tradeoff of
 * dropping the dead-letter job), while a waiting/active/delayed one
 * keeps dedupe. One user's enqueue failure never aborts the sweep.
 */
@inject()
export default class EmbeddingDriftService {
  constructor(
    private embeddingService: EmbeddingService,
    private memoryEmbeddingRepository: MemoryEmbeddingRepository,
    private files: FileReembedService
  ) {}

  async sweep(): Promise<{ candidateModel: string | null; enqueuedUserIds: string[] }> {
    const candidate = await this.embeddingService.resolveCandidate()
    if (!candidate) {
      logger
        .use('app')
        .warn(
          { reason: 'embedding_model_missing' },
          'Embedding drift sweep skipped: no eligible embedding model'
        )
      return { candidateModel: null, enqueuedUserIds: [] }
    }

    const driftedUserIds = new Set([
      ...(await this.memoryEmbeddingRepository.findDriftedUserIds(candidate.modelKey)),
      ...(await this.files.driftedUserIds(candidate.modelKey)),
    ])
    const enqueuedUserIds: string[] = []
    if (driftedUserIds.size === 0) {
      return { candidateModel: candidate.modelKey, enqueuedUserIds }
    }

    const queue = await app.container.make('queue')
    const background = queue.getQueue(reembedJob.queue)
    for (const userId of driftedUserIds) {
      try {
        const jobId = reembedJobId(userId, candidate.modelKey)
        const existing = await background.getJob(jobId)
        if (existing) {
          const state = await existing.getState()
          if (TERMINAL_BURNED_STATES[state] === true) {
            await existing.remove()
          } else {
            // Still queued or running: dedupe holds, nothing to add.
            continue
          }
        }
        await queue.enqueue(
          REEMBED_JOB_NAME,
          { userId },
          {
            jobId,
            attempts: REEMBED_ATTEMPTS,
            backoff: { type: 'exponential', delay: 1000 },
            // Completed hashes must not accumulate or burn the jobId (K061-R1).
            removeOnComplete: true,
          }
        )
        enqueuedUserIds.push(userId)
      } catch (error) {
        logger
          .use('app')
          .warn(
            { userId, reason: 'reembed_enqueue_failed', err: error },
            'Drift sweep could not enqueue one user; continuing with the rest'
          )
      }
    }
    if (enqueuedUserIds.length > 0) {
      logger
        .use('app')
        .info(
          { candidateModel: candidate.modelKey, enqueued: enqueuedUserIds.length },
          'Embedding drift sweep enqueued re-embed jobs'
        )
    }
    return { candidateModel: candidate.modelKey, enqueuedUserIds }
  }
}
