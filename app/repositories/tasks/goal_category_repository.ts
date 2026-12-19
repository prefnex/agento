import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import GoalCategory from '#models/goal_category'

export interface NewGoalCategoryRecord {
  key: string
  label: Record<string, string>
  icon: string
  sortOrder: number
  enabled: boolean
}

export interface GoalCategoryPatch {
  label?: Record<string, string>
  icon?: string
  sortOrder?: number
  enabled?: boolean
}

/**
 * Goal categories (K052, TSK-14): instance-wide rows, admin-edited.
 * No owner scope — goals carry the user; categories are shared.
 */
export default class GoalCategoryRepository {
  listAll(trx?: TransactionClientContract): Promise<GoalCategory[]> {
    return GoalCategory.query({ client: trx }).orderBy('sortOrder', 'asc').orderBy('key', 'asc')
  }

  listEnabled(trx?: TransactionClientContract): Promise<GoalCategory[]> {
    return GoalCategory.query({ client: trx })
      .where('enabled', true)
      .orderBy('sortOrder', 'asc')
      .orderBy('key', 'asc')
  }

  findById(id: string, trx?: TransactionClientContract): Promise<GoalCategory | null> {
    return GoalCategory.query({ client: trx }).where('id', id).first()
  }

  findByKey(key: string, trx?: TransactionClientContract): Promise<GoalCategory | null> {
    return GoalCategory.query({ client: trx }).where('key', key).first()
  }

  create(record: NewGoalCategoryRecord, trx?: TransactionClientContract): Promise<GoalCategory> {
    return GoalCategory.create(record, { client: trx })
  }

  /** Merge-patch one category (admin edits); resolves the row or null. */
  async update(
    id: string,
    patch: GoalCategoryPatch,
    trx?: TransactionClientContract
  ): Promise<GoalCategory | null> {
    const category = await this.findById(id, trx)
    if (!category) {
      return null
    }
    category.merge(patch)
    if (trx) {
      category.useTransaction(trx)
    }
    await category.save()
    return category
  }
}
