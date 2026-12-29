import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Goal from '#models/goal'
import type GoalCategory from '#models/goal_category'
import GoalRepository from '#repositories/tasks/goal_repository'
import GoalCategoryRepository from '#repositories/tasks/goal_category_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import GoalNotFoundException from '#exceptions/tasks/goal_not_found_exception'
import GoalCategoryNotFoundException from '#exceptions/tasks/goal_category_not_found_exception'
import GoalCategoryDisabledException from '#exceptions/tasks/goal_category_disabled_exception'
import InvalidGoalRequestException from '#exceptions/tasks/invalid_goal_request_exception'

export interface CreateGoalInput {
  /** Ready category (TSK-14): resolve by id (dashboard) or key (chat tool). */
  categoryId?: string
  categoryKey?: string
  title: string
  /** TSK-10 report interval text; defaults to weekly (`7 days`). */
  reportEvery?: string
}

export interface UpdateGoalCategoryInput {
  label?: Record<string, string>
  icon?: string
  sortOrder?: number
  enabled?: boolean
}

const REPORT_EVERY_PATTERN = /^\d+\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?)$/i

/**
 * Goals (K052, P012 TSK-01/10/14): creation always starts from a
 * ready category — unknown categories 404 and admin-disabled ones
 * refuse new goals (existing goals keep their category). Progress
 * is set explicitly (chat tool or dashboard) and every progress
 * report recomputes `next_report_at` on the DB clock (TSK-10).
 * `goals` has no soft delete in §6: archive/done are statuses, and
 * rows are never hard-deleted here.
 */
@inject()
export default class GoalService {
  constructor(
    private goals: GoalRepository,
    private categories: GoalCategoryRepository,
    private activity: ActivityService
  ) {}

  /** Enabled categories offered for new goals, in picker order. */
  async listEnabledCategories(): Promise<GoalCategory[]> {
    return this.categories.listEnabled()
  }

  /** Every category including disabled (admin page, K052 step 5). */
  async listAllCategories(): Promise<GoalCategory[]> {
    return this.categories.listAll()
  }

  /** Resolve a category the user may pick right now, or throw typed. */
  async resolveSelectableCategory(input: {
    categoryId?: string
    categoryKey?: string
  }): Promise<GoalCategory> {
    const category =
      input.categoryId !== undefined
        ? await this.categories.findById(input.categoryId)
        : input.categoryKey !== undefined
          ? await this.categories.findByKey(input.categoryKey)
          : null
    if (!category) {
      throw new GoalCategoryNotFoundException()
    }
    if (!category.enabled) {
      throw new GoalCategoryDisabledException()
    }
    return category
  }

  async createGoal(actor: Actor, input: CreateGoalInput): Promise<Goal> {
    const title = input.title?.trim()
    if (!title) {
      throw new InvalidGoalRequestException('Goal title is required.')
    }
    if (input.reportEvery !== undefined && !REPORT_EVERY_PATTERN.test(input.reportEvery.trim())) {
      throw new InvalidGoalRequestException('reportEvery must be an interval like "7 days".')
    }
    const category = await this.resolveSelectableCategory(input)
    return db.transaction(async (trx) => {
      const goal = await this.goals.create(
        {
          userId: actor.userId,
          categoryId: category.id,
          title,
          reportEvery: input.reportEvery?.trim(),
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'goal.created',
          decisionSource: actor.via === 'admin' ? 'instance_admin' : 'user',
          result: 'success',
          params: { goalId: goal.id, categoryKey: category.key },
        },
        trx
      )
      return goal
    })
  }

  /**
   * Tx-joining wipe of every goal of the owner (K046 everything
   * erasure, K054-R5): no activity here — the erasure writes its
   * single content-free line itself.
   */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.goals.deleteAllForUser(userId, trx)
  }

  /** The owner's goals in creation order (progress shown by the UI). */
  async listGoalsForUser(userId: string): Promise<Goal[]> {
    return this.goals.listForUser(userId)
  }

  /** One owned goal; foreign/unknown ids 404 (existence hiding). */
  async getForUser(userId: string, goalId: string): Promise<Goal> {
    const goal = await this.goals.findByIdForUser(userId, goalId)
    if (!goal) {
      throw new GoalNotFoundException()
    }
    return goal
  }

  /**
   * Non-throwing twin of {@link getForUser} (K069 spaces, OVR-24):
   * another module's ownership check reads null for foreign ids.
   */
  async findForUser(
    userId: string,
    goalId: string,
    trx?: TransactionClientContract
  ): Promise<Goal | null> {
    return this.goals.findByIdForUser(userId, goalId, trx)
  }

  /**
   * Explicit progress report (TSK-10 surface): percent 0..100, and
   * the next report is rescheduled from the DB clock. Reaching 100
   * marks the goal `done`; dropping below 100 reopens a done goal.
   * Archived goals stay archived.
   */
  async reportProgress(
    actor: Actor,
    goalId: string,
    percent: number,
    note?: string
  ): Promise<Goal> {
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      throw new InvalidGoalRequestException('Progress percent must be an integer in 0..100.')
    }
    return db.transaction(async (trx) => {
      const goal = await this.goals.findByIdForUser(actor.userId, goalId, trx)
      if (!goal) {
        throw new GoalNotFoundException()
      }
      const status = goal.status === 'archived' ? 'archived' : percent >= 100 ? 'done' : 'active'
      const updated =
        (await this.goals.update(
          actor.userId,
          goalId,
          { progressPercent: percent, status },
          trx
        )) ?? goal
      await this.goals.recomputeNextReportAt(actor.userId, goalId, trx)
      await this.activity.append(
        actor,
        {
          action: 'goal.progress_reported',
          decisionSource: 'user',
          result: 'success',
          params: {
            goalId,
            progressPercent: percent,
            ...(note ? { hasNote: true } : {}),
          },
        },
        trx
      )
      const fresh = await this.goals.findByIdForUser(actor.userId, goalId, trx)
      return fresh ?? updated
    })
  }

  /** The goal form's change: a new status wins over a progress number. */
  async updateGoal(
    actor: Actor,
    goalId: string,
    changes: { percent?: number; status?: 'active' | 'done' | 'archived' }
  ): Promise<Goal> {
    if (changes.status === 'archived') {
      return this.archiveGoal(actor, goalId)
    }
    if (changes.status === 'done') {
      return this.markDone(actor, goalId)
    }
    const goal = await this.getForUser(actor.userId, goalId)
    if (changes.percent === undefined && changes.status === undefined) {
      return goal
    }
    return this.reportProgress(actor, goalId, changes.percent ?? goal.progressPercent)
  }

  /** Archive a goal (keeps the row and its history; §6 has no deleted_at). */
  async archiveGoal(actor: Actor, goalId: string): Promise<Goal> {
    return this.setStatus(actor, goalId, 'archived', 'goal.archived')
  }

  /** Mark a goal done without forcing progress to 100 first. */
  async markDone(actor: Actor, goalId: string): Promise<Goal> {
    return this.setStatus(actor, goalId, 'done', 'goal.done')
  }

  private async setStatus(
    actor: Actor,
    goalId: string,
    status: 'done' | 'archived',
    action: 'goal.done' | 'goal.archived'
  ): Promise<Goal> {
    return db.transaction(async (trx) => {
      const goal = await this.goals.update(actor.userId, goalId, { status }, trx)
      if (!goal) {
        throw new GoalNotFoundException()
      }
      await this.activity.append(
        actor,
        {
          action,
          decisionSource: 'user',
          result: 'success',
          params: { goalId },
        },
        trx
      )
      return goal
    })
  }

  /**
   * Admin category edit (K052 step 5, TSK-14 admin-editable):
   * labels/icon/order/enabled. Disabling hides the category from
   * new-goal flows only; existing goals are untouched.
   */
  async updateCategory(
    actor: Actor,
    categoryId: string,
    patch: UpdateGoalCategoryInput
  ): Promise<GoalCategory> {
    return db.transaction(async (trx) => {
      const category = await this.categories.update(categoryId, patch, trx)
      if (!category) {
        throw new GoalCategoryNotFoundException()
      }
      await this.activity.append(
        actor,
        {
          action: 'goal_category.updated',
          decisionSource: 'instance_admin',
          result: 'success',
          params: { categoryId, categoryKey: category.key },
        },
        trx
      )
      return category
    })
  }
}
