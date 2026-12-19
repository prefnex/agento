import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AssistantIdea, { type AssistantIdeaStatus } from '#models/assistant_idea'

export interface NewIdeaRecord {
  userId: string
  category: string
  title: string
  body: string
  proposedAction: Record<string, unknown>
  dedupeHash: Buffer
  expiresAt: DateTime
}

export interface IdeaPatch {
  status?: AssistantIdeaStatus
  snoozedUntil?: DateTime | null
  startedTaskId?: string | null
  startedGoalId?: string | null
}

/**
 * Assistant ideas (K054, TSK-13): every query owner-scoped through
 * the model's `forUser` scope (IAM-12). Status flips are conditional
 * updates keyed on the expected old state (DAC-33) so racing
 * start/dismiss/snooze clicks resolve to exactly one winner.
 */
export default class AssistantIdeaRepository {
  create(record: NewIdeaRecord, trx: TransactionClientContract): Promise<AssistantIdea> {
    return AssistantIdea.create(
      {
        userId: record.userId,
        category: record.category,
        title: record.title,
        body: record.body,
        proposedAction: record.proposedAction,
        status: 'suggested',
        snoozedUntil: null,
        startedTaskId: null,
        startedGoalId: null,
        dedupeHash: record.dedupeHash,
        expiresAt: record.expiresAt,
      },
      { client: trx }
    )
  }

  findByIdForUser(
    userId: string,
    ideaId: string,
    trx?: TransactionClientContract
  ): Promise<AssistantIdea | null> {
    return AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', ideaId)
      .first()
  }

  /**
   * Ideas visible on the page right now (K054): fresh suggestions
   * plus snoozed rows whose `snoozed_until` has passed, minus
   * anything past `expires_at`. Newest first (§12 index order).
   */
  listOpenForUser(
    userId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<AssistantIdea[]> {
    return AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where((query) => {
        query.where('status', 'suggested').orWhere((inner) => {
          inner.where('status', 'snoozed').where('snoozed_until', '<=', now.toJSDate())
        })
      })
      .where('expires_at', '>', now.toJSDate())
      .orderBy('created_at', 'desc')
      .exec()
  }

  /** Open-idea count for the rail badge (K054 delivery step 4). */
  async countOpenForUser(
    userId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<number> {
    const row = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where((query) => {
        query.where('status', 'suggested').orWhere((inner) => {
          inner.where('status', 'snoozed').where('snoozed_until', '<=', now.toJSDate())
        })
      })
      .where('expires_at', '>', now.toJSDate())
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /**
   * Every dedupe hash the user already carries in the given states
   * (K054 negative memory): a matching hash means the proposal
   * already exists or was already resolved, so it is never
   * re-proposed.
   */
  async listHashesForUser(
    userId: string,
    statuses: readonly AssistantIdeaStatus[],
    trx?: TransactionClientContract
  ): Promise<Buffer[]> {
    const rows = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('status', [...statuses])
      .select('dedupe_hash')
      .exec()
    return rows.map((row) =>
      Buffer.isBuffer(row.dedupeHash) ? row.dedupeHash : Buffer.from(row.dedupeHash as string)
    )
  }

  /** Titles of already-resolved ideas, newest first (generation negative context). */
  listResolvedForUser(
    userId: string,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<AssistantIdea[]> {
    return AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('status', ['dismissed', 'started'])
      .orderBy('created_at', 'desc')
      .limit(limit)
      .exec()
  }

  /**
   * Conditional status transition (DAC-33): the UPDATE only lands
   * while the row is still in one of `fromStatuses`. Returns the
   * fresh row when this call won the transition, else null.
   */
  async transition(
    userId: string,
    ideaId: string,
    fromStatuses: readonly AssistantIdeaStatus[],
    patch: IdeaPatch,
    trx: TransactionClientContract,
    options?: { requireStartedLinksNull?: boolean }
  ): Promise<AssistantIdea | null> {
    const query = AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', ideaId)
      .whereIn('status', [...fromStatuses])
    if (options?.requireStartedLinksNull) {
      query.whereNull('started_task_id').whereNull('started_goal_id')
    }
    const [updated] = await query.update(patch)
    if (updated === 0) {
      return null
    }
    return this.findByIdForUser(userId, ideaId, trx)
  }

  /**
   * Writes the started links on a row the caller already claimed
   * as `started` (K054-R2 claim-first start): conditional on the
   * claimed state so a racing revert cannot be overwritten.
   */
  async setStartedLinks(
    userId: string,
    ideaId: string,
    patch: { startedTaskId?: string | null; startedGoalId?: string | null },
    trx: TransactionClientContract
  ): Promise<AssistantIdea | null> {
    const [updated] = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', ideaId)
      .where('status', 'started')
      .update(patch)
    if (updated === 0) {
      return null
    }
    return this.findByIdForUser(userId, ideaId, trx)
  }

  /** Owner-scoped wipe for the K046 everything erasure (K054-R5). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }

  /** Expire overdue open ideas for one user (K054 sweep). */
  async expireDueForUser(
    userId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<number> {
    const [updated] = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('status', ['suggested', 'snoozed'])
      .where('expires_at', '<=', now.toJSDate())
      .update({ status: 'expired' })
    return updated
  }

  /** Flip due snoozes back to suggested for one user (K054 sweep). */
  async unsnoozeDueForUser(
    userId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<number> {
    const [updated] = await AssistantIdea.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('status', 'snoozed')
      .where('snoozed_until', '<=', now.toJSDate())
      .update({ status: 'suggested', snoozedUntil: null })
    return updated
  }

  /** Expire every overdue open idea (daily sweep, K054). */
  async expireDueAll(now: DateTime, trx?: TransactionClientContract): Promise<number> {
    const [updated] = await AssistantIdea.query({ client: trx })
      .whereIn('status', ['suggested', 'snoozed'])
      .where('expires_at', '<=', now.toJSDate())
      .update({ status: 'expired' })
    return updated
  }

  /** Flip every due snooze back to suggested (daily sweep, K054). */
  async unsnoozeDueAll(now: DateTime, trx?: TransactionClientContract): Promise<number> {
    const [updated] = await AssistantIdea.query({ client: trx })
      .where('status', 'snoozed')
      .where('snoozed_until', '<=', now.toJSDate())
      .update({ status: 'suggested', snoozedUntil: null })
    return updated
  }
}
