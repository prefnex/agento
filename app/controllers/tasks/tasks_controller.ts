import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import TaskRunnerService from '#services/tasks/task_runner_service'
import TasksDashboardService from '#services/tasks/tasks_dashboard_service'
import ScheduleDashboardService from '#services/schedule/schedule_dashboard_service'
import TaskTransformer from '#transformers/tasks/task_transformer'
import GoalTransformer from '#transformers/tasks/goal_transformer'
import GoalCategoryTransformer from '#transformers/tasks/goal_category_transformer'
import ReminderTransformer from '#transformers/schedule/reminder_transformer'
import {
  createGoalValidator,
  reRequestApprovalValidator,
  updateGoalValidator,
} from '#validators/tasks/task_validators'

/**
 * Tasks & goals dashboard (K052, screens §3.6): running/waiting/done
 * task tabs with an inspector (plan checklist, timeline, linked
 * approvals, pause/resume/cancel) and the goals tab with
 * category-grouped progress cards. Goal creation starts from the
 * category picker (TSK-14). All writes are owner-scoped through the
 * planning/goal services; foreign ids 404.
 */
@inject()
export default class TasksController {
  constructor(
    private dashboard: TasksDashboardService,
    private goals: GoalService,
    private planning: TaskPlanningService,
    private runner: TaskRunnerService,
    private schedule: ScheduleDashboardService
  ) {}

  async index(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const [data, scheduleData] = await Promise.all([
      this.dashboard.getDashboard(user.id),
      this.schedule.getDashboard(user.id, ctx.i18n.locale),
    ])
    const taskMessages = pageMessages(ctx.i18n, 'tasks').pageMessages
    const scheduleMessages = pageMessages(ctx.i18n, 'schedule').pageMessages
    const requestedTab = ctx.request.input('tab')
    const initialTab =
      requestedTab === 'reminders' ||
      requestedTab === 'goals' ||
      requestedTab === 'waiting' ||
      requestedTab === 'done'
        ? requestedTab
        : 'running'
    return ctx.inertia.render('tasks/index', {
      tasks: data.tasks.map((task) => new TaskTransformer(task).toObject()),
      goals: data.goals.map((goal) => new GoalTransformer(goal).toObject()),
      categories: data.categories.map((category) =>
        new GoalCategoryTransformer(category).toObject()
      ),
      reminders: scheduleData.reminders.map((reminder) =>
        new ReminderTransformer(reminder).toObject()
      ),
      initialTab,
      pageMessages: { ...scheduleMessages, ...taskMessages },
    })
  }

  async storeGoal(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(createGoalValidator)
    await this.goals.createGoal(
      { userId: user.id, via: 'dashboard' },
      {
        categoryId: payload.categoryId,
        title: payload.title,
        reportEvery: payload.reportEvery,
      }
    )
    ctx.session.flash('success', ctx.i18n.t('tasks.goals.saved'))
    return ctx.response.redirect().back()
  }

  async updateGoal(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(updateGoalValidator)
    const actor = { userId: user.id, via: 'dashboard' as const }
    if (payload.status === 'archived') {
      await this.goals.archiveGoal(actor, ctx.params.id)
    } else if (payload.status === 'done') {
      await this.goals.markDone(actor, ctx.params.id)
    } else if (payload.percent !== undefined) {
      await this.goals.reportProgress(actor, ctx.params.id, payload.percent)
    } else if (payload.status === 'active') {
      const goal = await this.goals.getForUser(user.id, ctx.params.id)
      await this.goals.reportProgress(actor, ctx.params.id, goal.progressPercent)
    }
    ctx.session.flash('success', ctx.i18n.t('tasks.goals.saved'))
    return ctx.response.redirect().back()
  }

  async pause(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.planning.pauseTask({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('tasks.actions.saved'))
    return ctx.response.redirect().back()
  }

  async resume(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    // The dashboard resume button IS the plan confirmation (TSK-04).
    await this.planning.resumeTask({ userId: user.id, via: 'dashboard' }, ctx.params.id, {
      confirmPlan: true,
    })
    ctx.session.flash('success', ctx.i18n.t('tasks.actions.saved'))
    return ctx.response.redirect().back()
  }

  /**
   * TSK-11 "request it again": an expired approval's step gets a
   * fresh approval request from the dashboard inspector.
   */
  async requestApproval(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(reRequestApprovalValidator)
    await this.runner.reRequestApproval(
      { userId: user.id, via: 'dashboard' },
      ctx.params.id,
      payload.stepId
    )
    ctx.session.flash('success', ctx.i18n.t('tasks.actions.requestApprovalSaved'))
    return ctx.response.redirect().back()
  }

  async cancel(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.planning.cancelTask({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('tasks.actions.saved'))
    return ctx.response.redirect().back()
  }
}
