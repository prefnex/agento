import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import VoiceConversationService from '#services/voice/voice_conversation_service'

/** Opening a voice conversation from the app (T308 LVC-03). */
@inject()
export default class VoiceConversationsController {
  constructor(private conversations: VoiceConversationService) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    return ctx.serialize(
      await this.conversations.createTicket(actor, ctx.params.id, actor.deviceId)
    )
  }
}
