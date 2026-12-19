import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import VectorStore from '#contracts/vector_store'
import MemoryRepository from '#repositories/memory/memory_repository'
import type Memory from '#models/memory'
import type { MemorySource, MemoryType } from '#models/memory'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import EmbeddingService, { type EmbeddedText } from '#services/memory/embedding_service'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'

export interface MemoryResource {
  id: string
  type: string
  content: string
  sensitive: boolean
  source: string
  sourceMessageId: string | null
  sourceConnectionId: string | null
  confirmedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateMemoryInput {
  type: MemoryType
  content: string
  sensitive?: boolean
  source: MemorySource
  sourceMessageId?: string | null
  sourceConnectionId?: string | null
  /**
   * Dashboard/manual memories are confirmed immediately; K044 passes
   * false for pending sensitive saves awaiting user confirmation.
   */
  confirmed?: boolean
}

export interface ListSavedMemoriesOptions {
  type?: MemoryType | null
  search?: string | null
}

const VECTOR_TABLE = 'memory_embeddings' as const

function toResource(memory: Memory): MemoryResource {
  const iso = (value: DateTime): string => value.toISO() ?? value.toJSDate().toISOString()
  return {
    id: memory.id,
    type: memory.type,
    content: memory.content,
    sensitive: memory.sensitive,
    source: memory.source,
    sourceMessageId: memory.sourceMessageId,
    sourceConnectionId: memory.sourceConnectionId,
    confirmedAt: memory.confirmedAt?.toISO() ?? null,
    createdAt: iso(memory.createdAt),
    updatedAt: iso(memory.updatedAt),
  }
}

/**
 * The per-user typed memory store (P006 MEM-01..03/05/06, T201): every
 * write embeds through the gateway-backed {@link EmbeddingService}
 * BEFORE its transaction opens (no external call inside a transaction,
 * DAC-22), then memory row, vector row, and the content-free activity
 * entry land in the same transaction. A missing embedding model saves
 * the memory unembedded — the keyword half of recall still reaches it.
 * Correction is an in-place content update (MEM-06): the old text and
 * its vector are replaced atomically, never kept side by side.
 */
@inject()
export default class MemoryService {
  constructor(
    private memoryRepository: MemoryRepository,
    private embeddingService: EmbeddingService,
    private vectorStore: VectorStore,
    private activityService: ActivityService
  ) {}

  async create(actor: Actor, input: CreateMemoryInput): Promise<MemoryResource> {
    const embedded = await this.embeddingService.tryEmbedText(actor.userId, input.content)
    if (!embedded) {
      logger
        .use('app')
        .warn(
          { userId: actor.userId, reason: 'memory_embedding_unavailable' },
          'Memory saved without an embedding; keyword recall still applies'
        )
    }
    return db.transaction(async (trx) => this.insertMemory(actor, input, embedded, trx))
  }

  /**
   * Transaction-joining create (K045-R4): inserts the memory row, its
   * vector row, and the `memory.created` activity entry inside the
   * CALLER's transaction, through the exact same inner path as
   * {@link create} so the two can never drift. The caller computes
   * `embedded` BEFORE opening its transaction (no external call
   * inside a transaction, DAC-22) and passes it in; null/omitted
   * saves unembedded, exactly like a missing embedding model in
   * {@link create}.
   */
  async createInTransaction(
    actor: Actor,
    trx: TransactionClientContract,
    input: CreateMemoryInput,
    embedded: EmbeddedText | null = null
  ): Promise<MemoryResource> {
    return this.insertMemory(actor, input, embedded, trx)
  }

  /** The one insert path shared by create() and createInTransaction(). */
  private async insertMemory(
    actor: Actor,
    input: CreateMemoryInput,
    embedded: EmbeddedText | null,
    trx: TransactionClientContract
  ): Promise<MemoryResource> {
    const memory = await this.memoryRepository.create(
      {
        userId: actor.userId,
        type: input.type,
        content: input.content,
        sensitive: input.sensitive ?? false,
        source: input.source,
        sourceMessageId: input.sourceMessageId ?? null,
        sourceConnectionId: input.sourceConnectionId ?? null,
        confirmedAt: input.confirmed === false ? null : DateTime.now(),
      },
      trx
    )
    if (embedded) {
      await this.vectorStore.store(
        {
          table: VECTOR_TABLE,
          recordId: memory.id,
          ownerId: actor.userId,
          model: embedded.model,
          vector: embedded.vector,
        },
        trx
      )
    }
    await this.activityService.append(
      actor,
      {
        action: 'memory.created',
        service: 'memory',
        decisionSource: 'user',
        result: 'success',
        // Metadata only — memory content never enters activity params.
        params: { type: memory.type, source: memory.source },
      },
      trx
    )
    return toResource(memory)
  }

  /** One owned memory; foreign ids 404 (IAM-12). */
  async getForUser(userId: string, id: string): Promise<MemoryResource> {
    const memory = await this.memoryRepository.findForUser(userId, id)
    if (!memory) {
      throw new MemoryNotFoundException()
    }
    return toResource(memory)
  }

  /** The dashboard saved list: confirmed memories only, newest first. */
  async listSaved(
    userId: string,
    options: ListSavedMemoriesOptions = {}
  ): Promise<MemoryResource[]> {
    const memories = await this.memoryRepository.listForUser(userId, options)
    return memories.map(toResource)
  }

  /**
   * In-place correction (MEM-06): content replaced and re-embedded in
   * the same transaction; when no embedding model is available the old
   * vector is dropped with the old text so recall can never match the
   * replaced wording again.
   */
  async updateContent(actor: Actor, id: string, content: string): Promise<MemoryResource> {
    const existing = await this.memoryRepository.findForUser(actor.userId, id)
    if (!existing) {
      throw new MemoryNotFoundException()
    }
    const embedded = await this.embeddingService.tryEmbedText(actor.userId, content)
    return db.transaction(async (trx) => {
      const memory = await this.memoryRepository.updateContent(actor.userId, id, content, trx)
      if (!memory) {
        throw new MemoryNotFoundException()
      }
      if (embedded) {
        await this.vectorStore.store(
          {
            table: VECTOR_TABLE,
            recordId: memory.id,
            ownerId: actor.userId,
            model: embedded.model,
            vector: embedded.vector,
          },
          trx
        )
      } else {
        await this.vectorStore.deleteByRecord(VECTOR_TABLE, memory.id, trx)
      }
      await this.activityService.append(
        actor,
        {
          action: 'memory.corrected',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { type: memory.type, source: memory.source },
        },
        trx
      )
      return toResource(memory)
    })
  }

  /** Delete cascades the embedding in the same transaction (VEC-06). */
  async delete(actor: Actor, id: string): Promise<void> {
    await db.transaction(async (trx) => {
      const memory = await this.memoryRepository.findForUser(actor.userId, id, trx)
      if (!memory) {
        throw new MemoryNotFoundException()
      }
      await this.memoryRepository.deleteForUser(actor.userId, id, trx)
      await this.activityService.append(
        actor,
        {
          action: 'memory.deleted',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { type: memory.type, source: memory.source },
        },
        trx
      )
    })
  }
}
