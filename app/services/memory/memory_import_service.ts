import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { DateTime } from 'luxon'
import AiGateway from '#contracts/ai_gateway'
import MemoryImportRepository from '#repositories/memory/memory_import_repository'
import { MEMORY_TYPES, type MemoryType } from '#models/memory'
import type { MemoryImportCandidate } from '#models/memory_import'
import MemoryImportNotFoundException from '#exceptions/memory/memory_import_not_found_exception'
import MemoryImportClassificationException from '#exceptions/memory/memory_import_classification_exception'
import MemoryImportTooLargeException from '#exceptions/memory/memory_import_too_large_exception'
import MemoryImportEmptySelectionException from '#exceptions/memory/memory_import_empty_selection_exception'
import ActivityService from '#services/activity/activity_service'
import EmbeddingService from '#services/memory/embedding_service'
import MemoryService from '#services/memory/memory_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import { scrubSecretText } from '#services/secrets/secret_patterns'
import type { Actor } from '#services/actor'

/** Instance setting holding the paste cap (jsonb `{max}`). */
export const MEMORY_IMPORT_MAX_CHARS_SETTING_KEY = 'memory_import_max_chars'
const DEFAULT_MAX_PASTE_CHARS = 20000
const MAX_PASTE_CHARS_CAP = 200000

/** Bounds on classifier output, applied before anything persists. */
const MAX_CANDIDATES = 100
const MAX_CANDIDATE_CONTENT_CHARS = 2000

const CLASSIFICATION_SYSTEM_PROMPT = [
  'You extract personal memories about the user from text another AI assistant wrote about them.',
  'Return ONLY a JSON array — no prose, no markdown fences. Each element is one candidate:',
  '{"type": string, "content": string, "sensitive": boolean}.',
  `type is exactly one of: ${MEMORY_TYPES.join(', ')}.`,
  '"preference" = likes/dislikes and how they like things done; "fact" = durable facts about the user;',
  '"commitment" = appointments, promises, deadlines; "person" = a person in the user\'s life.',
  'content is one short, self-contained statement in the SAME language as the source text.',
  'sensitive is true when the candidate concerns health, religion, money/finances, or identifying data;',
  'otherwise false. Include every distinct fact the text states about the user; invent nothing.',
].join('\n')

export interface MemoryImportResource {
  id: string
  status: string
  savedCount: number
  expiresAt: string
  candidates: Array<MemoryImportCandidate & { index: number }>
}

function toResource(row: {
  id: string
  status: string
  savedCount: number
  expiresAt: DateTime
  candidates: MemoryImportCandidate[]
}): MemoryImportResource {
  return {
    id: row.id,
    status: row.status,
    savedCount: row.savedCount,
    expiresAt: row.expiresAt.toISO() ?? row.expiresAt.toJSDate().toISOString(),
    candidates: (Array.isArray(row.candidates) ? row.candidates : []).map((candidate, index) => ({
      index,
      type: candidate.type,
      content: candidate.content,
      sensitive: candidate.sensitive,
    })),
  }
}

/**
 * Memory import from another AI (P006 MEM-09, K045): the user pastes
 * the other AI's answer; it is classified IN-MEMORY through the K037
 * gateway (scrubbed first, K041) and only the structured typed
 * candidates persist — the raw paste is dropped as soon as the parse
 * returns and is never logged or stored. The user then selects a
 * subset; the selection is the MEM-04 consent for imports, and the
 * selected candidates are saved as confirmed `source = import`
 * memories in ONE transaction that also wipes the candidates payload.
 * Unselected candidates are nowhere once the import is saved or
 * cancelled, and the row itself is swept at the 24h expiry either way.
 */
@inject()
export default class MemoryImportService {
  constructor(
    private gateway: AiGateway,
    private importRepository: MemoryImportRepository,
    private memoryService: MemoryService,
    private embeddingService: EmbeddingService,
    private activityService: ActivityService,
    private instanceSettings: InstanceSettingStoreService
  ) {}

  /**
   * The paste cap (instance setting `memory_import_max_chars`, jsonb
   * `{max}`): missing/invalid values fall back to the default 20000;
   * values above the sanity cap clamp to it. The controller builds
   * its Vine validator from this so oversize pastes 422 before any
   * classification call is paid for.
   */
  async maxPasteChars(): Promise<number> {
    const row = await this.instanceSettings.read(MEMORY_IMPORT_MAX_CHARS_SETTING_KEY)
    const max = row?.value.max
    if (typeof max !== 'number' || !Number.isInteger(max) || max <= 0) {
      return DEFAULT_MAX_PASTE_CHARS
    }
    return Math.min(max, MAX_PASTE_CHARS_CAP)
  }

  /**
   * Classify a paste into typed candidates and persist ONLY those.
   * The gateway call happens before any transaction opens (DAC-22);
   * the raw text exists only in this frame and is dropped on return.
   */
  async createFromPaste(
    actor: Actor,
    rawText: string,
    locale: string
  ): Promise<MemoryImportResource> {
    const maxChars = await this.maxPasteChars()
    if (rawText.length > maxChars) {
      throw new MemoryImportTooLargeException()
    }
    // P009/Q3 (K045): scrub BEFORE classification — a pasted credential
    // must never reach the provider call's logs or the persisted
    // candidates. The K041 scrubber is the backstop; the raw paste is
    // processed in-memory only and dropped right after the parse.
    const scrubbed = scrubSecretText(rawText)
    const result = await this.gateway.generateText({
      userId: actor.userId,
      messages: [
        {
          role: 'system',
          content: `${CLASSIFICATION_SYSTEM_PROMPT}\nThe user's locale is "${locale}"; keep candidate content in the source text's language.`,
        },
        { role: 'user', content: scrubbed },
      ],
    })
    const candidates = parseCandidates(result.text)
    if (candidates.length === 0) {
      throw new MemoryImportClassificationException()
    }
    return db.transaction(async (trx) => {
      // expires_at is computed by the DATABASE clock in the INSERT
      // (now() + 24h, K045-R2/SO-50) — never by DateTime.now() here.
      const row = await this.importRepository.create(
        {
          userId: actor.userId,
          candidates,
          status: 'review',
          savedCount: 0,
        },
        trx
      )
      await this.activityService.append(
        actor,
        {
          action: 'memory_import.created',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          // Counts only — never candidate content, never the paste.
          params: { candidates: candidates.length },
        },
        trx
      )
      return toResource(row)
    })
  }

  /**
   * The review payload for an in-review, unexpired import (owner
   * only). Unexpired is judged on the DB clock (K045-R2/SO-50) inside
   * the repository predicate — no app-clock comparison here.
   */
  async getForReview(userId: string, importId: string): Promise<MemoryImportResource> {
    const row = await this.importRepository.findReviewableForUser(userId, importId)
    if (!row) {
      throw new MemoryImportNotFoundException()
    }
    return toResource(row)
  }

  /**
   * Save the selected candidates as confirmed `source = import`
   * memories in ONE transaction (K045-R4/R6): the transaction opens
   * with the single-winner conditional UPDATE claim
   * (review→saved, DB-clock unexpired, candidates wiped — a concurrent
   * loser matches zero rows and gets the existence-hiding NotFound
   * before inserting anything), then each selected candidate inserts
   * through `MemoryService.createInTransaction` — the same inner path
   * as `create`, producing the per-memory `memory.created` audit rows
   * ({type, source} only) — and the aggregate `memory_import.saved`
   * lands last, all in the same commit. Embeddings are pre-computed
   * BEFORE the transaction opens (DAC-22). Sensitive candidates save
   * only when their index is explicitly in the selection — the
   * selection IS the MEM-04 consent for imports.
   */
  async saveSelected(
    actor: Actor,
    importId: string,
    candidateIndexes: number[]
  ): Promise<MemoryImportResource> {
    const existing = await this.importRepository.findReviewableForUser(actor.userId, importId)
    if (!existing) {
      throw new MemoryImportNotFoundException()
    }
    const all = Array.isArray(existing.candidates) ? existing.candidates : []
    const selected = [...new Set(candidateIndexes)]
      .filter((index) => Number.isInteger(index) && index >= 0 && index < all.length)
      .map((index) => all[index])
    // N3: an empty effective selection (no indexes, or all out of
    // range) fails BEFORE the claim — the import stays in review with
    // its candidates intact instead of being finalized as saved-0.
    if (selected.length === 0) {
      throw new MemoryImportEmptySelectionException()
    }

    // Embeddings are computed BEFORE the transaction opens (no
    // external call inside a transaction, DAC-22); a missing embedding
    // model saves the memory unembedded, keyword recall still applies.
    const embedded = await Promise.all(
      selected.map((candidate) =>
        this.embeddingService.tryEmbedText(actor.userId, candidate.content)
      )
    )

    return db.transaction(async (trx) => {
      // Claim FIRST (K045-R6): exactly one concurrent save flips the
      // row; the loser re-evaluates status='review' after the winner
      // commits, matches nothing, and 404s with nothing inserted.
      const claimed = await this.importRepository.claimForSave(
        actor.userId,
        importId,
        selected.length,
        trx
      )
      if (!claimed) {
        throw new MemoryImportNotFoundException()
      }
      for (const [i, candidate] of selected.entries()) {
        await this.memoryService.createInTransaction(
          actor,
          trx,
          {
            type: candidate.type,
            content: candidate.content,
            sensitive: candidate.sensitive,
            source: 'import',
            // Selection is the consent (MEM-09/MEM-04): saved confirmed.
            confirmed: true,
          },
          embedded[i] ?? null
        )
      }
      await this.activityService.append(
        actor,
        {
          action: 'memory_import.saved',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { savedCount: selected.length },
        },
        trx
      )
      const saved = await this.importRepository.findForUser(actor.userId, importId, trx)
      if (!saved) {
        throw new MemoryImportNotFoundException()
      }
      return toResource(saved)
    })
  }

  /** Cancel an in-review import: candidates wiped, nothing saved. */
  async cancel(actor: Actor, importId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const row = await this.importRepository.findForUser(actor.userId, importId, trx)
      if (!row || row.status !== 'review') {
        throw new MemoryImportNotFoundException()
      }
      const marked = await this.importRepository.markCancelled(actor.userId, importId, trx)
      if (!marked) {
        throw new MemoryImportNotFoundException()
      }
      await this.activityService.append(
        actor,
        {
          action: 'memory_import.cancelled',
          service: 'memory',
          decisionSource: 'user',
          result: 'success',
          params: { savedCount: row.savedCount },
        },
        trx
      )
    })
  }

  /** Hourly sweeper (maintenance queue): expired rows are deleted whole (DB clock, K045-R2). */
  /**
   * K047 export: every import row of the owner incl. candidates
   * (the user's own pasted data, classified). Saved/cancelled rows
   * have their candidates wiped server-side already.
   */
  async listImportsForUser(userId: string) {
    const rows = await this.importRepository.listForUser(userId)
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      savedCount: row.savedCount,
      candidates: Array.isArray(row.candidates) ? row.candidates : [],
      expiresAt: row.expiresAt?.toISO() ?? null,
      createdAt: row.createdAt?.toISO() ?? null,
    }))
  }

  /** Owner import count (K046 everything preview). */
  async countImportsForUser(userId: string): Promise<number> {
    return this.importRepository.countForUser(userId)
  }

  /** Tx-joining wipe of every import row of the owner (K046 everything). */
  async deleteAllImportsInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.importRepository.deleteAllForUser(userId, trx)
  }

  async sweepExpiredImports(): Promise<number> {
    const deleted = await this.importRepository.deleteExpired()
    if (deleted > 0) {
      logger.use('app').info({ deletedImports: deleted }, 'Expired memory imports swept')
    }
    return deleted
  }
}

/**
 * Strict-ish parse of the classifier reply: a JSON array of
 * `{type, content, sensitive}` (markdown fences tolerated). Entries
 * with an unknown MEM-03 type or empty content are dropped, and an
 * oversize (>2000 chars) candidate is DROPPED entirely, never sliced
 * (K045-Q2, aligning K044). Content is trimmed and scrubbed (K041
 * backstop). `sensitive` fails SAFE (K045-R1, the K044-R10 semantics):
 * anything that is not the literal `false` — `"true"`, `"yes"`, `1`,
 * `null`, or an absent field — means sensitive, so a malformed
 * classifier reply can never smuggle a sensitive item into the
 * pre-checked set (the review page pre-selects only non-sensitive
 * candidates). Returns [] when nothing usable remains — the caller
 * fails cleanly with no row persisted.
 */
function parseCandidates(text: string): MemoryImportCandidate[] {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('[')
    const end = cleaned.lastIndexOf(']')
    if (start === -1 || end <= start) {
      return []
    }
    try {
      parsed = JSON.parse(cleaned.slice(start, end + 1))
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) {
    return []
  }
  const candidates: MemoryImportCandidate[] = []
  for (const entry of parsed) {
    if (candidates.length >= MAX_CANDIDATES) {
      break
    }
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const { type, content, sensitive } = entry as Record<string, unknown>
    if (typeof type !== 'string' || !(MEMORY_TYPES as readonly string[]).includes(type)) {
      continue
    }
    if (typeof content !== 'string') {
      continue
    }
    const trimmed = scrubSecretText(content).trim()
    if (!trimmed || trimmed.length > MAX_CANDIDATE_CONTENT_CHARS) {
      continue
    }
    candidates.push({
      type: type as MemoryType,
      content: trimmed,
      sensitive: sensitive !== false,
    })
  }
  return candidates
}
