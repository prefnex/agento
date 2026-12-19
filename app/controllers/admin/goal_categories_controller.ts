import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import GoalService, { type UpdateGoalCategoryInput } from '#services/tasks/goal_service'
import TasksDashboardService from '#services/tasks/tasks_dashboard_service'
import GoalCategoryTransformer from '#transformers/tasks/goal_category_transformer'
import { updateGoalCategoryValidator } from '#validators/tasks/task_validators'
import GoalCategoryNotFoundException from '#exceptions/tasks/goal_category_not_found_exception'

/**
 * Admin → Goal categories (K052, TSK-14 admin-editable): enable/
 * disable, reorder and per-locale labels for the ready goal
 * categories. Disabling hides a category from new-goal flows only;
 * existing goals keep theirs. Instance-admin only via the
 * `middleware.admin()` route gate.
 */
@inject()
export default class GoalCategoriesController {
  constructor(
    private goals: GoalService,
    private dashboard: TasksDashboardService,
    private adminExtensions: AdminExtensions
  ) {}

  private actor(ctx: HttpContext) {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
  }

  async show(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const categories = await this.dashboard.listAllCategoryResources()
    const pages = await this.adminExtensions.pages(actor)
    return ctx.inertia.render('admin/goal_categories', {
      ...pageMessages(ctx.i18n, 'admin'),
      categories: categories.map((category) => new GoalCategoryTransformer(category).toObject()),
      extensionPages: pages.map((page) => ({ ...page })),
    })
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(updateGoalCategoryValidator)
    const patch: UpdateGoalCategoryInput = {}
    if (payload.labelAr !== undefined || payload.labelEn !== undefined) {
      const all = await this.goals.listAllCategories()
      const current = all.find((category) => category.id === ctx.params.id)
      if (!current) {
        throw new GoalCategoryNotFoundException()
      }
      const label =
        typeof current.label === 'object' && current.label !== null && !Array.isArray(current.label)
          ? (current.label as Record<string, unknown>)
          : {}
      patch.label = {
        ar: payload.labelAr ?? (typeof label.ar === 'string' ? label.ar : current.key),
        en: payload.labelEn ?? (typeof label.en === 'string' ? label.en : current.key),
      }
    }
    if (payload.icon !== undefined) {
      patch.icon = payload.icon
    }
    if (payload.sortOrder !== undefined) {
      patch.sortOrder = payload.sortOrder
    }
    if (payload.enabled !== undefined) {
      patch.enabled = payload.enabled
    }
    await this.goals.updateCategory(this.actor(ctx), ctx.params.id, patch)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }
}
