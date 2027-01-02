import type { ThinkingLevel } from '#contracts/ai_gateway'
import type { MessageWork } from '#contracts/message_work'
import { sealWork } from '#services/conversations/message_work_seal'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Conversation from '#models/conversation'
import type Message from '#models/message'
import ConversationRepository, {
  CONVERSATION_KINDS,
  type ConversationKind,
} from '#repositories/conversations/conversation_repository'
import MessageRepository, {
  type MessageCursor,
} from '#repositories/conversations/message_repository'
import MessageReactionRepository from '#repositories/conversations/message_reaction_repository'
import type MessageReaction from '#models/message_reaction'
import RunRepository, {
  type NewStepRecord,
  type NewTaskRecord,
} from '#repositories/conversations/run_repository'
import type Task from '#models/task'
import type TaskStep from '#models/task_step'
import type { PausedReason, TaskStatus } from '#models/task'
import type { TaskStepKind, TaskStepStatus } from '#models/task_step'

import type { Actor } from '#services/actor'
import { LiveUpdates } from '#contracts/live_updates'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import InvalidMessageException from '#exceptions/conversations/invalid_message_exception'
import SecretTextDetector from '#services/secrets/secret_text_detector'
import SpaceReferenceService from '#services/spaces/space_reference_service'

export type { Conversation, ConversationKind, MessageCursor }

/**
 * Task/step vocabulary re-exported for sibling modules (K052): the
 * conversations module owns the task models (ARC-31), so planning
 * code speaks in these types instead of importing the models.
 */
export type { PausedReason, TaskStatus, TaskStepKind, TaskStepStatus }
export type { Task, TaskStep }
export { TASK_STATUSES } from '#models/task'

export type MessageRole = 'user' | 'assistant' | 'system'
export type MessageInputType = 'text' | 'voice' | 'file'

const MESSAGE_ROLES: readonly MessageRole[] = ['user', 'assistant', 'system']
const MESSAGE_INPUT_TYPES: readonly MessageInputType[] = ['text', 'voice', 'file']

const DEFAULT_HISTORY_LIMIT = 50
const MAX_HISTORY_LIMIT = 200
const MAX_CONTEXT_LIMIT = 1000

export interface AppendMessageInput {
  conversationId: string
  role: MessageRole
  channel?: string | null
  inputType: MessageInputType
  content?: string | null
  attachmentSummary?: Record<string, unknown> | null
  /**
   * Display stub pointing at a reminder, approval or task row
   * (`{ type, id }`) or a suggestion (`{ type: 'suggestion', action }`,
   * SCH-06; `id` optional there) — database.md section 3. Unknown types
   * are accepted as stubs; state resolution is display-side (K042).
   */
  card?: Record<string, unknown> | null
  /** What the assistant did for it. Stored encrypted (AG-20). */
  work?: MessageWork | null
}

export interface HistoryOptions {
  /** Page boundary: rows strictly older than this `(createdAt, id)` cursor. */
  beforeCursor?: MessageCursor | null
  limit?: number
}

/** Plain latest-message summary for the K042 chats list (no model leaks). */
export interface LatestMessageSummary {
  conversationId: string
  role: string
  channel: string | null
  content: string | null
  createdAt: string | null
}

export interface ContextMessagesOptions {
  /** Hard cap (max 1000): only the most recent `limit` messages are returned. */
  limit: number
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireHistoryLimit(limit: number | undefined): number {
  const value = limit ?? DEFAULT_HISTORY_LIMIT
  if (!Number.isInteger(value) || value < 1 || value > MAX_HISTORY_LIMIT) {
    throw new InvalidConversationRequestException(
      `limit must be an integer between 1 and ${MAX_HISTORY_LIMIT}.`
    )
  }
  return value
}

function requireContextLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CONTEXT_LIMIT) {
    throw new InvalidConversationRequestException(
      `limit must be an integer between 1 and ${MAX_CONTEXT_LIMIT}.`
    )
  }
  return limit
}

function normalizeTitle(title?: string | null): string | null {
  const trimmed = title?.trim()
  return trimmed ? trimmed : null
}

function validateCard(
  card: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (card === undefined || card === null) {
    return null
  }
  if (!isPlainRecord(card) || typeof card.type !== 'string' || card.type.trim().length === 0) {
    throw new InvalidMessageException('card.type must be a non-empty string.')
  }
  if (card.type.trim() === 'suggestion') {
    // SCH-06 suggestion stub: `{ type: 'suggestion', action }`, id optional.
    // K056: the live shape is `{ action: { kind, draft }, status }` —
    // the accept path re-validates the draft before creating
    // anything; the legacy string action stays a readable stub.
    if (isPlainRecord(card.action)) {
      const kind = card.action.kind
      if (kind !== 'reminder' && kind !== 'task') {
        throw new InvalidMessageException('card.action.kind must be reminder or task.')
      }
      if (!isPlainRecord(card.action.draft)) {
        throw new InvalidMessageException('card.action.draft must be a record.')
      }
    } else if (typeof card.action !== 'string' || card.action.trim().length === 0) {
      throw new InvalidMessageException('card.action must be a non-empty string.')
    }
    if (card.status !== undefined && card.status !== null && typeof card.status !== 'string') {
      throw new InvalidMessageException('card.status must be a string when present.')
    }
    if (
      card.id !== undefined &&
      card.id !== null &&
      (typeof card.id !== 'string' || card.id.trim().length === 0)
    ) {
      throw new InvalidMessageException('card.id must be a non-empty string when present.')
    }
    return card
  }
  if (typeof card.id !== 'string' || card.id.trim().length === 0) {
    throw new InvalidMessageException('card.id must be a non-empty string.')
  }
  return card
}

/**
 * The conversations domain (PRV-07): one `main` conversation per user, one
 * `channel` conversation per linked identity, user-opened `side` chats and
 * `temporary` chats (PRV-03). Memory and tasks are one across all of them
 * (OVR-12), so `getContextMessages` merges every non-temporary
 * conversation chronologically.
 *
 * Write split: channel-sourced inbound messages keep K034's
 * `ChannelMessageService` path (dedupe key + outbox in one transaction,
 * DAC-41); `appendMessage` here is the one write path for
 * assistant/system/web-sourced messages. Both touch `last_message_at` in
 * the same transaction as the message row.
 */
@inject()
export default class ConversationService {
  constructor(
    private conversations: ConversationRepository,
    private messages: MessageRepository,
    private runRepository: RunRepository,
    private secretDetector: SecretTextDetector,
    private spaceReferences: SpaceReferenceService,
    private reactions: MessageReactionRepository,
    private liveUpdates: LiveUpdates
  ) {}

  /**
   * One of the owner's tasks by id (K040 approval reads reach tasks
   * through here per ARC-31): null for foreign/unknown ids.
   */
  async findTaskForUser(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<Task | null> {
    return this.runRepository.findTaskByIdForUser(userId, taskId, trx)
  }

  /**
   * Replaces one step's input (K040 edit decisions): the approved
   * version's payload lands on the parked step only after its hash
   * is recorded on the new approval row (APR-14/15). Owner-scoped.
   */
  async updateStepInput(
    userId: string,
    stepId: string,
    input: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<void> {
    if (trx) {
      await this.runRepository.updateStep(userId, stepId, { input }, trx)
      return
    }
    await db.transaction(async (client) => {
      await this.runRepository.updateStep(userId, stepId, { input }, client)
    })
  }

  /** The tools the assistant called so far in one turn, by its task. */
  toolsUsedInTurn(userId: string, taskId: string): Promise<string[]> {
    return this.runRepository.listToolNamesForTask(userId, taskId)
  }

  /**
   * The user's main conversation, created on first use. Race-safe against
   * the partial unique (concurrent first messages): the insert runs in a
   * savepoint and a losing racer re-reads the winner's row. Pass `trx` to
   * provision inside a caller-owned transaction (registration does).
   */
  async getOrProvisionMain(userId: string, trx?: TransactionClientContract): Promise<Conversation> {
    if (trx) {
      return this.conversations.resolveOrCreateMain(userId, trx)
    }
    return db.transaction((inner) => this.conversations.resolveOrCreateMain(userId, inner))
  }

  /**
   * Resolve-or-create the identity's channel conversation. The channels
   * module reaches this service instead of the conversations repository
   * (ARC-31); `ChannelMessageService` delegates here.
   */
  async getOrCreateChannelConversation(
    userId: string,
    channelIdentityId: string,
    trx: TransactionClientContract
  ): Promise<Conversation> {
    return this.conversations.resolveOrCreateChannelConversation(userId, channelIdentityId, trx)
  }

  /**
   * A user-opened side chat. No title is generated when the caller gives
   * none: `title` stays `null` and K042 renders a localized fallback
   * label (no AI titling in this task).
   */
  async createSideConversation(
    actor: Actor,
    input: { title?: string | null } = {},
    trx?: TransactionClientContract
  ): Promise<Conversation> {
    return this.conversations.createConversation(
      actor.userId,
      { kind: 'side', title: normalizeTitle(input.title) },
      trx
    )
  }

  /** A provisional chat (PRV-03). Its messages never enter context/memory. */
  async createTemporaryConversation(
    actor: Actor,
    input: { title?: string | null } = {},
    trx?: TransactionClientContract
  ): Promise<Conversation> {
    return this.conversations.createConversation(
      actor.userId,
      { kind: 'temporary', title: normalizeTitle(input.title) },
      trx
    )
  }

  /**
   * One of the user's own conversations by id. A foreign or unknown id is
   * a 404 either way (existence hiding, IAM-12): the caller can never
   * learn that another user's conversation exists.
   */
  async getConversationForUser(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Conversation> {
    const conversation = await this.conversations.findByIdForUser(userId, conversationId, trx)
    if (!conversation) {
      throw new ConversationNotFoundException()
    }
    return conversation
  }

  /** How hard the assistant thinks in one chat (P005 ACC-54). */
  async setThinkingLevel(
    userId: string,
    conversationId: string,
    level: ThinkingLevel
  ): Promise<void> {
    if (!(await this.conversations.setThinkingLevel(userId, conversationId, level))) {
      throw new ConversationNotFoundException()
    }
  }

  /**
   * Non-throwing twin of {@link getConversationForUser} (K069 spaces,
   * OVR-24): another module's ownership check reads null for
   * foreign/unknown ids instead of catching the 404.
   */
  async findConversationForUser(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Conversation | null> {
    return this.conversations.findByIdForUser(userId, conversationId, trx)
  }

  /**
   * One of the owner's messages by id (K044 extraction reads its
   * turn pair through here), or null for foreign/unknown ids.
   */
  async findMessageForUser(userId: string, messageId: string): Promise<Message | null> {
    return this.messages.findByIdForUser(userId, messageId)
  }

  /**
   * K056 SCH-06: replaces one own message's card stub in place
   * (suggestion accept/dismiss stamps) — the schedule module
   * reaches message rows only via this service (ARC-31).
   */
  async updateMessageCard(
    userId: string,
    messageId: string,
    card: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    if (trx) {
      return this.messages.updateCard(userId, messageId, card, trx)
    }
    return db.transaction(async (client) =>
      this.messages.updateCard(userId, messageId, card, client)
    )
  }

  /**
   * K056 SCH-06: recent suggestion-card messages of one own
   * conversation (the per-conversation dismissal memory).
   */
  /**
   * K056-R3: conditional card stamp — lands only while the stored
   * card still carries `expectedStatus` (claim-first suggestion
   * accept/dismiss). Resolves whether the claim was won.
   */
  async updateMessageCardWhereStatus(
    userId: string,
    messageId: string,
    expectedStatus: string,
    card: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    if (trx) {
      return this.messages.updateCardWhereStatus(userId, messageId, expectedStatus, card, trx)
    }
    return db.transaction(async (client) =>
      this.messages.updateCardWhereStatus(userId, messageId, expectedStatus, card, client)
    )
  }

  async findSuggestionCardsForConversation(
    userId: string,
    conversationId: string,
    limit = 50,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    return this.messages.findSuggestionCardsForConversation(userId, conversationId, limit, trx)
  }

  /**
   * K051 FIL-20: the chat-attachment worker records the understood
   * summary onto the ingest-time stub through here (the vault module
   * reaches message rows only via this service, ARC-31). Joins the
   * caller's transaction when one is given.
   */
  async updateMessageAttachmentSummary(
    userId: string,
    messageId: string,
    summary: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    if (trx) {
      return this.messages.updateAttachmentSummary(userId, messageId, summary, trx)
    }
    return db.transaction(async (client) =>
      this.messages.updateAttachmentSummary(userId, messageId, summary, client)
    )
  }

  /**
   * K044 extraction claim on a run row: returns the claim step id
   * for `runId`, or null when a previous delivery already processed
   * the run. The marker is a purpose-keyed step on the K039 run row
   * (no new table); the conversations module owns the run-row shape,
   * so the memory module reaches it through here (ARC-31).
   */
  async claimMemoryExtractionRun(userId: string, runId: string): Promise<string | null> {
    return db.transaction(async (trx) => {
      const steps = await this.runRepository.findStepsForTask(userId, runId, trx)
      const own = steps.filter(
        (step) => isPlainRecord(step.input) && step.input.purpose === 'memory_extraction'
      )
      const processed = own.find(
        (step) => isPlainRecord(step.output) && step.output.status === 'processed'
      )
      if (processed) {
        return null
      }
      const existing = own[0]
      if (existing) {
        return existing.id
      }
      const step = await this.runRepository.appendStep(
        {
          userId,
          taskId: runId,
          kind: 'model',
          input: { purpose: 'memory_extraction' },
          output: null,
          status: 'executing',
        },
        trx
      )
      return step.id
    })
  }

  /** Marks a claimed extraction step processed with its counts (K044). */
  async markMemoryExtractionProcessed(
    userId: string,
    stepId: string,
    output: Record<string, unknown>
  ): Promise<void> {
    await db.transaction(async (trx) => {
      await this.runRepository.updateStep(userId, stepId, { status: 'succeeded', output }, trx)
    })
  }

  /** Conversations for listing (K042): main first, then recent activity. */
  async listConversations(
    userId: string,
    options: { kinds?: readonly ConversationKind[] } = {},
    trx?: TransactionClientContract
  ): Promise<Conversation[]> {
    const kinds = options.kinds
    if (kinds) {
      for (const kind of kinds) {
        if (!CONVERSATION_KINDS.includes(kind)) {
          throw new InvalidConversationRequestException(
            'kinds must contain only known conversation kinds.'
          )
        }
      }
    }
    return this.conversations.listForUser(userId, kinds, trx)
  }

  /**
   * Append one assistant/system/web-sourced message to a conversation the
   * actor owns, touching `last_message_at` in the same transaction.
   * Role, input type and card shape are validated at this boundary
   * (bad values are a 422, never a database CHECK failure).
   */
  async appendMessage(
    actor: Actor,
    input: AppendMessageInput,
    trx?: TransactionClientContract
  ): Promise<Message> {
    if (!MESSAGE_ROLES.includes(input.role)) {
      throw new InvalidMessageException('role must be one of: user, assistant, system.')
    }
    if (!MESSAGE_INPUT_TYPES.includes(input.inputType)) {
      throw new InvalidMessageException('inputType must be one of: text, voice, file.')
    }
    const card = validateCard(input.card)
    if (
      input.attachmentSummary !== undefined &&
      input.attachmentSummary !== null &&
      !isPlainRecord(input.attachmentSummary)
    ) {
      throw new InvalidMessageException('attachmentSummary must be a plain object.')
    }
    if (
      input.channel !== undefined &&
      input.channel !== null &&
      typeof input.channel !== 'string'
    ) {
      throw new InvalidMessageException('channel must be a string.')
    }

    const run = async (client: TransactionClientContract): Promise<Message> => {
      const conversation = await this.getConversationForUser(
        actor.userId,
        input.conversationId,
        client
      )
      const message = await this.messages.createMessage(
        {
          userId: actor.userId,
          conversationId: conversation.id,
          role: input.role,
          channel: input.channel ?? null,
          externalMessageId: null,
          inputType: input.inputType,
          // K041 (SCR-06): user-supplied content is screened for
          // credential-shaped values before it is stored — a detected
          // secret persists only as its redaction. (Channel-sourced
          // messages are screened at ingest instead, on the same
          // detector; this boundary covers the dashboard/append path.)
          // The detector is for user secrets: assistant/system content
          // is stored untouched (those writers never hold user
          // secrets, SCR-02).
          content:
            input.role === 'user' && input.content
              ? this.secretDetector.redact(input.content).redactedText
              : (input.content ?? null),
          attachmentSummary: input.attachmentSummary ?? null,
          card,
          work: input.work ? sealWork(actor.userId, input.work) : null,
        },
        client
      )
      await this.conversations.touchLastMessageAt(
        conversation.id,
        message.createdAt ?? DateTime.now(),
        client
      )
      // K091 (RT-04): tell the owner's open pages after the storing
      // transaction commits — never before the message exists, and
      // never on rollback. Covers assistant replies, web sends, tasks,
      // reminders and approvals; inbound channel messages have their
      // own write path (ChannelMessageService) with the same hook.
      client.after('commit', () => {
        this.liveUpdates.conversationChanged(actor.userId, conversation.id)
      })
      return message
    }

    return trx ? run(trx) : db.transaction(run)
  }

  /**
   * Latest-message summaries for the requested conversations the user
   * owns (K042 list previews), in request order. Two single-query
   * distinct-on picks (R3): `content` is the newest content-bearing
   * message — card-only messages (content null) never shadow real text
   * in a preview (R5); `channel` is the newest message with a stored
   * channel, for the unlinked-since channel-name fallback (R4).
   * Foreign conversation ids contribute no row; `temporary` ids are
   * the caller's to filter (the chats read service never asks).
   */
  async getLatestMessages(
    userId: string,
    conversationIds: readonly string[]
  ): Promise<LatestMessageSummary[]> {
    if (conversationIds.length === 0) {
      return []
    }
    const [contentRows, channelRows] = await Promise.all([
      this.messages.findLatestByConversations(userId, conversationIds, 'content'),
      this.messages.findLatestByConversations(userId, conversationIds, 'channel'),
    ])
    const contentByConversation = new Map(contentRows.map((row) => [row.conversationId, row]))
    const channelByConversation = new Map(channelRows.map((row) => [row.conversationId, row]))

    const summaries: LatestMessageSummary[] = []
    for (const conversationId of conversationIds) {
      const contentMessage = contentByConversation.get(conversationId)
      const channelMessage = channelByConversation.get(conversationId)
      if (!contentMessage && !channelMessage) {
        continue
      }
      summaries.push({
        conversationId,
        role: contentMessage?.role ?? channelMessage!.role,
        channel: channelMessage?.channel ?? null,
        content: contentMessage?.content ?? null,
        createdAt: contentMessage?.createdAt?.toISO() ?? null,
      })
    }
    return summaries
  }

  /**
   * Chronological history of one of the user's conversations, newest page
   * first internally but returned oldest-first. `beforeCursor` pages
   * backwards by the composite `(createdAt, id)` cursor; derive the next
   * cursor from the first returned message. Cards come back as stored
   * stubs, unresolved (K042). A foreign conversation id is a 404.
   */
  async getHistory(
    userId: string,
    conversationId: string,
    options: HistoryOptions = {}
  ): Promise<Message[]> {
    await this.getConversationForUser(userId, conversationId)
    const limit = requireHistoryLimit(options.limit)
    let before: MessageCursor | null = null
    if (options.beforeCursor) {
      const createdAt =
        options.beforeCursor.createdAt instanceof DateTime
          ? options.beforeCursor.createdAt
          : DateTime.fromISO(String(options.beforeCursor.createdAt))
      if (
        !createdAt.isValid ||
        typeof options.beforeCursor.id !== 'string' ||
        options.beforeCursor.id.trim().length === 0
      ) {
        throw new InvalidConversationRequestException(
          'beforeCursor must carry a valid createdAt and id.'
        )
      }
      before = { createdAt, id: options.beforeCursor.id }
    }
    return this.messages.findHistoryPage(userId, conversationId, before, limit)
  }

  /**
   * Run-loop context (K039): the most recent `limit` messages merged
   * chronologically across main + channel + side conversations.
   * `temporary` conversations are always excluded (PRV-03 is absolute:
   * nothing from a temporary chat enters memory/context); read a
   * temporary chat's own messages through `getHistory`. Permission and
   * link state are never cached here (DAC-45) — this reads Postgres
   * directly on every call. The caller sets the hard cap (max 1000);
   * beyond it the oldest messages drop and the latest `limit` remain,
   * chronological.
   */
  async getContextMessages(userId: string, options: ContextMessagesOptions): Promise<Message[]> {
    const limit = requireContextLimit(options.limit)
    return this.messages.findContextMessages(userId, limit)
  }

  /**
   * Records the channel's ID for an assistant message once its first
   * chunk landed (K083, CH-08), so later replies and reactions on that
   * channel message resolve to it. Owner-scoped; a no-op when the
   * message is gone.
   */
  async recordChannelMessageId(
    userId: string,
    messageId: string,
    createdAt: DateTime,
    channel: string,
    externalMessageId: string
  ): Promise<boolean> {
    return this.messages.setExternalMessageId(
      userId,
      messageId,
      createdAt,
      externalMessageId,
      channel
    )
  }

  /** Batch-loads messages by IDs for quote rendering (K083, T204). */
  async getMessagesByIds(userId: string, ids: readonly string[]): Promise<Message[]> {
    return this.messages.findManyByIds(userId, ids)
  }

  /** Batch-loads reactions for a page of messages (K084, T204). */
  async getReactionsForMessages(
    userId: string,
    messageIds: readonly string[]
  ): Promise<MessageReaction[]> {
    return this.reactions.listForMessages(userId, messageIds)
  }

  // --- K046 erasure / purge primitives (owner-scoped, tx-joining) ---

  /** Plain message summaries of one conversation (K046 preview). */
  async listConversationMessages(
    userId: string,
    conversationId: string
  ): Promise<Array<{ id: string; role: string; content: string | null; createdAt: string }>> {
    await this.getConversationForUser(userId, conversationId)
    const rows = await this.messages.findAllForConversation(userId, conversationId)
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      createdAt: row.createdAt?.toISO() ?? row.createdAt.toString(),
    }))
  }

  /** Id + conversation of every message the user owns (K046 everything). */
  async listAllMessageIdsForUser(
    userId: string
  ): Promise<Array<{ id: string; conversationId: string }>> {
    return this.messages.findIdsForUser(userId)
  }

  async countDedupeKeysForUser(userId: string): Promise<number> {
    return this.messages.countDedupeKeysForUser(userId)
  }

  /** Tx-joining bulk delete of messages + their dedupe keys (K046). */
  async deleteMessagesInTransaction(
    userId: string,
    messageIds: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    await this.messages.deleteDedupeByMessageIdsForUser(userId, messageIds, trx)
    // K084: reactions have no FK to the partitioned messages table.
    await this.reactions.deleteByMessageIdsForUser(userId, messageIds, trx)
    return this.messages.deleteByIdsForUser(userId, messageIds, trx)
  }

  /** Tx-joining wipe of every dedupe key of the owner (K046 everything). */
  async deleteAllDedupeKeysInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.messages.deleteAllDedupeKeysForUser(userId, trx)
  }

  /** Tx-joining bulk delete of conversations + their dedupe keys (K046). */
  async deleteConversationsInTransaction(
    userId: string,
    conversationIds: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    await this.messages.deleteDedupeByConversationIdsForUser(userId, conversationIds, trx)
    // K069 (§7.2): permanent deletion drops the conversations'
    // space memberships in this same transaction — and their tasks',
    // since deleting the conversation cascade-deletes its tasks.
    const tasks = await this.runRepository.listTasksForConversations(userId, conversationIds, trx)
    for (const task of tasks) {
      await this.spaceReferences.removeItemByReference('task', task.id, trx)
    }
    for (const conversationId of conversationIds) {
      await this.spaceReferences.removeItemByReference('conversation', conversationId, trx)
    }
    return this.conversations.deleteByIdsForUser(userId, conversationIds, trx)
  }

  /**
   * Retention purge for one user (K046/PRV-07): chunks of 1000 messages
   * past the DB-clock cutoff, each chunk + its dedupe keys in one
   * transaction. Memories built from purged messages remain (the
   * source link is unconsulted — database.md §3).
   */
  async purgeExpiredMessagesForUser(userId: string, retentionDays: number): Promise<number> {
    let total = 0
    for (;;) {
      const deleted = await db.transaction(async (trx) => {
        const chunk = await this.messages.findOldMessageIdsForUser(userId, retentionDays, 1000, trx)
        if (chunk.length === 0) {
          return 0
        }
        const ids = chunk.map((row) => row.id)
        await this.messages.deleteDedupeByMessageIdsForUser(userId, ids, trx)
        await this.reactions.deleteByMessageIdsForUser(userId, ids, trx)
        return this.messages.deleteByIdsForUser(userId, ids, trx)
      })
      total += deleted
      if (deleted === 0) {
        return total
      }
    }
  }

  /** Temporary conversations idle past 24h by the DB clock (K046 sweeper, SO-50). */
  async listAbandonedTemporaryConversations(): Promise<Array<{ id: string; userId: string }>> {
    const rows = await this.conversations.findAbandonedTemporary()
    return rows.map((row) => ({ id: row.id, userId: row.userId }))
  }

  /** Task id+title inside the given conversations (K046 preview items). */
  async listTasksForConversations(
    userId: string,
    conversationIds: string[]
  ): Promise<Array<{ id: string; title: string | null }>> {
    return this.runRepository.listTasksForConversations(userId, conversationIds)
  }

  /** Every task id+title of the owner (K046 everything preview items). */
  async listAllTasksForUser(userId: string): Promise<Array<{ id: string; title: string | null }>> {
    return this.runRepository.listAllTasksForUser(userId)
  }

  /**
   * End one temporary conversation (K046/PRV-03): its messages, dedupe
   * keys, and the conversation row itself are purged in one
   * transaction. Foreign ids 404.
   */
  async purgeTemporaryConversation(userId: string, conversationId: string): Promise<number> {
    return db.transaction(async (trx) => {
      const conversation = await this.conversations.findByIdForUser(userId, conversationId, trx)
      if (!conversation || conversation.kind !== 'temporary') {
        throw new ConversationNotFoundException()
      }
      const messages = await this.messages.findAllForConversation(userId, conversationId, trx)
      const ids = messages.map((row) => row.id)
      await this.messages.deleteDedupeByMessageIdsForUser(userId, ids, trx)
      await this.messages.deleteDedupeByConversationIdsForUser(userId, [conversationId], trx)
      await this.messages.deleteByIdsForUser(userId, ids, trx)
      // K069 (§7.2): the purged temporary chat leaves no grouping —
      // its tasks' memberships go too (the conversation delete
      // cascade-deletes its tasks), resolved before the rows go.
      const tasks = await this.runRepository.listTasksForConversations(
        userId,
        [conversationId],
        trx
      )
      for (const task of tasks) {
        await this.spaceReferences.removeItemByReference('task', task.id, trx)
      }
      await this.conversations.deleteByIdsForUser(userId, [conversationId], trx)
      await this.spaceReferences.removeItemByReference('conversation', conversationId, trx)
      return ids.length
    })
  }

  /** Owner task count (K046 FGT-07 note for the everything scope). */
  async countTasksForUser(userId: string): Promise<number> {
    return this.runRepository.countTasksForUser(userId)
  }

  /**
   * K047-R10 data export reads: conversations/tasks headers here,
   * messages and steps in chunks (the export service streams the
   * archive section by section without materializing it whole).
   * Plain JSON-safe rows; nothing secret-shaped lives here.
   */
  async listExportConversations(userId: string) {
    const conversations = await this.listConversations(userId)
    return conversations.map((conversation) => ({
      id: conversation.id,
      kind: conversation.kind,
      title: conversation.title,
      channelIdentityId: conversation.channelIdentityId,
      createdAt: conversation.createdAt?.toISO() ?? null,
      lastMessageAt: conversation.lastMessageAt?.toISO() ?? null,
    }))
  }

  /** One keyset page of a conversation's messages for the export stream. */
  async listExportMessagesChunk(
    userId: string,
    conversationId: string,
    cursor: MessageCursor | null,
    limit: number
  ): Promise<{ messages: Array<Record<string, unknown>>; nextCursor: MessageCursor | null }> {
    const rows = await this.messages.findAfterCursor(userId, conversationId, cursor, limit)
    const messages = rows.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      inputType: message.inputType,
      channel: message.channel,
      externalMessageId: message.externalMessageId,
      card: message.card,
      attachmentSummary: message.attachmentSummary,
      createdAt: message.createdAt?.toISO() ?? null,
    }))
    const last = rows[rows.length - 1]
    return {
      messages,
      nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
    }
  }

  /** Every task header (steps stream separately, K047-R10). */
  async listExportTasks(userId: string) {
    const tasks = await this.runRepository.listExportTasksForUser(userId)
    return tasks.map((task) => ({
      id: task.id,
      conversationId: task.conversationId,
      goalId: task.goalId,
      title: task.title,
      status: task.status,
      plan: task.plan,
      pausedReason: task.pausedReason,
      unitsSpent: task.unitsSpent,
      startedAt: task.startedAt?.toISO() ?? null,
      finishedAt: task.finishedAt?.toISO() ?? null,
      createdAt: task.createdAt?.toISO() ?? null,
      updatedAt: task.updatedAt?.toISO() ?? null,
    }))
  }

  /** One offset page of a task's steps for the export stream. */
  async listExportStepsChunk(
    userId: string,
    taskId: string,
    offset: number,
    limit: number
  ): Promise<Array<Record<string, unknown>>> {
    const steps = await this.runRepository.findStepsPageForTask(userId, taskId, offset, limit)
    return steps.map((step) => ({
      id: step.id,
      seq: step.seq,
      kind: step.kind,
      status: step.status,
      toolName: step.toolName,
      connectionId: step.connectionId,
      input: step.input,
      output: step.output,
      error: step.error,
      sensitive: step.sensitive,
      attempt: step.attempt,
      idempotencyKey: step.idempotencyKey,
      createdAt: step.createdAt?.toISO() ?? null,
    }))
  }

  /** Task ids inside the given conversations (K046 approval counting). */
  async listTaskIdsForConversations(userId: string, conversationIds: string[]): Promise<string[]> {
    return this.runRepository.listTaskIdsForConversations(userId, conversationIds)
  }

  // -- K052 planned-task doorway -------------------------------------
  // Planned tasks (the tasks module's planner) persist through here:
  // the conversations module owns the `tasks`/`task_steps` rows
  // (ARC-31), so the planning service never touches the run
  // repository or the models directly.

  /** Instance-level task read for the K053 runner/reconciler (job entry points). */
  async findTaskById(taskId: string, trx?: TransactionClientContract): Promise<Task | null> {
    return this.runRepository.findTaskById(taskId, trx)
  }

  /** Planner tasks in the given states across all users (K053 sweeps). */
  async listPlannerTasksByStatuses(statuses: readonly TaskStatus[], limit = 100): Promise<Task[]> {
    return this.runRepository.listPlannerTasksByStatuses(statuses, limit)
  }

  /** Running planner-task count of the owner (BG-04 concurrency). */
  async countRunningPlannerTasks(userId: string, trx?: TransactionClientContract): Promise<number> {
    return this.runRepository.countRunningPlannerTasksForUser(userId, trx)
  }

  /** Stamps `started_at` once (K053 first dispatch); resolves whether it stamped. */
  async stampTaskStarted(
    userId: string,
    taskId: string,
    at: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.runRepository.stampTaskStarted(userId, taskId, at, trx)
  }

  /** Rewrites one step's dependency UUIDs inside the caller's transaction. */
  async updateStepDependsOn(
    userId: string,
    stepId: string,
    dependsOn: string[] | null,
    trx?: TransactionClientContract
  ): Promise<void> {
    await this.runRepository.updateStepDependsOn(userId, stepId, dependsOn, trx)
  }

  /** Skips every still-pending step of a task (K053 cancel). */
  async skipPendingStepsForTask(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<void> {
    await this.runRepository.skipPendingStepsForTask(userId, taskId, trx)
  }

  /** One owned step by id (K053 runner reads), or null. */
  async findStepForUser(
    userId: string,
    stepId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep | null> {
    return this.runRepository.findStepByIdForUser(userId, stepId, trx)
  }

  /** Records one step of a task that adds its steps as it goes (K114). */
  appendTaskStep(record: NewStepRecord): Promise<TaskStep> {
    return db.transaction((trx) => this.runRepository.appendStep(record, trx))
  }

  /** Conditional step transition (K053 runner claims/outcomes, DAC-33). */
  async transitionStep(
    userId: string,
    stepId: string,
    from: readonly TaskStepStatus[],
    patch: Parameters<RunRepository['transitionStep']>[3],
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.runRepository.transitionStep(userId, stepId, from, patch, trx)
  }

  /** The notes of a session's steps live with its message from now on (T306 DC-19). */
  forgetStepNotes(userId: string, taskId: string, trx: TransactionClientContract): Promise<void> {
    return this.runRepository.forgetStepNotes(userId, taskId, trx)
  }

  /** Updates one step row's outcome (K053 runner). */
  async updateStep(
    userId: string,
    stepId: string,
    patch: Parameters<RunRepository['transitionStep']>[3],
    trx?: TransactionClientContract
  ): Promise<void> {
    await this.runRepository.updateStep(userId, stepId, patch, trx)
  }

  /** All steps of one owned task in `seq` order (K052 inspector). */
  async findStepsForTask(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep[]> {
    return this.runRepository.findStepsForTask(userId, taskId, trx)
  }

  /** Every step of the owner bound to one connection (K062 cascade reads). */
  async findStepsByConnectionForUser(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep[]> {
    return this.runRepository.listStepsByConnectionForUser(userId, connectionId, trx)
  }

  /** Every owned task in the given states, newest first (K052 dashboard). */
  async listTasksForUserByStatuses(
    userId: string,
    statuses: readonly TaskStatus[]
  ): Promise<Task[]> {
    return this.runRepository.listTasksForUserByStatuses(userId, statuses)
  }

  /** Linked-task counts per goal id (K052 goals tab): goalId → count. */
  async countTasksForGoals(userId: string, goalIds: string[]): Promise<Record<string, number>> {
    const rows = await this.runRepository.countTasksForGoals(userId, goalIds)
    return Object.fromEntries(rows.map((row) => [row.goalId, row.count]))
  }

  /**
   * Persist one planned task plus its ordered steps in the caller's
   * transaction (K052): the row carries the planner plan verbatim in
   * `plan`; steps land sequentially (`seq` 1..n). Starts no execution
   * — K053's runner owns that.
   */
  async createPlannedTask(
    record: NewTaskRecord & { status: TaskStatus },
    steps: Array<Omit<NewStepRecord, 'userId' | 'taskId'>>,
    trx: TransactionClientContract
  ): Promise<Task> {
    const task = await this.runRepository.createTask(record, trx)
    const created = []
    for (const step of steps) {
      created.push(
        await this.runRepository.appendStep(
          { ...step, userId: record.userId, taskId: task.id },
          trx
        )
      )
    }
    await this.persistStepDependencies(record.userId, created, steps, trx)
    return task
  }

  /**
   * Maps planner dependency indexes to the inserted steps' UUIDs and
   * stores them on `depends_on` (K053): steps written without
   * indexes keep `null` (the sequential default).
   */
  private async persistStepDependencies(
    userId: string,
    created: TaskStep[],
    steps: Array<Omit<NewStepRecord, 'userId' | 'taskId'>>,
    trx: TransactionClientContract
  ): Promise<void> {
    for (const [index, step] of steps.entries()) {
      if (!step.dependsOnIndexes) {
        continue
      }
      const dependsOn = step.dependsOnIndexes
        .map((dep) => created[dep]?.id)
        .filter((id): id is string => typeof id === 'string')
      await this.runRepository.updateStepDependsOn(userId, created[index].id, dependsOn, trx)
    }
  }

  /**
   * Replace a not-yet-started task's steps (K052 re-plan): pending
   * steps are deleted and the new plan's steps appended inside the
   * caller's transaction. Executed steps are never touched.
   */
  async replacePlannedSteps(
    userId: string,
    taskId: string,
    steps: Array<Omit<NewStepRecord, 'userId' | 'taskId'>>,
    trx: TransactionClientContract
  ): Promise<void> {
    await this.runRepository.deletePendingStepsForTask(userId, taskId, trx)
    const created = []
    for (const step of steps) {
      created.push(await this.runRepository.appendStep({ ...step, userId, taskId }, trx))
    }
    await this.persistStepDependencies(userId, created, steps, trx)
  }

  /** Rewrite one task's plan jsonb (K052 re-plan); resolves whether a row changed. */
  async updateTaskPlan(
    userId: string,
    taskId: string,
    plan: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.runRepository.updateTaskPlan(userId, taskId, plan, trx)
  }

  /** Rewrite one task's title (K052 update_task); resolves whether a row changed. */
  async updateTaskTitle(
    userId: string,
    taskId: string,
    title: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.runRepository.updateTaskTitle(userId, taskId, title, trx)
  }

  /**
   * Conditional status transition (K052 pause/resume/cancel, DAC-33):
   * updates only while the task is still in one of `from`; resolves
   * whether the row changed so a lost race reports `false`.
   */
  async transitionTaskStatus(
    userId: string,
    taskId: string,
    from: readonly TaskStatus[],
    to: TaskStatus,
    patch: { pausedReason?: PausedReason | null; finishedAt?: DateTime | null } = {},
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.runRepository.transitionTask(userId, taskId, from, to, patch, trx)
  }
}
