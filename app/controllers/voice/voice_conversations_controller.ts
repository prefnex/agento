import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import VoiceConversationService from '#services/voice/voice_conversation_service'

/** Opening a voice conversation from the site (T308 LVC-03). */
@inject()
export default class VoiceConversationsController {
  constructor(private conversations: VoiceConversationService) {}

  async store({ auth, bouncer, params, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const deviceId: unknown = session.get('deviceId')
    const ticket = await this.conversations.createTicket(
      { userId: auth.getUserOrFail().id, via: 'dashboard' },
      params.id,
      typeof deviceId === 'string' ? deviceId : null
    )
    return response.json(ticket)
  }
}
