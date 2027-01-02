import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ChatsService, { historyCursor } from '#services/chats/chats_service'
import ChatSidebarService from '#services/chats/chat_sidebar_service'
import { acceptsWebMessages } from '#services/conversations/web_chat_service'
import VoiceConversationService from '#services/voice/voice_conversation_service'
import ChatConversationTransformer from '#transformers/chats/chat_conversation_transformer'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'
import {
  chatHistoryQueryValidator,
  thinkingLevelValidator,
} from '#validators/chats/chat_validators'

@inject()
export default class ConversationsController {
  constructor(
    private chats: ChatsService,
    private chatSidebar: ChatSidebarService,
    private voice: VoiceConversationService
  ) {}

  async index({ auth, bouncer, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const chats = await this.chats.openChats(auth.getUserOrFail().id)
    return serialize(ChatSummaryTransformer.transform(chats))
  }

  /** A new side chat, outside any space (PRV-07). */
  async store({ auth, bouncer, response, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const actor = { userId: auth.getUserOrFail().id, via: 'app' as const }
    const conversationId = await this.chats.startSideChat(actor)
    response.status(201)
    return serialize({ conversationId })
  }

  async updateThinking({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { level } = await request.validateUsing(thinkingLevelValidator)
    await this.chats.setThinkingLevel(auth.getUserOrFail().id, params.id, level)
    return response.noContent()
  }

  async sidebar({ auth, bouncer, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    return serialize(await this.chatSidebar.forUser(auth.getUserOrFail().id))
  }

  /** One page of history, oldest first, with the cursor of the page before it. */
  async messages({ auth, bouncer, params, request, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const query = await request.validateUsing(chatHistoryQueryValidator, { data: request.qs() })
    const page = await this.chats.getHistoryPage(
      auth.getUserOrFail().id,
      params.id,
      historyCursor(query)
    )
    return serialize({
      conversation: ChatConversationTransformer.transform(page.conversation),
      canSend: acceptsWebMessages(page.conversation.kind),
      voiceAvailable: await this.voice.isAvailable(),
      messages: ChatMessageTransformer.transform(page.messages),
      nextCursor: page.nextCursor,
    })
  }
}
