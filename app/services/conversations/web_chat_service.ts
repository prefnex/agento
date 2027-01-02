import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Conversation from '#models/conversation'
import type Message from '#models/message'
import MessageRepository from '#repositories/conversations/message_repository'
import EmailVerificationService from '#services/account/email_verification_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboxService from '#services/queue/outbox_service'
import FileUnderstandingService, {
  CHAT_ATTACHMENT_EXTRACT_JOB_NAME,
  chatAttachmentTempPath,
} from '#services/vault/file_understanding_service'
import VaultService from '#services/vault/vault_service'
import FileTypeMismatchException from '#exceptions/vault/file_type_mismatch_exception'
import UnsupportedFileTypeException from '#exceptions/vault/unsupported_file_type_exception'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'
import {
  assistantTurnJob,
  MORE_FILES_WAIT_MS,
  WEB_BURST_DEBOUNCE_MS,
} from '#jobs/conversations/assistant_turn_job'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import type { Actor } from '#services/actor'

/** One uploaded file as handed over by the controller (plain data, ARC-02). */
export interface WebChatUploadFile {
  tmpPath: string
  fileName: string
  mimeType: string | null
  size: number
}

/**
 * The full declared type of a multipart file. The body parser splits it,
 * and half of it (`application`) never matches the content (ACC-33).
 */
export function uploadedMimeType(file: { type?: string; subtype?: string }): string {
  return file.type && file.subtype ? `${file.type}/${file.subtype}` : 'application/octet-stream'
}

/** `message_dedupe_keys.channel` of messages the app names itself (T109 API-33). */
const APP_DEDUPE_CHANNEL = 'app'

/** A turn writes only a few messages, so its answer is among these. */
const REPLY_LOOKUP_LIMIT = 50

/** Rolls back the message that lost the race for its `clientMessageId`. */
class DuplicateMessageSignal extends Error {}

/** PRV-08: the site and the app write in these; other kinds are read-only there. */
export function acceptsWebMessages(kind: string): boolean {
  return kind === 'main' || kind === 'side'
}

/**
 * Talking to the assistant from the site and the app (K089, PRV-08): the dashboard
 * twin of the Telegram ingest path. Only the user's own `main` and
 * `side` conversations accept web messages — channel conversations are
 * read-only here and `temporary` ones never take input this way.
 * Anything else (foreign, channel, temporary) is refused as not-found,
 * indistinguishable from a conversation that does not exist (IAM-12).
 * An unverified email is refused first (ACC-14).
 *
 * The user message and the `assistant.turn` dispatch commit in ONE
 * transaction through the outbox (QL-20), with the same burst debounce
 * as Telegram (QL-12) so rapid sends merge into one turn exactly as on
 * the channel.
 */
@inject()
export default class WebChatService {
  constructor(
    private conversations: ConversationService,
    private outbox: OutboxService,
    private understanding: FileUnderstandingService,
    private vault: VaultService,
    private emailVerification: EmailVerificationService,
    private messages: MessageRepository
  ) {}

  /**
   * Stores a message once per `clientMessageId` (API-33): the id is claimed
   * in the message's own transaction, so a repeat, even at the same time,
   * returns the stored message and queues nothing.
   */
  private async storeOnce(
    actor: Actor,
    conversationId: string,
    clientMessageId: string | undefined,
    store: (trx: TransactionClientContract) => Promise<Message>
  ): Promise<Message> {
    if (!clientMessageId) {
      return db.transaction(store)
    }

    const key = {
      channel: APP_DEDUPE_CHANNEL,
      externalChatId: conversationId,
      externalMessageId: clientMessageId,
    }
    const sent = await this.messages.findByDedupeKey(actor.userId, key)
    if (sent) {
      return sent
    }
    try {
      return await db.transaction(async (trx) => {
        const message = await store(trx)
        const claimed = await this.messages.insertDedupeKey(
          { ...key, userId: actor.userId, conversationId, messageId: message.id },
          trx
        )
        if (!claimed) {
          throw new DuplicateMessageSignal()
        }
        return message
      })
    } catch (error) {
      const winner =
        error instanceof DuplicateMessageSignal
          ? await this.messages.findByDedupeKey(actor.userId, key)
          : null
      if (!winner) {
        throw error
      }
      return winner
    }
  }

  /** The user's own main/side conversation, or a hiding 404 (PRV-08). */
  private async loadWebConversation(actor: Actor, conversationId: string): Promise<Conversation> {
    const conversation = await this.conversations.getConversationForUser(
      actor.userId,
      conversationId
    )
    if (!acceptsWebMessages(conversation.kind)) {
      throw new ConversationNotFoundException()
    }
    return conversation
  }

  /** The checks of a message, for a voice conversation that writes later (T308). */
  async assertCanWrite(actor: Actor, conversationId: string): Promise<void> {
    await this.emailVerification.assertVerifiedForUser(actor.userId)
    await this.loadWebConversation(actor, conversationId)
  }

  /** Keeps what was said in a voice conversation, and starts no turn (P005 ACC-40). */
  async storeSpoken(
    actor: Actor,
    conversationId: string,
    role: 'user' | 'assistant',
    text: string
  ): Promise<string> {
    const message = await this.conversations.appendMessage(actor, {
      conversationId,
      role,
      channel: null,
      inputType: role === 'user' ? 'voice' : 'text',
      content: text,
    })
    return message.id
  }

  /** The newest messages with words in them, oldest first. */
  async recentWords(
    actor: Actor,
    conversationId: string,
    limit: number
  ): Promise<{ role: string; inputType: string; text: string }[]> {
    const messages = await this.conversations.getHistory(actor.userId, conversationId, { limit })
    return messages.flatMap(({ role, inputType, content, card }) =>
      content?.trim() && !card ? [{ role, inputType, text: content.trim() }] : []
    )
  }

  /** Starts the ordinary turn for a message that is already stored. */
  async requestReply(actor: Actor, conversationId: string, messageId: string): Promise<void> {
    await db.transaction((trx) => this.queueTurn(actor, conversationId, messageId, trx))
  }

  /** What the assistant wrote after a message, or null while it has not. */
  async findReply(actor: Actor, conversationId: string, messageId: string): Promise<string | null> {
    const asked = await this.conversations.findMessageForUser(actor.userId, messageId)
    if (!asked) return null
    const after = await this.messages.findAfterCursor(
      actor.userId,
      conversationId,
      { createdAt: asked.createdAt, id: asked.id },
      REPLY_LOOKUP_LIMIT
    )
    // A card is something to press; the words that go with it come after it.
    const reply = after.find(
      ({ role, card, content }) => role === 'assistant' && !card && content?.trim()
    )
    return reply?.content ?? null
  }

  private async queueTurn(
    actor: Actor,
    conversationId: string,
    messageId: string,
    trx: TransactionClientContract,
    delay = WEB_BURST_DEBOUNCE_MS
  ): Promise<void> {
    await this.outbox.add(
      actor.userId,
      assistantTurnJob.name,
      {
        userId: actor.userId,
        conversationId,
        triggerMessageId: messageId,
        deviceId: actor.deviceId,
      },
      trx,
      { delay }
    )
  }

  async sendText(
    actor: Actor,
    conversationId: string,
    text: string,
    clientMessageId?: string
  ): Promise<Message> {
    await this.emailVerification.assertVerifiedForUser(actor.userId)
    const conversation = await this.loadWebConversation(actor, conversationId)

    return this.storeOnce(actor, conversation.id, clientMessageId, async (trx) => {
      const message = await this.conversations.appendMessage(
        actor,
        {
          conversationId: conversation.id,
          role: 'user',
          channel: null,
          inputType: 'text',
          content: text,
        },
        trx
      )
      await this.queueTurn(actor, conversation.id, message.id, trx)
      return message
    })
  }

  /**
   * Send a file from the site (K090, ACC-33): the dashboard twin of a
   * Telegram file message. The upload is refused BEFORE anything is
   * stored when its declared size exceeds the active cap
   * (`min(vault max file size, maxInputBytes)` — the telegram ceiling
   * does not apply here) or when its bytes do not sniff as the claimed
   * type. On accept: the message, the persisted temp bytes, the
   * extraction leg (immediately) and the debounced turn commit in one
   * transaction, mirroring `telegram_inbound_job`. The file is NOT
   * saved to the vault (VLT-02) — temp bytes only, deleted after the
   * reply by the run loop's cleanup.
   */
  async sendFile(
    actor: Actor,
    conversationId: string,
    file: WebChatUploadFile,
    {
      caption,
      clientMessageId,
      hasMore = false,
    }: {
      caption?: string | null
      clientMessageId?: string
      /** Others follow it, and the reply is to all of them (ACC-51). */
      hasMore?: boolean
    } = {}
  ): Promise<Message> {
    await this.emailVerification.assertVerifiedForUser(actor.userId)
    const conversation = await this.loadWebConversation(actor, conversationId)

    const limits = await this.understanding.limits()
    const vaultCap = await this.vault.maxFileSizeBytes()
    const cap = Math.min(vaultCap, limits.maxInputBytes)
    if (file.size > cap) {
      throw new InvalidWebChatFileException('too_large')
    }

    let bytes: Buffer
    try {
      bytes = await readFile(file.tmpPath)
    } catch {
      throw new InvalidWebChatFileException('file_required')
    }
    if (bytes.length > cap) {
      throw new InvalidWebChatFileException('too_large')
    }

    let sniffedMime: string
    try {
      const sniffed = await this.understanding.sniffChatUpload({
        bytes,
        fileName: file.fileName,
        mimeType: file.mimeType,
      })
      sniffedMime = sniffed.mimeType
    } catch (error) {
      if (error instanceof FileTypeMismatchException) {
        throw new InvalidWebChatFileException('type_mismatch')
      }
      if (error instanceof UnsupportedFileTypeException) {
        throw new InvalidWebChatFileException('unsupported_type')
      }
      throw error
    }

    const trimmedCaption = caption?.trim() ? caption.trim() : null

    return this.storeOnce(actor, conversation.id, clientMessageId, async (trx) => {
      const message = await this.conversations.appendMessage(
        actor,
        {
          conversationId: conversation.id,
          role: 'user',
          channel: null,
          inputType: 'file',
          content: trimmedCaption,
          attachmentSummary: {
            file_name: file.fileName,
            mime_type: sniffedMime,
            source: 'upload',
          },
        },
        trx
      )

      // Persist the bytes where the extraction leg will read them
      // (request tmp files do not survive to the cpu job). Written
      // inside this transaction, before the outbox commit can fire
      // the leg; a rollback leaves only an orphan temp the sweeper
      // reclaims.
      const tempPath = chatAttachmentTempPath(message.id)
      await mkdir(dirname(tempPath), { recursive: true })
      await writeFile(tempPath, bytes)

      await this.outbox.add(
        actor.userId,
        CHAT_ATTACHMENT_EXTRACT_JOB_NAME,
        {
          userId: actor.userId,
          messageId: message.id,
          source: 'upload',
          fileName: file.fileName,
          mimeType: sniffedMime,
          fileSize: bytes.length,
        },
        trx,
        { attempts: 2, jobId: `chat-extract-${message.id}` }
      )
      await this.queueTurn(
        actor,
        conversation.id,
        message.id,
        trx,
        hasMore ? MORE_FILES_WAIT_MS : undefined
      )
      return message
    })
  }
}
