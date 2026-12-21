import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import AccountPolicy from '#policies/account_policy'
import ChatsService from '#services/chats/chats_service'
import ReminderService from '#services/schedule/reminder_service'
import ActivityService from '#services/activity/activity_service'
import TasksDashboardService from '#services/tasks/tasks_dashboard_service'
import MemoryService from '#services/memory/memory_service'
import { pageMessages } from '#services/i18n/page_messages'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'
import ChatConversationTransformer from '#transformers/chats/chat_conversation_transformer'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import { chatHistoryQueryValidator } from '#validators/chats/chat_validators'
import { webChatTextValidator, webChatFileValidator } from '#validators/conversations/web_chat'
import WebChatService from '#services/conversations/web_chat_service'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'

export type ChatSidebarReminder = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
}

export type ChatSidebarActivity = {
  id: string
  action: string
  occurredAt: string | null
}

export type ChatSidebarMemory = {
  counts: {
    fact: number
    person: number
    commitment: number
    preference: number
  }
  latest: {
    id: string
    content: string
    type: string
    pending: boolean
    createdAt: string
  } | null
}

/**
 * Web chats workspace (K042 + Chats.dc.html 3-panel layout):
 * view-only history (PRV-08 — Telegram is the active send channel),
 * now serving as the primary home page alongside `/dashboard`.
 */
@inject()
export default class ChatsController {
  constructor(
    private chats: ChatsService,
    private reminders: ReminderService,
    private activity: ActivityService,
    private tasksDashboard: TasksDashboardService,
    private memory: MemoryService,
    private webChat: WebChatService
  ) {}

  private async loadSidebarData(userId: string) {
    let upcomingReminders: ChatSidebarReminder[] = []
    let recentActivity: ChatSidebarActivity[] = []
    let pendingApprovalsCount = 0
    let memorySummary: ChatSidebarMemory = {
      counts: { fact: 0, person: 0, commitment: 0, preference: 0 },
      latest: null,
    }

    const [remindersRes, activityRes, tasksRes, savedMemRes, pendingMemRes] =
      await Promise.allSettled([
        this.reminders.listRemindersForUser(userId),
        this.activity.listForUser(userId),
        this.tasksDashboard.getDashboard(userId),
        this.memory.listSaved(userId),
        this.memory.listPending(userId),
      ])

    if (remindersRes.status === 'fulfilled') {
      upcomingReminders = remindersRes.value
        .filter((r) => r.status === 'active')
        .sort((a, b) => {
          const at = a.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER
          const bt = b.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER
          return at - bt
        })
        .slice(0, 4)
        .map((r) => ({
          id: r.id,
          body: r.body,
          nextFireAt: r.nextFireAt?.toISO() ?? null,
          recurrence: r.recurrence,
        }))
    }

    if (activityRes.status === 'fulfilled') {
      recentActivity = activityRes.value.slice(0, 5).map((a) => ({
        id: a.id,
        action: a.action,
        occurredAt: a.occurredAt,
      }))
    }

    if (tasksRes.status === 'fulfilled') {
      pendingApprovalsCount = tasksRes.value.tasks.reduce(
        (sum, t) => sum + (t.approvalsCount ?? 0),
        0
      )
    }

    const counts = { fact: 0, person: 0, commitment: 0, preference: 0 }
    if (savedMemRes.status === 'fulfilled') {
      for (const item of savedMemRes.value) {
        if (item.type === 'fact') counts.fact += 1
        else if (item.type === 'person') counts.person += 1
        else if (item.type === 'commitment') counts.commitment += 1
        else if (item.type === 'preference') counts.preference += 1
      }
    }

    const pendingFirst =
      pendingMemRes.status === 'fulfilled' && pendingMemRes.value.length > 0
        ? pendingMemRes.value[0]
        : null
    const savedFirst =
      savedMemRes.status === 'fulfilled' && savedMemRes.value.length > 0
        ? savedMemRes.value[0]
        : null

    if (pendingFirst) {
      memorySummary = {
        counts,
        latest: {
          id: pendingFirst.id,
          content: pendingFirst.content,
          type: pendingFirst.type,
          pending: true,
          createdAt: pendingFirst.createdAt,
        },
      }
    } else if (savedFirst) {
      memorySummary = {
        counts,
        latest: {
          id: savedFirst.id,
          content: savedFirst.content,
          type: savedFirst.type,
          pending: false,
          createdAt: savedFirst.createdAt,
        },
      }
    } else {
      memorySummary = { counts, latest: null }
    }

    return { upcomingReminders, recentActivity, pendingApprovalsCount, memorySummary }
  }

  async index({ auth, bouncer, i18n, inertia }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const [chatList, sidebar] = await Promise.all([
      this.chats.listChats(user.id),
      this.loadSidebarData(user.id),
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
      canSend:
        conversation !== null && (conversation.kind === 'main' || conversation.kind === 'side'),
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
    const [chatList, page, sidebar] = await Promise.all([
      this.chats.listChats(user.id),
      this.chats.getHistoryPage(user.id, params.id, beforeCursor),
      this.loadSidebarData(user.id),
    ])
    const history = {
      messages: page.messages.map((message) => new ChatMessageTransformer(message).toObject()),
      nextCursor: page.nextCursor,
    }
    return inertia.render('chats/show', {
      chats: chatList.map((chat) => new ChatSummaryTransformer(chat).toObject()),
      conversation: new ChatConversationTransformer(page.conversation).toObject(),
      // PRV-08 (K089): the composer shows only in main/side conversations.
      canSend: page.conversation.kind === 'main' || page.conversation.kind === 'side',
      history,
      olderHistory: hasCursor ? history : null,
      ...sidebar,
      ...pageMessages(i18n, 'conversations'),
    })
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
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
      },
      payload.caption ?? null
    )
    return response.redirect().back()
  }
}
