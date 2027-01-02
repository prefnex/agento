import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import VectorStore from '#contracts/vector_store'
import type Memory from '#models/memory'
import MemoryRepository from '#repositories/memory/memory_repository'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import EmbeddingService from '#services/memory/embedding_service'

/** Instance setting holding the per-turn recall bound (jsonb `{max}`). */
export const MEMORY_RECALL_SETTING_KEY = 'memory_recall_max'
const DEFAULT_RECALL_MAX = 8
const MAX_RECALL_CAP = 50
/** The reply waits for recall, so a slow provider costs its half and no more. */
const SEMANTIC_TIMEOUT_MS = 3000

export interface RecalledMemory {
  id: string
  type: string
  content: string
  source: string
  sensitive: boolean
}

/** A scored semantic hit (K044 conflict check): cosine score 0..1. */
export interface ScoredRecalledMemory extends RecalledMemory {
  score: number
}

export interface MemoryRecallOptions {
  /** Overrides the instance `memory_recall_max` setting when given. */
  limit?: number
}

function toRecalled({ id, type, content, source, sensitive }: Memory): RecalledMemory {
  return { id, type, content, source, sensitive }
}

/**
 * Hybrid per-user recall (T201 VEC-03/07). A user whose memories all fit
 * in the limit gets them all, newest first. Otherwise the query is embedded and
 * searched exactly over the owner's vectors, and the same owner's
 * memories are full-text searched with 'simple' — both halves only ever
 * return confirmed rows (pending sensitive saves stay invisible until
 * K044's confirmation). Merge rule (deterministic): round-robin
 * interleave of the two ranked lists starting with the semantic half,
 * skipping duplicates — semantic rank leads, keyword-only hits still
 * surface early, and equal inputs always yield equal output. A missing
 * or failing embedding model degrades to keyword-only recall; the
 * caller (prompt assembly) treats any remaining failure as "no block"
 * so recall can never break a turn.
 */
@inject()
export default class MemoryRecallService {
  private semanticTimeoutMs = SEMANTIC_TIMEOUT_MS

  constructor(
    private embeddingService: EmbeddingService,
    private vectorStore: VectorStore,
    private memoryRepository: MemoryRepository,
    private instanceSettings: InstanceSettingStoreService
  ) {}

  /** Test seam: a shorter wait. */
  setSemanticTimeoutForTesting(timeoutMs: number): void {
    this.semanticTimeoutMs = timeoutMs
  }

  /**
   * The recall bound (K043-R6): missing, non-numeric, non-integer, or
   * negative `memory_recall_max` values fall back to the default 8;
   * values above the cap clamp to 50.
   */
  async recallMax(): Promise<number> {
    const row = await this.instanceSettings.read(MEMORY_RECALL_SETTING_KEY)
    const max = row?.value.max
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 0) {
      return DEFAULT_RECALL_MAX
    }
    return Math.min(max, MAX_RECALL_CAP)
  }

  async recall(
    userId: string,
    queryText: string,
    options: MemoryRecallOptions = {}
  ): Promise<RecalledMemory[]> {
    const query = queryText.trim()
    if (!query) {
      return []
    }
    const limit = options.limit ?? (await this.recallMax())
    if (limit <= 0) {
      return []
    }

    // When all of them fit there is nothing to choose, so no provider is asked.
    const all = await this.memoryRepository.listNewestConfirmedForUser(userId, limit + 1)
    if (all.length <= limit) {
      return all.map(toRecalled)
    }

    const [semantic, keyword] = await Promise.all([
      this.semanticHitsInTime(userId, query, limit),
      this.vectorStore.searchByKeyword({
        table: 'memory_embeddings',
        ownerId: userId,
        query,
        limit,
      }),
    ])

    const merged: string[] = []
    const seen = new Set<string>()
    const rounds = Math.max(semantic.length, keyword.length)
    for (let index = 0; index < rounds && merged.length < limit; index++) {
      for (const hit of [semantic[index], keyword[index]]) {
        if (hit && !seen.has(hit.recordId) && merged.length < limit) {
          seen.add(hit.recordId)
          merged.push(hit.recordId)
        }
      }
    }
    if (merged.length === 0) {
      return []
    }

    const memories = await this.memoryRepository.findConfirmedForUser(userId, merged)
    const byId = new Map(memories.map((memory) => [memory.id, memory]))
    return merged.flatMap((id) => {
      const memory = byId.get(id)
      return memory ? [toRecalled(memory)] : []
    })
  }

  /**
   * Scored semantic top hits for the K044 save policy's conflict
   * check (MEM-07): the same semantic half as {@link recall} but the
   * cosine scores survive. Semantic-only by design — the threshold
   * the policy compares against is a cosine bound, and the keyword
   * half's ts_rank is a different scale that must never be compared
   * to it. No embedding model means no scored hits (the policy then
   * sees no conflict and saves normally; keyword dedupe by content
   * hash still prevents exact repeats).
   */
  async recallScored(
    userId: string,
    queryText: string,
    options: MemoryRecallOptions = {}
  ): Promise<ScoredRecalledMemory[]> {
    const query = queryText.trim()
    if (!query) {
      return []
    }
    const limit = options.limit ?? 5
    if (limit <= 0) {
      return []
    }
    const semantic = await this.semanticHits(userId, query, limit)
    if (semantic.length === 0) {
      return []
    }
    const memories = await this.memoryRepository.findConfirmedForUser(
      userId,
      semantic.map((hit) => hit.recordId)
    )
    const byId = new Map(memories.map((memory) => [memory.id, memory]))
    return semantic.flatMap((hit) => {
      const memory = byId.get(hit.recordId)
      return memory ? [{ ...toRecalled(memory), score: hit.score }] : []
    })
  }

  private async semanticHitsInTime(userId: string, query: string, limit: number) {
    let timer: NodeJS.Timeout | undefined
    const tooLate = new Promise<[]>((resolve) => {
      timer = setTimeout(() => resolve([]), this.semanticTimeoutMs)
    })
    try {
      return await Promise.race([this.semanticHits(userId, query, limit), tooLate])
    } finally {
      clearTimeout(timer)
    }
  }

  private async semanticHits(
    userId: string,
    query: string,
    limit: number
  ): Promise<Array<{ recordId: string; score: number }>> {
    try {
      const embedded = await this.embeddingService.embedText(userId, query)
      return await this.vectorStore.searchByVector({
        table: 'memory_embeddings',
        ownerId: userId,
        vector: embedded.vector,
        model: embedded.model,
        limit,
      })
    } catch {
      // No embedding model (or the call failed): keyword-only recall.
      logger
        .use('app')
        .warn(
          { userId, reason: 'memory_semantic_recall_unavailable' },
          'Semantic memory recall unavailable; keyword recall still applies'
        )
      return []
    }
  }
}
