import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { DeferredJobError, PermanentJobError, defineJob } from '#jobs/define_job'
import ConversationService from '#services/conversations/conversation_service'
import AssistantRunService from '#services/conversations/assistant_run_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'

/**
 * Burst-merge debounce (QL-12): the job is dispatched with this delay
 * after ingest, and re-checks on pickup — a newer user message younger
 * than the window joins this turn instead of starting its own.
 */
export const BURST_DEBOUNCE_MS = 1200

/**
 * On the site and in the app the user sends one whole message, and the page
 * shows it at once, so the reply does not wait for more (QL-12). What comes
 * before the first word still joins the turn.
 */
export const WEB_BURST_DEBOUNCE_MS = 250

/**
 * A file the user sent with others: the last one of them starts the reply. This is
 * only how long the reply waits when that one never comes (P005 ACC-51).
 */
export const MORE_FILES_WAIT_MS = 60_000

/**
 * Burst max wait (K039-Q3): once the OLDEST pending user message is
 * this old, the turn starts regardless of fresher arrivals — a steady
 * stream of messages can never starve the reply indefinitely.
 */
export const MAX_BURST_WAIT_MS = 10_000

/** How soon a lock-busy turn retries its pickup (attempt-free). */
const LOCK_BUSY_RETRY_MS = 1000

/**
 * One assistant turn (K039): burst-merge check, then the run loop
 * under the conversation lock. Enqueued by the Telegram inbound job
 * with a {@link BURST_DEBOUNCE_MS} delay; a pickup that finds a fresher
 * user message defers attempt-free to the end of that message's
 * window, so rapid bursts collapse into one turn and one reply
 * (QL-12/OVR-42). A lock-busy pickup defers likewise — serialization
 * beyond the lock is the lock service's job (QL-13), and waiting for
 * it must not burn the turn's real attempts.
 */
export const assistantTurnJob = defineJob({
  name: 'assistant.turn',
  queue: 'interactive',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    conversationId: vine.string().uuid(),
    triggerMessageId: vine.string().uuid().optional(),
    deviceId: vine.string().uuid().optional(),
  }),
  async handle(data) {
    const conversations = await app.container.make(ConversationService)

    let conversation
    try {
      conversation = await conversations.getConversationForUser(data.userId, data.conversationId)
    } catch (error) {
      if (error instanceof ConversationNotFoundException) {
        // Foreign or unknown conversation: this payload can never
        // succeed, so it dead-letters instead of retrying (QL-25).
        throw new PermanentJobError('Conversation not found for user')
      }
      throw error
    }

    // Burst window (QL-12): while the newest message is a user message
    // younger than the debounce, more may be on their way — defer
    // attempt-free until the window after it closes. Nothing has
    // streamed yet at this point, so joining is always safe. The
    // oldest pending message caps the wait (K039-Q3): past
    // MAX_BURST_WAIT_MS the turn starts whatever arrived since.
    const debounceMs = conversation.channelIdentityId ? BURST_DEBOUNCE_MS : WEB_BURST_DEBOUNCE_MS
    const history = await conversations.getHistory(data.userId, data.conversationId, {
      limit: 200,
    })
    const lastAssistantIndex = history.reduce(
      (found, message, index) => (message.role === 'assistant' ? index : found),
      -1
    )
    const pendingUsers = history
      .slice(lastAssistantIndex + 1)
      .filter((message) => message.role === 'user')
    const nowMs = Date.now()
    const oldestPending = pendingUsers[0]
    const withinMaxWait =
      oldestPending === undefined || nowMs - oldestPending.createdAt.toMillis() < MAX_BURST_WAIT_MS
    const last = history[history.length - 1]
    if (withinMaxWait && last && last.role === 'user') {
      const wakeAtMs = last.createdAt.toMillis() + debounceMs
      if (wakeAtMs > nowMs) {
        throw new DeferredJobError(Math.max(wakeAtMs, nowMs + 50))
      }
    }

    const outbound = await app.container.make(OutboundDeliveryService)
    const identity = conversation.channelIdentityId
      ? await outbound.findOutboundIdentityById(data.userId, conversation.channelIdentityId)
      : null
    if (conversation.channelIdentityId && !identity) {
      // K039-R12: fail closed. A channel conversation whose identity
      // cannot be resolved must never append + consume + complete a
      // reply nobody can deliver — the job fails visibly (retry, then
      // dead-letter) instead of silently swallowing the turn.
      throw new Error(
        `Channel identity ${conversation.channelIdentityId} is not resolvable for conversation ${data.conversationId}`
      )
    }

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: data.userId,
      conversationId: data.conversationId,
      triggerMessageId: data.triggerMessageId ?? null,
      deviceId: data.deviceId,
      identity,
    })

    if (outcome === 'lock_busy') {
      throw new DeferredJobError(Date.now() + LOCK_BUSY_RETRY_MS)
    }
  },
})
