import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import IdeaTransformer, { toIdeaResource } from '#transformers/tasks/idea_transformer'
import { snoozeIdeaValidator } from '#validators/tasks/idea_validators'

@inject()
export default class IdeasController {
  constructor(private ideas: AssistantIdeasService) {}

  async index(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const ideas = await this.ideas.listOpenForUser(userId)
    return ctx.serialize(IdeaTransformer.transform(ideas.map((idea) => toIdeaResource(idea))))
  }

  /** New ideas come later, from a job. */
  async refresh(ctx: HttpContext) {
    await this.ideas.requestRefresh(await appActor(ctx))
    return ctx.response.status(202)
  }

  async start(ctx: HttpContext) {
    await this.ideas.startIdea(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async dismiss(ctx: HttpContext) {
    await this.ideas.dismissIdea(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async snooze(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { choice } = await ctx.request.validateUsing(snoozeIdeaValidator)
    await this.ideas.snoozeIdea(actor, ctx.params.id, choice)
    return ctx.response.noContent()
  }
}
