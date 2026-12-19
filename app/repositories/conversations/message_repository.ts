import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Message from '#models/message'
import MessageDedupeKey from '#models/message_dedupe_key'

export interface NewMessageRecord {
  userId: string
  conversationId: string
  role: string
  channel: string | null
  externalMessageId: string | null
  inputType: string
  content: string | null
  attachmentSummary: Record<string, unknown> | null
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

/**
 * Messages and their dedupe keys (CH-11, DAC-41). `messages` has no unique
 * on `(channel, external_message_id)` (it is headed for partitioning,
 * DAT-23); exactly-once is enforced by `message_dedupe_keys` instead,
 * written in the same transaction as the message.
 */
export default class MessageRepository {
  createMessage(record: NewMessageRecord, trx: TransactionClientContract): Promise<Message> {
    return Message.create(
      {
        userId: record.userId,
        conversationId: record.conversationId,
        role: record.role,
        channel: record.channel,
        externalMessageId: record.externalMessageId,
        inputType: record.inputType,
        content: record.content,
        attachmentSummary: record.attachmentSummary,
        card: null,
      },
      { client: trx }
    )
  }

  /**
   * Insert the dedupe key for one inbound update. The insert runs in a
   * savepoint so a replay (PK conflict, DAC-41) reports `false` without
   * aborting the caller's transaction; the caller decides whether to roll
   * back (the ingest service does, so a replay writes zero rows).
   */
  async insertDedupeKey(
    record: {
      channel: string
      externalChatId: string
      externalMessageId: string
      userId: string
      conversationId: string
      messageId: string | null
    },
    trx: TransactionClientContract
  ): Promise<boolean> {
    try {
      await trx.transaction(async (savepoint) => {
        await MessageDedupeKey.create(
          {
            channel: record.channel,
            externalChatId: record.externalChatId,
            externalMessageId: record.externalMessageId,
            userId: record.userId,
            conversationId: record.conversationId,
            messageId: record.messageId,
          },
          { client: savepoint }
        )
      })
      return true
    } catch (error) {
      if (isUniqueViolation(error)) {
        return false
      }
      throw error
    }
  }
}
