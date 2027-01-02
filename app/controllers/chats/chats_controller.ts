import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ChatsService, { historyCursor } from '#services/chats/chats_service'
import ChatSidebarService from '#services/chats/chat_sidebar_service'
import { pageMessages } from '#services/i18n/page_messages'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'
import ChatConversationTransformer from '#transformers/chats/chat_conversation_transformer'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import {
  chatHistoryQueryValidator,
  thinkingLevelValidator,
} from '#validators/chats/chat_validators'
import { webChatTextValidator, webChatFileValidator } from '#validators/conversations/web_chat'
import WebChatService, {
  acceptsWebMessages,
  uploadedMimeType,
} from '#services/conversations/web_chat_service'
import VoiceConversationService from '#services/voice/voice_conversation_service'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'

/**
 * Web chats workspace (K042 + Chats.dc.html 3-panel layout):
 * view-only history (PRV-08 — Telegram is the active send channel),
 * now serving as the primary home page alongside `/dashboard`.
 */
@inject()
export default class ChatsController {
  constructor(
    private chats: ChatsService,
    private chatSidebar: ChatSidebarService,
    private webChat: WebChatService,
    private voice: VoiceConversationService
  ) {}

  async index({ auth, bouncer, i18n, inertia }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const [chatList, sidebar, voiceAvailable] = await Promise.all([
      this.chats.openChats(user.id),
      this.chatSidebar.forUser(user.id),
      this.voice.isAvailable(),
    ])

    // Default to the main chat (or the first available chat) so `/chats`
    // opens directly into the live 3-panel Chats.dc.html experience.
    const defaultChat = chatList.find((c) => c.kind === 'main') ?? chatList[0] ?? null
    let conversation = null
    let history = null
    if (defaultChat) {
      const page = await this.chats.getHistoryPage(user.id, defaultChat.id, null)
      conversation = new ChatConversationTransformer(page.conversation).toObject()
      history = {
        messages: page.messages.map((message) => new ChatMessageTransformer(message).toObject()),
        nextCursor: page.nextCursor,
      }
    }

    return inertia.render('chats/index', {
      chats: chatList.map((chat) => new ChatSummaryTransformer(chat).toObject()),
      conversation,
      // PRV-08 (K089): the composer shows only in main/side conversations.
      canSend: conversation !== null && acceptsWebMessages(conversation.kind),
      // P005 ACC-42: no voice button when voice is not set up.
      voiceAvailable,
      history,
      olderHistory: null,
      ...sidebar,
      ...pageMessages(i18n, 'conversations'),
    })
  }

  async show({ auth, bouncer, i18n, inertia, params, request }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const query = await request.validateUsing(chatHistoryQueryValidator, {
      data: request.qs(),
    })
    const beforeCursor = historyCursor(query)
    const hasCursor = beforeCursor !== null
    const [chatList, page, sidebar, voiceAvailable] = await Promise.all([
      this.chats.listChats(user.id),
      this.chats.getHistoryPage(user.id, params.id, beforeCursor),
      this.chatSidebar.forUser(user.id),
      this.voice.isAvailable(),
    ])
    const history = {
      messages: page.messages.map((message) => new ChatMessageTransformer(message).toObject()),
      nextCursor: page.nextCursor,
    }
    return inertia.render('chats/show', {
      chats: chatList.map((chat) => new ChatSummaryTransformer(chat).toObject()),
      conversation: new ChatConversationTransformer(page.conversation).toObject(),
      // PRV-08 (K089): the composer shows only in main/side conversations.
      canSend: acceptsWebMessages(page.conversation.kind),
      voiceAvailable,
      history,
      olderHistory: hasCursor ? history : null,
      ...sidebar,
      ...pageMessages(i18n, 'conversations'),
    })
  }

  /** A new side chat, opened at once (PRV-07). */
  async store({ auth, bouncer, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const id = await this.chats.startSideChat({ userId: user.id, via: 'dashboard' })
    return response.redirect().toRoute('chats.show', { id })
  }

  async updateThinking({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { level } = await request.validateUsing(thinkingLevelValidator)
    await this.chats.setThinkingLevel(auth.getUserOrFail().id, params.id, level)
    return response.redirect().back()
  }

  /**
   * Send a text message from the site (K089, PRV-08): validates, hands
   * the text to {@link WebChatService} (which refuses anything but the
   * user's own main/side conversations as a 404), and redirects back so
   * the page re-reads its props with the new message. Rate-limited by
   * `assistantMessageLimiter` on the route.
   */
  async storeMessage({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(webChatTextValidator)
    await this.webChat.sendText({ userId: user.id, via: 'dashboard' }, params.id, payload.text)
    return response.redirect().back()
  }

  /**
   * Send a file from the site (K090, ACC-33): the multipart file and
   * its optional caption go to {@link WebChatService}, which refuses
   * over-cap or content-mismatched uploads before storing anything
   * (the exception handler flashes the localized reason). Behind
   * `assistantMessageLimiter` + `vaultUploadLimiter` on the route;
   * the 100mb body parser (vaultBodyParser) is scoped to this route
   * in config/bodyparser.ts processManually.
   */
  async storeFile({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const file = request.file('file')
    if (!file || !file.tmpPath) {
      throw new InvalidWebChatFileException('file_required')
    }
    const payload = await request.validateUsing(webChatFileValidator)
    await this.webChat.sendFile(
      { userId: user.id, via: 'dashboard' },
      params.id,
      {
        tmpPath: file.tmpPath,
        fileName: file.clientName,
        mimeType: uploadedMimeType(file),
        size: file.size,
      },
      payload
    )
    return response.redirect().back()
  }
}
