import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import AccountPolicy from '#policies/account_policy'
import ChatsService from '#services/chats/chats_service'
import { pageMessages } from '#services/i18n/page_messages'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'
import ChatConversationTransformer from '#transformers/chats/chat_conversation_transformer'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import { chatHistoryQueryValidator } from '#validators/chats/chat_validators'

/**
 * Web chats dashboard (K042): view-only history. The index lists the
 * owner's main/channel/side conversations; the show page is a
 * paginated, oldest→newest history with live-resolved cards and no
 * composer anywhere (PRV-08). All reads go through the chats service
 * (owner-scoped K038/K040 reads); foreign ids and `temporary` chats
 * 404 via the typed conversation exception.
 */
@inject()
export default class ChatsController {
  constructor(private chats: ChatsService) {}

  async index({ auth, bouncer, i18n, inertia }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const chats = await this.chats.listChats(user.id)
    return inertia.render('chats/index', {
      chats: chats.map((chat) => new ChatSummaryTransformer(chat).toObject()),
      ...pageMessages(i18n, 'conversations'),
    })
  }

  async show({ auth, bouncer, i18n, inertia, params, request }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    // GET validation input is the query string (the cursor is not body data).
    const query = await request.validateUsing(chatHistoryQueryValidator, {
      data: request.qs(),
    })
    const { beforeCreatedAt, beforeId } = query
    if ((beforeCreatedAt === undefined) !== (beforeId === undefined)) {
      throw new InvalidConversationRequestException(
        'beforeCreatedAt and beforeId must be provided together.'
      )
    }
    let beforeCursor: { createdAt: DateTime; id: string } | null = null
    if (beforeCreatedAt && beforeId) {
      const createdAt = DateTime.fromISO(beforeCreatedAt)
      if (!createdAt.isValid) {
        throw new InvalidConversationRequestException(
          'beforeCreatedAt must be a valid ISO datetime.'
        )
      }
      beforeCursor = { createdAt, id: beforeId }
    }
    const hasCursor = beforeCursor !== null
    const page = await this.chats.getHistoryPage(user.id, params.id, beforeCursor)
    const history = {
      messages: page.messages.map((message) => new ChatMessageTransformer(message).toObject()),
      nextCursor: page.nextCursor,
    }
    return inertia.render('chats/show', {
      conversation: new ChatConversationTransformer(page.conversation).toObject(),
      history,
      // On a load-older partial reload the client asks for this prop
      // only; on the initial render it stays null.
      olderHistory: hasCursor ? history : null,
      ...pageMessages(i18n, 'conversations'),
    })
  }
}
