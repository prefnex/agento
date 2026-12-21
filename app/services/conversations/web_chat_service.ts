import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type Message from '#models/message'
import ConversationService from '#services/conversations/conversation_service'
import OutboxService from '#services/queue/outbox_service'
import { assistantTurnJob, BURST_DEBOUNCE_MS } from '#jobs/conversations/assistant_turn_job'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import type { Actor } from '#services/actor'

/**
 * Talking to the assistant from the site (K089, PRV-08): the dashboard
 * twin of the Telegram ingest path. Only the user's own `main` and
 * `side` conversations accept web messages — channel conversations are
 * read-only here and `temporary` ones never take input this way.
 * Anything else (foreign, channel, temporary) is refused as not-found,
 * indistinguishable from a conversation that does not exist (IAM-12).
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
    private outbox: OutboxService
  ) {}

  async sendText(actor: Actor, conversationId: string, text: string): Promise<Message> {
    const conversation = await this.conversations.getConversationForUser(
      actor.userId,
      conversationId
    )
    if (conversation.kind !== 'main' && conversation.kind !== 'side') {
      throw new ConversationNotFoundException()
    }

    return db.transaction(async (trx) => {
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
      await this.outbox.add(
        actor.userId,
        assistantTurnJob.name,
        {
          userId: actor.userId,
          conversationId: conversation.id,
          triggerMessageId: message.id,
        },
        trx,
        { delay: BURST_DEBOUNCE_MS }
      )
      return message
    })
  }
}
