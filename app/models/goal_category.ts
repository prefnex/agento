import { GoalCategorySchema } from '#database/schema'

/**
 * A ready goal category (TSK-14, K052): instance-wide rows the admin
 * edits (labels per locale, icon, order, enabled). NOT owner-scoped —
 * categories are shared; goals carry the user.
 */
export default class GoalCategory extends GoalCategorySchema {}
