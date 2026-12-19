import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Goal, { type GoalStatus } from '#models/goal'

export interface NewGoalRecord {
  userId: string
  categoryId: string | null
  title: string
  reportEvery?: string
}

export interface GoalPatch {
  title?: string
  status?: GoalStatus
  progressPercent?: number
}

/**
 * Goals (K052, TSK-01/10/14): every query owner-scoped through the
 * model's `forUser` scope (IAM-12). `next_report_at` is always
 * recomputed from the DB clock (`now() + report_every`, SO-50
 * precedent) so a skewed app server cannot shift the schedule.
 */
export default class GoalRepository {
  async create(record: NewGoalRecord, trx: TransactionClientContract): Promise<Goal> {
    const goal = await Goal.create(
      {
        userId: record.userId,
        categoryId: record.categoryId,
        title: record.title,
        status: 'active',
        progressPercent: 0,
        reportEvery: record.reportEvery ?? '7 days',
        nextReportAt: null,
      },
      { client: trx }
    )
    await this.recomputeNextReportAt(record.userId, goal.id, trx)
    const fresh = await this.findByIdForUser(record.userId, goal.id, trx)
    return fresh ?? goal
  }

  /** DB-clock recompute of the TSK-10 report schedule. */
  async recomputeNextReportAt(
    userId: string,
    goalId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Goal.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', goalId)
      .update({ nextReportAt: db.raw('now() + report_every') })
    return updated > 0
  }

  findByIdForUser(
    userId: string,
    goalId: string,
    trx?: TransactionClientContract
  ): Promise<Goal | null> {
    return Goal.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', goalId)
      .first()
  }

  listForUser(userId: string, trx?: TransactionClientContract): Promise<Goal[]> {
    return Goal.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
  }

  /** Owner-scoped wipe for the K046 everything erasure (K054-R5). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await Goal.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }

  /** Active goals whose TSK-10 report is due (K053 roll-up sweep). */
  async listDueReports(now: DateTime, limit = 20): Promise<Goal[]> {
    return Goal.query()
      .where('status', 'active')
      .whereNotNull('nextReportAt')
      .where('nextReportAt', '<=', now.toJSDate())
      .orderBy('nextReportAt', 'asc')
      .limit(limit)
  }

  /** Merge-patch one goal; resolves the row or null (foreign/missing). */
  async update(
    userId: string,
    goalId: string,
    patch: GoalPatch,
    trx?: TransactionClientContract
  ): Promise<Goal | null> {
    const goal = await this.findByIdForUser(userId, goalId, trx)
    if (!goal) {
      return null
    }
    goal.merge(patch)
    if (trx) {
      goal.useTransaction(trx)
    }
    await goal.save()
    return goal
  }
}
