import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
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

  async store({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { choice } = await request.validateUsing(welcomeChoiceValidator)
    await this.firstConversation.begin(
      { userId: auth.getUserOrFail().id, via: 'dashboard' },
      choice
    )
    return response.redirect().back()
  }

  async saveDraft({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const texts = await request.validateUsing(saveWelcomeDraftValidator)
    await this.welcome.save({ userId: auth.getUserOrFail().id, via: 'dashboard' }, params.id, texts)
    return response.redirect().back()
  }
}
