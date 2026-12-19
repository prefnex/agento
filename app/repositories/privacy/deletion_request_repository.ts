import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import DeletionRequest from '#models/deletion_request'
import type { ErasureScope } from '#models/deletion_request'

function rawRows(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) {
    return result.filter(
      (entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object'
    )
  }
  if (result !== null && typeof result === 'object') {
    const rows = (result as { rows?: unknown }).rows
    if (Array.isArray(rows)) {
      return rows.filter(
        (entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object'
      )
    }
  }
  return []
}

export interface CreateDeletionRequestData {
  userId: string
  scope: ErasureScope
  /** Ids only — never content (FGT-06). */
  target: Record<string, unknown>
  status: 'pending' | 'applied' | 'purged'
  appliedAt: DateTime | null
  purgeBefore: DateTime | null
}

/**
 * Owns every `deletion_requests` query (K046, database.md §8): the
 * content-free proof rows of erasures. Rows are never edited except
 * the status transitions here — pending → applied in the erasing
 * transaction, applied → purged by the backup-expiry closer.
 */
export default class DeletionRequestRepository {
  create(
    data: CreateDeletionRequestData,
    trx?: TransactionClientContract
  ): Promise<DeletionRequest> {
    return DeletionRequest.create(
      {
        userId: data.userId,
        scope: data.scope,
        target: data.target,
        status: data.status,
        appliedAt: data.appliedAt,
        purgeBefore: data.purgeBefore,
      },
      { client: trx }
    )
  }

  /** Every proof row of the owner (K047 export: ids/counts/status). */
  async listForUser(userId: string): Promise<DeletionRequest[]> {
    return DeletionRequest.query()
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
      .exec()
  }

  findForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<DeletionRequest | null> {
    return DeletionRequest.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /**
   * Conditional pending → applied transition (DAC-33): only the
   * caller that flips the row executes the erasure; a racing confirm
   * sees 0 rows and reports the already-applied state instead of
   * double-erasing or double-logging. Timestamps are stamped by the
   * DATABASE clock (SO-50): `applied_at = now()`,
   * `purge_before = now() + interval '30 days'` (FGT-04).
   */
  async transitionToApplied(
    userId: string,
    id: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const rows = rawRows(
      await trx.rawQuery(
        `UPDATE deletion_requests
         SET status = 'applied', applied_at = now(),
             purge_before = now() + interval '30 days'
         WHERE id = ? AND user_id = ? AND status = 'pending'
         RETURNING id`,
        [id, userId]
      )
    )
    return rows.length === 1
  }

  /**
   * Stamp an already-applied row (immediate single-item erasure
   * creates the row applied): same DB-clock rule (SO-50).
   */
  async stampAppliedAt(userId: string, id: string, trx: TransactionClientContract): Promise<void> {
    await trx.rawQuery(
      `UPDATE deletion_requests
       SET applied_at = now(), purge_before = now() + interval '30 days'
       WHERE id = ? AND user_id = ?`,
      [id, userId]
    )
  }

  /**
   * Everything-scope completion marker (K046-R9): written once, in
   * the final chunk, only while still applied-marked and unstamped —
   * the expiry closer purges everything rows only with this marker,
   * so a crash mid-chunks leaves the row applied forever-visible.
   */
  async markEverythingCompleted(
    userId: string,
    id: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const rows = rawRows(
      await trx.rawQuery(
        `UPDATE deletion_requests
         SET target = target || jsonb_build_object('completedAt', now()::text)
         WHERE id = ? AND user_id = ? AND status = 'applied'
           AND target -> 'completedAt' IS NULL
         RETURNING id`,
        [id, userId]
      )
    )
    return rows.length === 1
  }

  /**
   * Stale pending previews (K046-R12): unconfirmed previews older
   * than the window are swept — nothing was erased behind them, so
   * no proof is owed. DB-clock predicate (SO-50).
   */
  async deleteStalePending(days: number, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await DeletionRequest.query({ client: trx })
      .where('status', 'pending')
      .whereRaw('created_at < now() - make_interval(days => ?)', [days])
      .delete()
    return deleted
  }

  /**
   * Persist refreshed id arrays onto the stored target (K046-R5/N2):
   * the conversation confirm-time union is written back inside the
   * erasing transaction so the proof row records exactly what was
   * erased. `target || jsonb` merges — existing keys (e.g. a
   * completedAt marker) are preserved untouched.
   */
  async mergeTargetIds(
    userId: string,
    id: string,
    ids: {
      memoryIds: string[]
      messageIds: string[]
      conversationIds: string[]
      fileIds: string[]
    },
    trx: TransactionClientContract
  ): Promise<void> {
    await trx.rawQuery(
      `UPDATE deletion_requests SET target = target || ?::jsonb WHERE id = ? AND user_id = ?`,
      [JSON.stringify(ids), id, userId]
    )
  }

  /**
   * Cancel a still-pending preview (K046): nothing was erased, so no
   * proof row is owed — the pending row is deleted outright. Applied
   * rows are never deletable here (the proof survives).
   */
  async deletePendingForUser(
    userId: string,
    id: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const [deleted] = await DeletionRequest.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .where('status', 'pending')
      .delete()
    return deleted > 0
  }

  /**
   * Applied requests past their FGT-04 deadline by the DB clock
   * (SO-50). Everything-scope rows additionally require the R9
   * completion marker — an incomplete everything erasure is never
   * silently closed as proven-purged.
   */
  findAppliedDueForPurge(
    limit: number,
    trx?: TransactionClientContract
  ): Promise<DeletionRequest[]> {
    return DeletionRequest.query({ client: trx })
      .where('status', 'applied')
      .whereNotNull('purge_before')
      .whereRaw('purge_before < now()')
      .whereRaw(`(scope <> 'everything' OR target -> 'completedAt' IS NOT NULL)`)
      .orderBy('purge_before', 'asc')
      .limit(limit)
      .exec()
  }

  /** Conditional applied → purged transition by the closer (DAC-33). */
  async transitionToPurged(
    userId: string,
    id: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await DeletionRequest.query({ client: trx })
      .where('id', id)
      .where('userId', userId)
      .where('status', 'applied')
      .update({ status: 'purged' })
    return updated > 0
  }
}
