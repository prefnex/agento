import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import VectorStore from '#contracts/vector_store'
import MemoryRepository from '#repositories/memory/memory_repository'
import type Memory from '#models/memory'
import type { MemorySource, MemoryType } from '#models/memory'
import ActivityService, {
  type ActivityAction,
  type ActivityDecisionSource,
} from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import EmbeddingService, { type EmbeddedText } from '#services/memory/embedding_service'
import UserRecipientService from '#services/account/user_recipient_service'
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
  /**
   * Activity action for this write (K044): the extraction save policy
   * stamps `memory.extracted_saved` (confirmed) or
   * `memory.pending_created` (pending) instead of the dashboard's
   * plain `memory.created`. Params stay content-free either way.
   */
  activityAction?: ActivityAction
  /**
   * Activity decision source (K044-R3): 'user' for dashboard/channel
   * writes; the extraction save policy stamps 'automatic' for its
   * extracted_saved / pending_created writes. Confirm/dismiss stay
   * 'user' — they are the user's own decision.
   */
  decisionSource?: ActivityDecisionSource
}

/** Parse a Telegram memory-confirm callback (`memory_confirm:yes:<id>`). */
export function parseMemoryConfirmCallbackData(
  callbackData: string | undefined | null
): { decision: 'yes' | 'no'; memoryId: string } | null {
  if (!callbackData) {
    return null
  }
  const match =
    /^memory_confirm:(yes|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
      callbackData.trim()
    )
  if (!match) {
    return null
  }
  return { decision: match[1].toLowerCase() as 'yes' | 'no', memoryId: match[2] }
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
    private activityService: ActivityService,
    private recipients: UserRecipientService
  ) {}

  private t(locale: string, key: string): string {
    return i18nManager.locale(locale).t(`memory.pending.${key}`)
  }

  private async callbackText(userId: string, key: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    return this.t(recipient?.locale ?? 'en', key)
  }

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
        action: input.activityAction ?? 'memory.created',
        service: 'memory',
        decisionSource: input.decisionSource ?? 'user',
        result: 'success',
        // Metadata only — memory content never enters activity params.
        params: { type: memory.type, source: memory.source, sensitive: memory.sensitive },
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

  /** Pending sensitive saves awaiting confirmation (K044), oldest first. */
  async listPending(userId: string): Promise<MemoryResource[]> {
    const memories = await this.memoryRepository.listPendingForUser(userId)
    return memories.map(toResource)
  }

  /**
   * Confirm a pending sensitive save (MEM-04, K044): `confirmed_at`
   * flips to now and the row becomes recallable via ONE conditional
   * UPDATE (K044-R4). The embedding vector is COMPUTED before the
   * transaction opens (DAC-22 — no external call inside) but only
   * STORED, with the activity entry, when this call actually won the
   * transition: a racing double-confirm or confirm+dismiss loser
   * writes no vector and no second activity row. Idempotent:
   * confirming an already-confirmed row returns it unchanged.
   */
  async confirmPending(actor: Actor, id: string): Promise<MemoryResource> {
    const existing = await this.memoryRepository.findForUser(actor.userId, id)
    if (!existing) {
      throw new MemoryNotFoundException()
    }
    if (existing.confirmedAt !== null) {
      return toResource(existing)
    }
    const embedded = await this.embeddingService.tryEmbedText(actor.userId, existing.content)
    return db.transaction(async (trx) => {
      const memory = await this.memoryRepository.confirmPendingForUser(
        actor.userId,
        id,
        DateTime.now(),
        trx
      )
      if (!memory) {
        // Lost a racing confirm/dismiss pair: re-read for the report.
        const current = await this.memoryRepository.findForUser(actor.userId, id, trx)
        if (!current) {
          throw new MemoryNotFoundException()
        }
        return toResource(current)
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
      }
      await this.activityService.append(
        actor,
        {
          action: 'memory.confirmed',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { type: memory.type, source: memory.source, sensitive: memory.sensitive },
        },
        trx
      )
      return toResource(memory)
    })
  }

  /**
   * Dismiss a pending sensitive save (MEM-04, K044): ONE conditional
   * DELETE (still-pending predicate, K044-R4) — the row and its
   * embedding cascade away only when this call wins the transition;
   * the activity entry rides the same win. Idempotent against an
   * already-confirmed row — a late "no" press must never delete a
   * memory the user already confirmed.
   */
  async dismissPending(actor: Actor, id: string): Promise<MemoryResource> {
    const existing = await this.memoryRepository.findForUser(actor.userId, id)
    if (!existing) {
      throw new MemoryNotFoundException()
    }
    if (existing.confirmedAt !== null) {
      return toResource(existing)
    }
    const snapshot = toResource(existing)
    await db.transaction(async (trx) => {
      const deleted = await this.memoryRepository.deletePendingForUser(actor.userId, id, trx)
      if (!deleted) {
        return
      }
      await this.activityService.append(
        actor,
        {
          action: 'memory.dismissed',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { type: snapshot.type, source: snapshot.source, sensitive: snapshot.sensitive },
        },
        trx
      )
    })
    return snapshot
  }

  /**
   * Telegram inline-button press (K044): `memory_confirm:yes:<id>` /
   * `:no:<id>` decide a pending save as the linked owner. Foreign or
   * unknown ids answer with the same "not available" text the K040
   * approval callbacks use (existence hiding) and never throw to the
   * inbound job. Returns the localized answer text for the callback.
   */
  async handleChannelCallback(input: {
    userId: string
    callbackData: string | undefined | null
  }): Promise<{ outcome: 'confirmed' | 'dismissed' | 'ignored'; text: string }> {
    const parsed = parseMemoryConfirmCallbackData(input.callbackData)
    if (!parsed) {
      return { outcome: 'ignored', text: await this.callbackText(input.userId, 'callbackIgnored') }
    }
    const actor: Actor = { userId: input.userId, via: 'channel' }
    try {
      if (parsed.decision === 'yes') {
        await this.confirmPending(actor, parsed.memoryId)
        return {
          outcome: 'confirmed',
          text: await this.callbackText(input.userId, 'callbackSaved'),
        }
      }
      await this.dismissPending(actor, parsed.memoryId)
      return {
        outcome: 'dismissed',
        text: await this.callbackText(input.userId, 'callbackDismissed'),
      }
    } catch (error) {
      if (error instanceof MemoryNotFoundException) {
        return {
          outcome: 'ignored',
          text: await this.callbackText(input.userId, 'callbackIgnored'),
        }
      }
      throw error
    }
  }

  /**
   * In-place correction (MEM-06): content replaced and re-embedded in
   * the same transaction; when no embedding model is available the old
   * vector is dropped with the old text so recall can never match the
   * replaced wording again.
   */
  async updateContent(
    actor: Actor,
    id: string,
    content: string,
    options: { activityAction?: ActivityAction; decisionSource?: ActivityDecisionSource } = {}
  ): Promise<MemoryResource> {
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
          action: options.activityAction ?? 'memory.corrected',
          service: 'memory',
          decisionSource: options.decisionSource ?? 'user',
          result: 'success',
          params: { type: memory.type, source: memory.source, sensitive: memory.sensitive },
        },
        trx
      )
      return toResource(memory)
    })
  }

  /** Every memory of the owner, confirmed or pending (K046 preview). */
  async listAllForUser(userId: string): Promise<MemoryResource[]> {
    const memories = await this.memoryRepository.listEveryForUser(userId)
    return memories.map(toResource)
  }

  /**
   * Derived siblings per memory (K046-R3, FGT-05): for every memory
   * learned from a source message, the OTHER memories (confirmed or
   * pending, any tab) learned from the same source. Keyed by memory
   * id; only memories with at least one sibling appear.
   */
  async derivedSiblingsByMemoryId(userId: string): Promise<Record<string, MemoryResource[]>> {
    const all = await this.memoryRepository.listEveryForUser(userId)
    const bySource = new Map<string, Memory[]>()
    for (const memory of all) {
      if (!memory.sourceMessageId) {
        continue
      }
      const group = bySource.get(memory.sourceMessageId) ?? []
      group.push(memory)
      bySource.set(memory.sourceMessageId, group)
    }
    const result: Record<string, MemoryResource[]> = {}
    for (const memory of all) {
      if (!memory.sourceMessageId) {
        continue
      }
      const siblings = (bySource.get(memory.sourceMessageId) ?? []).filter(
        (row) => row.id !== memory.id
      )
      if (siblings.length > 0) {
        result[memory.id] = siblings.map(toResource)
      }
    }
    return result
  }

  /** Memories learned from the given messages (K046 derived set, FGT-05). */
  async findBySourceMessageIds(
    userId: string,
    sourceMessageIds: string[]
  ): Promise<MemoryResource[]> {
    const memories = await this.memoryRepository.findBySourceMessageIdsForUser(
      userId,
      sourceMessageIds
    )
    return memories.map(toResource)
  }

  /** Memories learned from one connection (K062, INT-22 disconnect erase set). */
  async findBySourceConnectionId(
    userId: string,
    sourceConnectionId: string,
    trx?: TransactionClientContract
  ): Promise<MemoryResource[]> {
    const memories = await this.memoryRepository.findBySourceConnectionForUser(
      userId,
      sourceConnectionId,
      trx
    )
    return memories.map(toResource)
  }

  /**
   * Tx-joining bulk delete for the K046 erasure transaction (no
   * activity entry here — the erasure writes exactly one
   * content-free `privacy.erased` line itself). Embeddings cascade
   * in the same transaction (VEC-06).
   */
  async deleteManyInTransaction(
    userId: string,
    ids: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    return this.memoryRepository.deleteManyForUser(userId, ids, trx)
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
