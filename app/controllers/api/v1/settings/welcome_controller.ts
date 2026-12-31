import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import FirstConversationService from '#services/conversations/first_conversation_service'
import WelcomeService from '#services/personalization/welcome_service'
import {
  saveWelcomeDraftValidator,
  welcomeChoiceValidator,
} from '#validators/personalization/assistant_validators'

/** The welcome of the first conversation (ACC-47). */
@inject()
export default class WelcomeController {
  constructor(
    private firstConversation: FirstConversationService,
    private welcome: WelcomeService
  ) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { choice } = await ctx.request.validateUsing(welcomeChoiceValidator)
    await this.firstConversation.begin(actor, choice)
    return ctx.response.noContent()
  }

  async saveDraft(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const texts = await ctx.request.validateUsing(saveWelcomeDraftValidator)
    await this.welcome.save(actor, ctx.params.id, texts)
    return ctx.response.noContent()
  }
}
