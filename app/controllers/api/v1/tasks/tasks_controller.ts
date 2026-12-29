import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import TaskPlanningService from '#services/tasks/task_planning_service'
import TaskRunnerService from '#services/tasks/task_runner_service'
import TasksDashboardService from '#services/tasks/tasks_dashboard_service'
import GoalCategoryTransformer from '#transformers/tasks/goal_category_transformer'
import GoalTransformer from '#transformers/tasks/goal_transformer'
import TaskTransformer from '#transformers/tasks/task_transformer'
import { reRequestApprovalValidator } from '#validators/tasks/task_validators'

@inject()
export default class TasksController {
  constructor(
    private dashboard: TasksDashboardService,
    private planning: TaskPlanningService,
    private runner: TaskRunnerService
  ) {}

  async index(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const { tasks, goals, categories } = await this.dashboard.getDashboard(userId)
    return ctx.serialize({
      tasks: TaskTransformer.transform(tasks),
      goals: GoalTransformer.transform(goals),
      categories: GoalCategoryTransformer.transform(categories),
    })
  }

  async pause(ctx: HttpContext) {
    await this.planning.pauseTask(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  /** Resuming a plan that waits for the user confirms it (TSK-04). */
  async resume(ctx: HttpContext) {
    await this.planning.resumeTask(await appActor(ctx), ctx.params.id, { confirmPlan: true })
    return ctx.response.noContent()
  }

  async cancel(ctx: HttpContext) {
    await this.planning.cancelTask(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async requestApproval(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { stepId } = await ctx.request.validateUsing(reRequestApprovalValidator)
    await this.runner.reRequestApproval(actor, ctx.params.id, stepId)
    return ctx.response.noContent()
  }
}
