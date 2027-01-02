import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type { ThinkingLevel } from '#contracts/ai_gateway'
import type { MessageWork } from '#contracts/message_work'
import type { Actor } from '#services/actor'
import { openWork } from '#services/conversations/message_work_seal'
import ConversationService, {
  type LatestMessageSummary,
  type MessageCursor,
} from '#services/conversations/conversation_service'
import ApprovalService from '#services/approvals/approval_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import { approvalDetails } from '#services/approvals/approval_details'
import { approvalOutcome } from '#services/approvals/approval_outcome'
import ApprovalTransformer from '#transformers/approvals/approval_transformer'
import type {
  ChatCardResource,
  ChatReactionChip,
  ChatAttachment,
  ChatReplyRef,
} from '#transformers/chats/chat_message_transformer'
import type { ChatCardApproval } from '#transformers/chats/chat_message_transformer'
import type { ChatSummaryResource } from '#transformers/chats/chat_summary_transformer'
import type { ChatConversationResource } from '#transformers/chats/chat_conversation_transformer'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import ApprovalNotFoundException from '#exceptions/approvals/approval_not_found_exception'
import MemoryService from '#services/memory/memory_service'
import ErasureService from '#services/privacy/erasure_service'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'
import { ASSISTANT_DOCUMENT_KINDS } from '#services/personalization/assistant_document_kinds'
import WelcomeService from '#services/personalization/welcome_service'
import ReminderService, {
  effectiveFireAt,
  recurrenceLabel,
} from '#services/schedule/reminder_service'
import ReminderNotFoundException from '#exceptions/schedule/reminder_not_found_exception'
import UserRecipientService from '#services/account/user_recipient_service'
import SpaceService from '#services/spaces/space_service'
import DeviceService from '#services/account/device_service'

/** History page size (K038 default): the service fetches one extra row
 * to know whether an older page exists without a second query. */
export const CHAT_HISTORY_PAGE_SIZE = 50

const KIND_RANK: Record<string, number> = { main: 0, channel: 1, side: 2 }

/**
 * Structural views of the K038 rows this service reads. The chats
 * module never imports the conversations models (ARC-31); the
 * conversation service's Lucid rows satisfy these shapes.
 */
interface ConversationRow {
  id: string
  kind: string
  title: string | null
  channelIdentityId: string | null
  thinkingLevel: ThinkingLevel
  lastMessageAt: { toISO(): string | null } | null
  createdAt: { toISO(): string | null }
}

interface MessageRow {
  id: string
  role: string
  content: string | null
  card: unknown
  inputType?: string
  attachmentSummary?: Record<string, unknown> | null
  replyToMessageId?: string | null
  replyQuote?: string | null
  work?: string | null
  createdAt: { toISO(): string | null }
}

export function chatAttachment({
  inputType,
  attachmentSummary,
}: Pick<MessageRow, 'inputType' | 'attachmentSummary'>): ChatAttachment | null {
  const name = attachmentSummary?.file_name
  if (inputType !== 'file' || typeof name !== 'string') {
    return null
  }
  const type = attachmentSummary?.mime_type
  const pictureId = attachmentSummary?.picture_id
  return {
    name,
    isImage: typeof type === 'string' && type.startsWith('image/'),
    pictureId: typeof pictureId === 'string' ? pictureId : null,
  }
}

export interface ChatHistoryPage {
  conversation: ChatConversationResource
  messages: Array<{
    id: string
    role: string
    content: string | null
    createdAt: string | null
    card: ChatCardResource | null
    attachment: ChatAttachment | null
    work: MessageWork | null
    replyTo: ChatReplyRef | null
    reactions: ChatReactionChip[]
  }>
  nextCursor: { createdAt: string; id: string } | null
}

/** The history cursor of a request: both halves together, or none for the newest page. */
export function historyCursor(query: {
  beforeCreatedAt?: string
  beforeId?: string
}): MessageCursor | null {
  const { beforeCreatedAt, beforeId } = query
  if ((beforeCreatedAt === undefined) !== (beforeId === undefined)) {
    throw new InvalidConversationRequestException(
      'beforeCreatedAt and beforeId must be provided together.'
    )
  }
  if (!beforeCreatedAt || !beforeId) {
    return null
  }
  const createdAt = DateTime.fromISO(beforeCreatedAt)
  if (!createdAt.isValid) {
    throw new InvalidConversationRequestException('beforeCreatedAt must be a valid ISO datetime.')
  }
  return { createdAt, id: beforeId }
}

/**
 * The stored card stub, reduced to what may leave the server: a string
 * `type` and, when present, a string `id`. Every other stored field is
 * dropped — state is always re-read live (K042). One exception
 * (K055-R2): a reminder fire stub's `occurrenceAt` rides along as a
 * snooze-routing HINT only — it never resolves card state and the
 * snooze endpoint re-validates it against the live row.
 */
export function chatCardStub(
  card: unknown
): { type: string; id: string | null; occurrenceAt: string | null } | null {
  if (typeof card !== 'object' || card === null || Array.isArray(card)) {
    return null
  }
  const record = card as Record<string, unknown>
  if (typeof record.type !== 'string' || record.type.trim().length === 0) {
    return null
  }
  return {
    type: record.type,
    id: typeof record.id === 'string' && record.id.trim().length > 0 ? record.id : null,
    occurrenceAt:
      typeof record.occurrenceAt === 'string' && record.occurrenceAt.length <= 40
        ? record.occurrenceAt
        : null,
  }
}

function unresolvedCard(stub: {
  type: string
  id: string | null
  occurrenceAt?: string | null
}): ChatCardResource {
  return {
    type: stub.type,
    id: stub.id,
    status: null,
    actionType: null,
    targetAccount: null,
    recipient: null,
    amountMinor: null,
    currency: null,
    title: null,
  }
}

/**
 * Read side of the web chats dashboard (K042, PRV-07/08): aggregates
 * the K038 conversation reads, the channels identity list and the
 * K040 approval reads into the plain shapes the chats transformers
 * serialize. Every read is owner-scoped through those services.
 *
 * Visibility decision: `temporary` conversations (PRV-03) are excluded
 * from the list and 404 on direct id — consistent with K039 keeping
 * them out of assistant context/memory. They persist server-side
 * until the R29 purge.
 */
@inject()
export default class ChatsService {
  constructor(
    private conversations: ConversationService,
    private approvals: ApprovalService,
    private channelLinks: ChannelLinkService,
    private memories: MemoryService,
    private erasures: ErasureService,
    private reminders: ReminderService,
    private recipients: UserRecipientService,
    private spaces: SpaceService,
    private devices: DeviceService,
    private welcome: WelcomeService
  ) {}

  /**
   * The chats home list. Every user has a main conversation (PRV-07), but
   * erasing it (FGT) leaves none, and the composer lives only in main/side
   * chats (PRV-08). Opening the chats home gives the user a fresh empty one.
   */
  async openChats(userId: string): Promise<ChatSummaryResource[]> {
    const chats = await this.listChats(userId)
    if (chats.some((chat) => chat.kind === 'main')) {
      return chats
    }
    await this.conversations.getOrProvisionMain(userId)
    return this.listChats(userId)
  }

  /**
   * A new side chat outside any space (PRV-07). One that is still empty is
   * opened again, so pressing the button twice leaves no empty chats behind.
   */
  async startSideChat(actor: Actor): Promise<string> {
    const sideChats = await this.conversations.listConversations(actor.userId, { kinds: ['side'] })
    const empty = sideChats.find((chat) => chat.title === null && chat.lastMessageAt === null)
    const { id } = empty ?? (await this.conversations.createSideConversation(actor))
    return id
  }

  /** How hard the assistant thinks in one chat (P005 ACC-54). */
  setThinkingLevel(userId: string, conversationId: string, level: ThinkingLevel): Promise<void> {
    return this.conversations.setThinkingLevel(userId, conversationId, level)
  }

  /** Main first, then channel chats, then side chats; `temporary` excluded. */
  async listChats(userId: string): Promise<ChatSummaryResource[]> {
    const conversations = await this.conversations.listConversations(userId, {
      kinds: ['main', 'channel', 'side'],
    })
    if (conversations.length === 0) {
      return []
    }
    const [identities, latest] = await Promise.all([
      this.channelLinks.listLinkedIdentitiesForUser(userId),
      this.conversations.getLatestMessages(
        userId,
        conversations.map((conversation) => conversation.id)
      ),
    ])
    const identityById = new Map(identities.map((identity) => [identity.id, identity]))
    const latestById = new Map(latest.map((row) => [row.conversationId, row]))

    // Stable group order (main → channel → side); within a group the
    // K038 recency order (last activity, newest first) is preserved.
    return conversations
      .map((conversation) => this.toSummary(conversation, identityById, latestById))
      .sort((a, b) => (KIND_RANK[a.kind] ?? 3) - (KIND_RANK[b.kind] ?? 3))
  }

  /**
   * One page of history (oldest→newest) plus the cursor for the next
   * older page (`null` when exhausted). `beforeCursor` pages backwards
   * exactly like the K038 history API. Foreign ids and `temporary`
   * conversations are a 404 (existence hiding, IAM-12).
   */
  async getHistoryPage(
    userId: string,
    conversationId: string,
    beforeCursor?: MessageCursor | null
  ): Promise<ChatHistoryPage> {
    const conversation = await this.conversations.getConversationForUser(userId, conversationId)
    if (conversation.kind === 'temporary') {
      throw new ConversationNotFoundException()
    }
    const fetched = await this.conversations.getHistory(userId, conversationId, {
      beforeCursor: beforeCursor ?? undefined,
      limit: CHAT_HISTORY_PAGE_SIZE + 1,
    })
    const hasOlder = fetched.length > CHAT_HISTORY_PAGE_SIZE
    const page = hasOlder ? fetched.slice(fetched.length - CHAT_HISTORY_PAGE_SIZE) : fetched
    const oldest = page[0]
    const replyIds = [
      ...new Set(
        page
          .map((m) => (m as MessageRow).replyToMessageId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      ),
    ]
    const messageIds = page.map((m) => m.id)

    const [header, rawMessages, quotedRows, reactionRows] = await Promise.all([
      this.toHeader(userId, conversation),
      Promise.all(page.map((message) => this.toMessage(userId, message))),
      this.conversations.getMessagesByIds(userId, replyIds),
      this.conversations.getReactionsForMessages(userId, messageIds),
    ])

    const quotedById = new Map(quotedRows.map((row) => [row.id, row]))
    const reactionsByMsg = new Map<string, ChatReactionChip[]>()
    for (const row of reactionRows) {
      const list = reactionsByMsg.get(row.messageId) ?? []
      list.push({ actor: row.actor, emoji: row.emoji, fallback: row.fallback })
      reactionsByMsg.set(row.messageId, list)
    }

    const messages = rawMessages.map((msg, idx) => {
      const row = page[idx] as MessageRow
      let replyTo: ChatReplyRef | null = null
      if (row.replyToMessageId) {
        const quoted = quotedById.get(row.replyToMessageId)
        if (quoted) {
          replyTo = {
            id: quoted.id,
            role: quoted.role,
            excerpt: (quoted.content ?? '').slice(0, 200),
          }
        }
      } else if (row.replyQuote) {
        replyTo = {
          id: null,
          role: 'unknown',
          excerpt: row.replyQuote.slice(0, 200),
        }
      }
      return {
        ...msg,
        replyTo,
        reactions: reactionsByMsg.get(msg.id) ?? [],
      }
    })

    return {
      conversation: header,
      messages,
      nextCursor:
        hasOlder && oldest
          ? { createdAt: oldest.createdAt.toISO() ?? oldest.createdAt.toString(), id: oldest.id }
          : null,
    }
  }

  private toSummary(
    conversation: ConversationRow,
    identityById: Map<string, { channel: string; displayName: string | null }>,
    latestById: Map<string, LatestMessageSummary>
  ): ChatSummaryResource {
    const identity = conversation.channelIdentityId
      ? identityById.get(conversation.channelIdentityId)
      : undefined
    const latest = latestById.get(conversation.id)
    return {
      id: conversation.id,
      kind: conversation.kind,
      title: conversation.title,
      // Unlinked-since channel chats keep their history: the identity
      // is gone (FK SET NULL), so the channel name falls back to the
      // latest message's stored channel.
      channel: identity?.channel ?? latest?.channel ?? null,
      channelDisplayName: identity?.displayName ?? null,
      linked: identity !== undefined,
      lastMessagePreview: latest?.content ?? null,
      lastActivityAt: conversation.lastMessageAt?.toISO() ?? conversation.createdAt.toISO() ?? null,
    }
  }

  private async toHeader(
    userId: string,
    conversation: ConversationRow
  ): Promise<ChatConversationResource> {
    let identity: { channel: string; displayName: string | null } | undefined
    if (conversation.channelIdentityId) {
      const identities = await this.channelLinks.listLinkedIdentitiesForUser(userId)
      identity = identities.find((row) => row.id === conversation.channelIdentityId)
    }
    let latest: LatestMessageSummary | undefined
    if (conversation.kind === 'channel' && !conversation.channelIdentityId) {
      const summaries = await this.conversations.getLatestMessages(userId, [conversation.id])
      latest = summaries[0]
    }
    return {
      id: conversation.id,
      kind: conversation.kind,
      title: conversation.title,
      channel: identity?.channel ?? latest?.channel ?? null,
      channelDisplayName: identity?.displayName ?? null,
      linked: identity !== undefined,
      thinkingLevel: conversation.thinkingLevel,
      spaces: await this.spaces.spacesForConversation(userId, conversation.id),
    }
  }

  private async toMessage(
    userId: string,
    message: MessageRow
  ): Promise<ChatHistoryPage['messages'][number]> {
    return {
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt?.toISO() ?? null,
      card: await this.resolveCard(userId, message.card, message.id),
      attachment: chatAttachment(message),
      work: openWork(userId, message.work),
      replyTo: null,
      reactions: [],
    }
  }

  private async approvalState(
    approval: Awaited<ReturnType<ApprovalService['getApprovalForUser']>>
  ): Promise<ChatCardApproval> {
    const { userId, status, taskStepId, decidedChannelIdentityId } = approval
    const step =
      status === 'approved' || status === 'withdrawn'
        ? await this.conversations.findStepForUser(userId, taskStepId)
        : null
    const identities = decidedChannelIdentityId
      ? await this.channelLinks.listLinkedIdentitiesForUser(userId)
      : []
    const identity = identities.find(({ id }) => id === decidedChannelIdentityId)
    return {
      preview: approval.preview,
      reversible: approval.reversible,
      expiresAt: approval.expiresAt.toISO(),
      decidedAt: approval.decidedAt?.toISO() ?? null,
      decidedVia: approval.decidedVia,
      decidedChannel: identity?.channel ?? null,
      outcome: approvalOutcome(status, step?.status ?? null),
      canWithdraw: status === 'approved' && step?.status === 'pending',
    }
  }

  /**
   * Resolve a stored `{type, id}` stub against its live record.
   * Approvals resolve through the K040 owner-scoped read (foreign or
   * deleted → unresolved placeholder); tasks through
   * `findTaskForUser`. Unknown types stay placeholders — the stored
   * payload beyond type+id is never trusted or rendered.
   */
  private async resolveCard(
    userId: string,
    card: unknown,
    messageId?: string
  ): Promise<ChatCardResource | null> {
    const stub = chatCardStub(card)
    if (!stub) {
      return null
    }
    if (stub.type === 'approval' && stub.id) {
      try {
        const approval = await this.approvals.getApprovalForUser(userId, stub.id)
        const data = new ApprovalTransformer(approval).toObject()
        // K056-R1: a scheduled-message approval shows the exact
        // body (the free-text `title` slot), the approved fire
        // instant and its recurrence label on the web card too.
        let title: string | null = null
        let nextFireAt: string | null = null
        let scheduledRecurrenceLabel: string | null = null
        if (data.actionType === 'scheduled_message') {
          const payload = data.payload
          if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
            const record = payload as Record<string, unknown>
            title = typeof record.body === 'string' ? record.body : null
            nextFireAt = typeof record.fireAt === 'string' ? record.fireAt : null
            if (typeof record.recurrence === 'string') {
              const recipient = await this.recipients.findRecipientById(userId)
              scheduledRecurrenceLabel = recurrenceLabel(
                recipient?.locale ?? 'en',
                record.recurrence
              )
            }
          }
        }
        return {
          type: 'approval',
          id: data.id,
          status: data.status,
          actionType: data.actionType,
          targetAccount: data.targetAccount,
          recipient: data.recipient,
          amountMinor: data.amountMinor,
          currency: data.currency,
          title,
          // A scheduled message shows its own fields, above.
          details: data.actionType === 'scheduled_message' ? [] : approvalDetails(data.payload),
          nextFireAt,
          recurrenceLabel: scheduledRecurrenceLabel,
          approval: await this.approvalState(approval),
        }
      } catch (error) {
        if (error instanceof ApprovalNotFoundException) {
          return unresolvedCard(stub)
        }
        throw error
      }
    }
    if (stub.type === 'task' && stub.id) {
      const task = await this.conversations.findTaskForUser(userId, stub.id)
      if (task) {
        return {
          ...unresolvedCard(stub),
          status: task.status,
          title: task.title,
        }
      }
    }
    if (stub.type === 'memory_confirm' && stub.id) {
      // K044: the pending memory's content rides the `title` field
      // (the card contract's free-text slot) and `status` carries
      // pending/confirmed so the client renders buttons only while
      // the save still awaits a decision. Foreign/dismissed ids
      // stay unresolved placeholders (existence hiding).
      try {
        const memory = await this.memories.getForUser(userId, stub.id)
        return {
          ...unresolvedCard(stub),
          status: memory.confirmedAt ? 'confirmed' : 'pending',
          title: memory.content,
        }
      } catch (error) {
        if (error instanceof MemoryNotFoundException) {
          return unresolvedCard(stub)
        }
        throw error
      }
    }
    if (stub.type === 'forget_confirm' && stub.id) {
      // K046: the card resolves LIVE from its deletion_requests proof
      // row — `status` carries pending/applied/purged and `title` the
      // localized scope+counts summary, so the client renders
      // Confirm/Cancel only while pending. Foreign/gone ids stay
      // unresolved placeholders (existence hiding).
      try {
        const state = await this.erasures.getCardState(userId, stub.id)
        if (!state) {
          return unresolvedCard(stub)
        }
        return {
          ...unresolvedCard(stub),
          status: state.status,
          title: state.title,
          items: state.items,
          overflowCount: state.overflowCount,
        }
      } catch {
        return unresolvedCard(stub)
      }
    }
    if (stub.type === 'reminder' && stub.id) {
      // K055: the reminder card resolves LIVE from its row —
      // status, body (the free-text `title` slot), effective next
      // fire (snooze-aware) and the localized recurrence label, so
      // the chat card's snooze/cancel buttons always act on the
      // current schedule. Foreign/gone ids stay unresolved
      // placeholders (existence hiding).
      try {
        const reminder = await this.reminders.getForUser(userId, stub.id)
        const recipient = await this.recipients.findRecipientById(userId)
        const effective = effectiveFireAt(reminder)
        return {
          ...unresolvedCard(stub),
          status: reminder.status,
          title: reminder.body,
          nextFireAt: effective ? effective.toISO() : null,
          recurrence: reminder.recurrence,
          recurrenceLabel: recurrenceLabel(recipient?.locale ?? 'en', reminder.recurrence),
          snoozedUntil: reminder.snoozedUntil?.toISO() ?? null,
          occurrenceAt: stub.occurrenceAt ?? null,
          kind: reminder.kind,
        }
      } catch (error) {
        if (error instanceof ReminderNotFoundException) {
          return unresolvedCard(stub)
        }
        throw error
      }
    }
    if ((stub.type === 'screen_control_offer' || stub.type === 'computer_work_offer') && stub.id) {
      const devices = await this.devices.listActiveForUser(userId)
      const device = devices.find(({ id }) => id === stub.id)
      const isOn =
        stub.type === 'computer_work_offer' ? device?.workEnabledAt : device?.screenControlEnabledAt
      return device
        ? {
            ...unresolvedCard(stub),
            status: isOn ? 'accepted' : 'pending',
            title: device.deviceLabel,
          }
        : unresolvedCard(stub)
    }
    if (stub.type === 'welcome_draft' && stub.id) {
      const draft = await this.welcome.draft(userId, stub.id)
      return draft
        ? {
            ...unresolvedCard(stub),
            status: draft.isSaved ? 'saved' : 'pending',
            items: ASSISTANT_DOCUMENT_KINDS.map((kind) => ({ kind, label: draft[kind] })),
          }
        : { ...unresolvedCard(stub), status: 'replaced' }
    }
    if (stub.type === 'suggestion') {
      // K056/SCH-06: the suggestion card resolves from its own
      // stored draft (validated shape only): status drives the
      // accept/dismiss buttons, `title` carries the reminder body
      // or task title, and `id` carries the MESSAGE id the tap
      // routes act on. A malformed draft stays a placeholder.
      const record = card as Record<string, unknown>
      const rawAction = record.action
      if (
        messageId &&
        typeof record === 'object' &&
        record !== null &&
        typeof rawAction === 'object' &&
        rawAction !== null &&
        !Array.isArray(rawAction)
      ) {
        const action = rawAction as Record<string, unknown>
        const draft = action.draft
        if (
          (action.kind === 'reminder' || action.kind === 'task') &&
          typeof draft === 'object' &&
          draft !== null &&
          !Array.isArray(draft)
        ) {
          const draftRecord = draft as Record<string, unknown>
          const title =
            typeof draftRecord.title === 'string'
              ? draftRecord.title
              : typeof draftRecord.body === 'string'
                ? draftRecord.body
                : null
          const recipient =
            typeof draftRecord.recurrence === 'string'
              ? await this.recipients.findRecipientById(userId)
              : null
          return {
            ...unresolvedCard(stub),
            id: messageId,
            status: typeof record.status === 'string' ? record.status : 'pending',
            title,
            recurrenceLabel:
              typeof draftRecord.recurrence === 'string'
                ? recurrenceLabel(recipient?.locale ?? 'en', draftRecord.recurrence)
                : null,
          }
        }
      }
      return unresolvedCard(stub)
    }
    return unresolvedCard(stub)
  }
}
