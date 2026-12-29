import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import GoalService from '#services/tasks/goal_service'
import { createGoalValidator, updateGoalValidator } from '#validators/tasks/task_validators'

@inject()
export default class GoalsController {
  constructor(private goals: GoalService) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const goal = await this.goals.createGoal(
      actor,
      await ctx.request.validateUsing(createGoalValidator)
    )
    ctx.response.status(201)
    return ctx.serialize({ id: goal.id })
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const changes = await ctx.request.validateUsing(updateGoalValidator)
    await this.goals.updateGoal(actor, ctx.params.id, changes)
    return ctx.response.noContent()
  }
}
