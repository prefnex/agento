import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob, PermanentJobError } from '#jobs/define_job'
import ConversationService from '#services/conversations/conversation_service'
import MemoryExtractionService, {
  EXTRACTION_CONVERSATION_KINDS,
} from '#services/memory/memory_extraction_service'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'

/**
 * Automatic memory extraction for one completed turn (K044): enqueued
 * through the outbox from the K039 run completion with the stable
 * BullMQ job id `memory-extract-<runId>` (duplicate deliveries of the
 * same run collapse at the queue) and `attempts: 2` — extraction loss
 * is acceptable, conversation integrity is not, so after the bounded
 * retries the job drops with a keyed warn instead of dead-lettering
 * loudly into the turn pipeline.
 *
 * The kind gate runs here AND at enqueue (run completion) AND inside
 * the extraction service: a `temporary` conversation (PRV-03) never
 * extracts, whatever path delivered the job. No business logic lives
 * here — the handler resolves the service and delegates (ARC-05).
 */
export const memoryExtractionJob = defineJob({
  name: 'memory.extract_from_turn',
  queue: 'interactive',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    conversationId: vine.string().uuid(),
    runId: vine.string().uuid(),
    userMessageIds: vine.array(vine.string().uuid()).minLength(1),
    assistantMessageId: vine.string().uuid(),
  }),
  async handle(data, context) {
    const conversations = await app.container.make(ConversationService)
    let conversation
    try {
      conversation = await conversations.getConversationForUser(data.userId, data.conversationId)
    } catch (error) {
      if (error instanceof ConversationNotFoundException) {
        throw new PermanentJobError('Conversation not found for user')
      }
      throw error
    }
    if (!(EXTRACTION_CONVERSATION_KINDS as readonly string[]).includes(conversation.kind)) {
      return
    }

    const extraction = await app.container.make(MemoryExtractionService)
    try {
      await extraction.extractFromTurn(data)
    } catch (error) {
      if (context.isFinalAttempt) {
        logger.use('app').warn(
          {
            userId: data.userId,
            conversationId: data.conversationId,
            runId: data.runId,
            reason: 'memory_extraction_dropped',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Memory extraction dropped after bounded retries'
        )
        return
      }
      throw error
    }
  },
})
