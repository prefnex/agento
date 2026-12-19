import { BaseTransformer } from '@adonisjs/core/transformers'

/** Plain category row produced by the tasks read side (K052). */
export interface GoalCategoryResource {
  id: string
  key: string
  label: Record<string, string>
  icon: string
  sortOrder: number
  enabled: boolean
}

export type GoalCategoryData = GoalCategoryResource

/** One category — picker option (enabled) or admin row (all). */
export default class GoalCategoryTransformer extends BaseTransformer<GoalCategoryResource> {
  toObject(): GoalCategoryData {
    return { ...this.resource }
  }
}
