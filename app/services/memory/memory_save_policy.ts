import { createHash } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import MemoryRepository from '#repositories/memory/memory_repository'
import { MEMORY_TYPES, type MemorySource, type MemoryType } from '#models/memory'
import type { Actor } from '#services/actor'
import ThemeService from '#services/appearance/theme_service'
import MemoryService, { type MemoryResource } from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import { scrubSecretText } from '#services/secrets/secret_patterns'

/**
 * Cosine bound for the MEM-07 same-subject conflict heuristic: a
 * scored semantic top hit at or above this similarity is treated as
 * the same subject as the candidate (when the types line up, or
 * either side is a commitment). 0.75 sits above "same topic words,
 * different fact" paraphrases that merely share vocabulary while
 * staying below the near-identical rewrites a genuine contradiction
 * of the same fact produces.
 */
export const MEMORY_CONFLICT_SIMILARITY_THRESHOLD = 0.75

/** One extracted memory proposal (MEM-03 type + MEM-04 sensitive flag). */
export interface MemoryCandidate {
  type: MemoryType
  content: string
  sensitive: boolean
  /**
   * The user explicitly instructed the save ("افتكر إن…" / "remember
   * that…"): the instruction itself is the consent, so it bypasses
   * both the sensitive hold and the auto-save-off gate (MEM-04/PRV-02).
   */
  explicit: boolean
}

export interface SaveCandidateOptions {
  source: MemorySource
  sourceMessageId?: string | null
  sourceConnectionId?: string | null
}

export type SaveCandidateOutcome =
  | 'saved'
  | 'pending'
  | 'updated'
  | 'confirmed_pending_duplicate'
  | 'skipped_duplicate'
  | 'skipped_empty'
  | 'dropped_credential'
  | 'dropped_auto_save_off'

export interface SaveCandidateResult {
  outcome: SaveCandidateOutcome
  memory: MemoryResource | null
}

/** Normalized content form for the dedupe hash: trim + collapse + casefold. */
export function normalizeMemoryContent(content: string): string {
  return content.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function memoryContentHash(content: string): string {
  return createHash('sha256').update(normalizeMemoryContent(content), 'utf8').digest('hex')
}

/**
 * The K044 save policy (P006 MEM-04/06/07, P011 PRV-02): every
 * candidate — chat extraction today, connector facts from R38 through
 * the same `source` parameter — passes credential scrubbing,
 * content-hash dedupe, the auto-save gate, the sensitive hold, and
 * the conflict check before any write, and every write goes through
 * {@link MemoryService} (embedding + content-free activity included).
 *
 * Pending results are returned, not asked about here: the caller
 * owns the confirmation surface (chat extraction appends the
 * `memory_confirm` card + Telegram buttons in the origin
 * conversation; connector tasks will surface theirs the same way).
 * Activity params stay `{type, source, sensitive}` — never content.
 */
@inject()
export default class MemorySavePolicy {
  constructor(
    private memories: MemoryService,
    private memoryRepository: MemoryRepository,
    private recall: MemoryRecallService,
    private theme: ThemeService
  ) {}

  async saveCandidates(
    actor: Actor,
    candidates: readonly MemoryCandidate[],
    options: SaveCandidateOptions
  ): Promise<SaveCandidateResult[]> {
    const results: SaveCandidateResult[] = []
    for (const candidate of candidates) {
      results.push(await this.saveCandidate(actor, candidate, options))
    }
    return results
  }

  async saveCandidate(
    actor: Actor,
    candidate: MemoryCandidate,
    options: SaveCandidateOptions
  ): Promise<SaveCandidateResult> {
    const content = candidate.content.trim()
    if (!content || !(MEMORY_TYPES as readonly string[]).includes(candidate.type)) {
      return { outcome: 'skipped_empty', memory: null }
    }

    // K041 scrub (SCR-05/06): a candidate carrying credential-shaped
    // text is dropped whole — never stored partially redacted, which
    // would still leak the surrounding secret's shape into memory.
    if (scrubSecretText(candidate.content) !== candidate.content) {
      logger.use('app').warn(
        {
          userId: actor.userId,
          reason: 'memory_candidate_credential_dropped',
          type: candidate.type,
        },
        'Memory candidate dropped: credential-shaped content'
      )
      return { outcome: 'dropped_credential', memory: null }
    }

    // Exact-duplicate dedupe within the user, confirmed or pending
    // (K044-R8): a duplicate of a CONFIRMED row is skipped, but an
    // EXPLICIT candidate duplicating a PENDING row carries the
    // user's consent in the instruction itself — confirm that pending
    // row instead of skipping (the memory.confirmPending activity is
    // the user's decision, stamped 'user' there, not 'automatic').
    const hash = memoryContentHash(content)
    const existing = await this.memoryRepository.listEveryForUser(actor.userId)
    const duplicate = existing.find((memory) => memoryContentHash(memory.content) === hash)
    if (duplicate) {
      if (candidate.explicit && duplicate.confirmedAt === null) {
        const confirmed = await this.memories.confirmPending(actor, duplicate.id)
        return { outcome: 'confirmed_pending_duplicate', memory: confirmed }
      }
      return { outcome: 'skipped_duplicate', memory: null }
    }

    // PRV-02 auto-save gate: explicit remember instructions still save.
    if (!candidate.explicit && !(await this.theme.isAutoMemoryEnabled(actor.userId))) {
      logger.use('app').warn(
        {
          userId: actor.userId,
          reason: 'memory_auto_save_off',
          type: candidate.type,
          source: options.source,
        },
        'Memory candidate dropped: auto-save is off'
      )
      return { outcome: 'dropped_auto_save_off', memory: null }
    }

    // MEM-04 sensitive hold: never silent, never recalled until confirmed.
    if (candidate.sensitive && !candidate.explicit) {
      return {
        outcome: 'pending',
        memory: await this.createPending(actor, candidate, content, options),
      }
    }

    // MEM-07 conflict check against confirmed memories (recall never
    // returns pending rows, so a pending twin cannot "conflict").
    const hits = await this.recall.recallScored(actor.userId, content, { limit: 5 })
    const top = hits[0]
    const isConflict =
      top !== undefined &&
      top.score >= MEMORY_CONFLICT_SIMILARITY_THRESHOLD &&
      (top.type === candidate.type || candidate.type === 'commitment' || top.type === 'commitment')

    if (isConflict) {
      const important =
        candidate.type === 'commitment' ||
        top.type === 'commitment' ||
        candidate.sensitive ||
        top.sensitive
      const connectorOverChat = options.source === 'connector' && top.source === 'chat'
      if (important || connectorOverChat) {
        return {
          outcome: 'pending',
          memory: await this.createPending(actor, candidate, content, options),
        }
      }
      const updated = await this.memories.updateContent(actor, top.id, content, {
        activityAction: 'memory.conflict_updated',
        decisionSource: 'automatic',
      })
      return { outcome: 'updated', memory: updated }
    }

    const saved = await this.memories.create(actor, {
      type: candidate.type,
      content,
      sensitive: candidate.sensitive,
      source: options.source,
      sourceMessageId: options.sourceMessageId ?? null,
      sourceConnectionId: options.sourceConnectionId ?? null,
      activityAction: 'memory.extracted_saved',
      decisionSource: 'automatic',
    })
    return { outcome: 'saved', memory: saved }
  }

  private async createPending(
    actor: Actor,
    candidate: MemoryCandidate,
    content: string,
    options: SaveCandidateOptions
  ): Promise<MemoryResource> {
    return this.memories.create(actor, {
      type: candidate.type,
      content,
      sensitive: candidate.sensitive,
      source: options.source,
      sourceMessageId: options.sourceMessageId ?? null,
      sourceConnectionId: options.sourceConnectionId ?? null,
      confirmed: false,
      activityAction: 'memory.pending_created',
      decisionSource: 'automatic',
    })
  }
}
