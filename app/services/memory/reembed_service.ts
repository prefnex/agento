import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import VectorStore from '#contracts/vector_store'
import MemoryRepository from '#repositories/memory/memory_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import type Memory from '#models/memory'
import EmbeddingService, { type EmbeddedText } from '#services/memory/embedding_service'

const VECTOR_TABLE = 'memory_embeddings' as const

/** Memories embedded per gateway call / cursor chunk (K061). */
export const REEMBED_CHUNK_SIZE = 100

export interface ReembedCounts {
  total: number
  done: number
  failed: number
}

/**
 * A re-embed run that throws (K061-Q1: a chunk whose batch AND every
 * per-text embed failed, or an infrastructure error mid-run). Carries
 * the partial counts so the job handler can still write the
 * `memory.reembedded` failure activity entry (K061-R2) before
 * rethrowing for BullMQ's bounded retries.
 */
export class ReembedRunError extends Error {
  readonly counts: ReembedCounts

  constructor(counts: ReembedCounts, cause: unknown) {
    super('Re-embed run failed', { cause })
    this.name = 'ReembedRunError'
    this.counts = counts
  }
}

/**
 * Migrates one user's memories to the embedding model resolved at job
 * start (VEC-34, K061-R4): the target is the candidate re-resolved at
 * job start, never a model carried in the payload (the jobId digest
 * is only the dedupe key). If the catalog flips mid-run, embedTexts
 * may serve a different model than the start-of-job candidate — rows
 * then land under the served models (trust-served, K043-R3) and the
 * next daily sweep converges any remainder.
 *
 * Memories walk in id-cursor chunks; each chunk's texts are embedded
 * in ONE gateway call before any transaction opens (DAC-22), then
 * every memory's new vector replaces its old row (the store upserts
 * on memory id, so no stale-model row survives) in its own
 * transaction. A chunk-level embed failure falls back to per-text
 * calls so one bad memory never blocks the rest: failures keep the
 * old vector, log keyed by memory id only, and count up. But a chunk
 * where the batch AND every per-text call fail throws instead
 * (K061-Q1) so BullMQ's bounded retries cover a transient gateway
 * outage; partial per-text success still completes with failed
 * counts. Pending (unconfirmed) memories are included — recall
 * exclusion is K044's concern, freshness is this service's. One
 * content-free activity entry with the counts closes a non-empty
 * run; an empty run (total 0) writes none (K061-Q3).
 */
@inject()
export default class ReembedService {
  constructor(
    private embeddingService: EmbeddingService,
    private vectorStore: VectorStore,
    private memoryRepository: MemoryRepository,
    private activityService: ActivityService
  ) {}

  async reembedUser(userId: string): Promise<ReembedCounts> {
    const counts: ReembedCounts = { total: 0, done: 0, failed: 0 }
    const candidate = await this.embeddingService.resolveCandidate()
    if (!candidate) {
      logger
        .use('app')
        .warn(
          { userId, reason: 'embedding_model_missing' },
          'Re-embed skipped: no eligible embedding model; the daily sweep will retry'
        )
      // Empty run: no activity entry (K061-Q3).
      return counts
    }

    try {
      await this.migrateChunks(userId, candidate.modelKey, counts)
    } catch (error) {
      throw new ReembedRunError({ ...counts }, error)
    }

    await this.recordActivity(userId, counts, counts.failed === 0 ? 'success' : 'failed')
    return counts
  }

  /**
   * Best-effort failure record for a throwing run (K061-R2): the job
   * handler calls this from its catch block, guarded so a recording
   * failure never masks the original error. Empty runs write nothing
   * (K061-Q3).
   */
  async recordFailedRun(userId: string, counts: ReembedCounts): Promise<void> {
    await this.recordActivity(userId, counts, 'failed')
  }

  private async migrateChunks(
    userId: string,
    candidateModel: string,
    counts: ReembedCounts
  ): Promise<void> {
    let afterId: string | null = null
    for (;;) {
      const chunk = await this.memoryRepository.listNeedingEmbeddingForUser(
        userId,
        candidateModel,
        {
          afterId,
          limit: REEMBED_CHUNK_SIZE,
        }
      )
      if (chunk.length === 0) {
        break
      }
      afterId = chunk[chunk.length - 1].id
      counts.total += chunk.length
      const embeddedById = await this.embedChunk(userId, chunk, counts)
      for (const memory of chunk) {
        const embedded = embeddedById.get(memory.id)
        if (!embedded) {
          continue
        }
        try {
          await db.transaction(async (trx) => {
            await this.vectorStore.store(
              {
                table: VECTOR_TABLE,
                recordId: memory.id,
                ownerId: userId,
                // Trust-served (K043-R3): recorded under the model the
                // gateway actually used, normally the candidate.
                model: embedded.model,
                vector: embedded.vector,
              },
              trx
            )
          })
          counts.done += 1
        } catch (error) {
          counts.failed += 1
          logger
            .use('app')
            .warn(
              { memoryId: memory.id, userId, reason: 'memory_reembed_failed', err: error },
              'Re-embed failed for one memory; its old vector is kept'
            )
        }
      }
    }
  }

  /**
   * Embeds one chunk in a single gateway call; on failure, retries
   * per text so a bad memory is isolated (counted + logged) instead
   * of failing its whole chunk. If the batch and EVERY per-text call
   * fail, throws (K061-Q1): BullMQ's bounded retries are the right
   * cover for a transient gateway outage, and the caller records the
   * partial counts.
   */
  private async embedChunk(
    userId: string,
    chunk: Memory[],
    counts: ReembedCounts
  ): Promise<Map<string, EmbeddedText>> {
    const embeddedById = new Map<string, EmbeddedText>()
    try {
      const results = await this.embeddingService.embedTexts(
        userId,
        chunk.map((memory) => memory.content)
      )
      chunk.forEach((memory, index) => {
        embeddedById.set(memory.id, results[index])
      })
      return embeddedById
    } catch {
      for (const memory of chunk) {
        try {
          const embedded = await this.embeddingService.embedText(userId, memory.content)
          embeddedById.set(memory.id, embedded)
        } catch (error) {
          counts.failed += 1
          logger
            .use('app')
            .warn(
              { memoryId: memory.id, userId, reason: 'memory_reembed_failed', err: error },
              'Re-embed failed for one memory; its old vector is kept'
            )
        }
      }
      if (embeddedById.size === 0) {
        throw new Error('Re-embed chunk failed: batch and all per-text embeds failed')
      }
      return embeddedById
    }
  }

  private async recordActivity(
    userId: string,
    counts: ReembedCounts,
    result: 'success' | 'failed'
  ): Promise<void> {
    if (counts.total === 0) {
      return
    }
    const actor: Actor = { userId, via: 'job' }
    await db.transaction(async (trx) => {
      await this.activityService.append(
        actor,
        {
          action: 'memory.reembedded',
          service: 'memory',
          decisionSource: 'automatic',
          result,
          // Counts only — memory content never enters activity params.
          params: { total: counts.total, done: counts.done, failed: counts.failed },
        },
        trx
      )
    })
  }
}
