import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import { DeferredJobError, PermanentJobError, defineJob } from '#jobs/define_job'
import {
  ChannelSender,
  PermanentChannelError,
  TransientChannelError,
  splitMessageText,
  validateOutboundButtons,
} from '#contracts/channel_sender'
import { OutboundStateStore, outboundChatKey } from '#contracts/outbound_state_store'
import { DateTime } from 'luxon'
import ActivityService from '#services/activity/activity_service'
import ConversationService from '#services/conversations/conversation_service'
import { ApprovalDispatchGuard } from '#contracts/approval_dispatch_guard'

/**
 * How long a completed `deliveryKey` suppresses replays (24h): a retry
 * after a lost acknowledgement must not send the message twice. The
 * marker lives in the outbound state store, not in Postgres — delivery
 * state rides BullMQ job data per the task (see the delivery service).
 */
const SENT_MARKER_TTL_MS = 24 * 60 * 60 * 1000

/** QL-30 per-chat pacing: at most one send per second to the same chat. */
const PER_CHAT_SPACING_MS = 1000

export const OUTBOUND_KINDS = [
  'link_result',
  'reply',
  'notification',
  'reminder',
  'monitor_expiry',
  'typing',
  'edit',
  'delete',
  'security_notice',
  'reaction',
] as const
export type OutboundJobKind = (typeof OUTBOUND_KINDS)[number]

interface OutboundPayload {
  channel: string
  externalChatId: string
  /** Absent for `typing`/`delete`; required (or linkFallback) otherwise. */
  text?: string
  kind?: OutboundJobKind
  buttons?: Array<{ label: string; callbackData?: string; url?: string }>
  replyToExternalId?: string
  /** Message to edit/delete/react to, for `edit`/`delete`/`reaction` kinds. */
  editMessageId?: string
  /** Emoji for the `reaction` kind (K085); already checked against the channel list. */
  reactionEmoji?: string
  /** Website link appended when no buttons render (CH-03). */
  linkFallback?: string
  /** Caller-provided idempotency key; replays after success no-op. */
  deliveryKey?: string
  /** Enqueue-time pacing reservation (epoch ms); absent = legacy path. */
  reservedAt?: number
  /** Owner for the dead-letter activity entry, when known. */
  userId?: string
  identityId?: string
  /** Approval copy linkage (K040-R9): decided copies close at birth. */
  approvalId?: string
  deliveryId?: string
  /**
   * K083 / CH-08: the stored message this (first) chunk delivers; the
   * landed channel ID is written back onto it after the send.
   */
  sourceMessageId?: string
  sourceMessageCreatedAt?: string
}

/**
 * Resolves the text to send (CH-03): Telegram renders buttons always, so
 * the fallback link only rides along when there are no buttons to carry
 * the action — appended as a plain link line, or standing alone when
 * the message has no text of its own.
 */
function resolveSendText(data: OutboundPayload): string | null {
  const hasText = data.text !== undefined && data.text.trim().length > 0
  const hasButtons = data.buttons !== undefined && data.buttons.length > 0
  if (!hasButtons && data.linkFallback) {
    return hasText ? `${data.text}\n${data.linkFallback}` : data.linkFallback
  }
  return hasText ? (data.text as string) : null
}

/**
 * Records a dead-lettered delivery: one keyed log entry (ids, kind,
 * numeric error code — never message text) plus, when the owner is
 * known, one activity entry (P018). The activity append is
 * best-effort (R10): its failure is logged keyed and swallowed, so a
 * DB hiccup can never turn a permanent failure (or an exhausted
 * transient) back into a retry — the caller always proceeds to fail
 * the job.
 */
async function recordDeadLetter(
  data: OutboundPayload,
  kind: string,
  errorCode: number | undefined,
  reason: string | undefined,
  outcome: 'permanent' | 'exhausted'
): Promise<void> {
  logger.use('app').error(
    {
      channel: data.channel,
      externalChatId: data.externalChatId,
      kind,
      deliveryKey: data.deliveryKey ?? null,
      identityId: data.identityId ?? null,
      errorCode: errorCode ?? null,
      reason: reason ?? null,
      outcome,
    },
    outcome === 'permanent'
      ? 'Channel outbound delivery permanently failed; dead-lettered'
      : 'Channel outbound delivery exhausted its attempts; dead-lettered'
  )
  if (!data.userId) {
    return
  }
  try {
    const activity = await app.container.make(ActivityService)
    await db.transaction(async (trx) => {
      await activity.append(
        { userId: data.userId as string, via: 'channel' },
        {
          action: 'channel.outbound_dead_lettered',
          params: {
            channel: data.channel,
            kind,
            ...(errorCode !== undefined ? { errorCode } : {}),
          },
          decisionSource: 'automatic',
          result: 'failed',
        },
        trx
      )
    })
  } catch (error) {
    logger.use('app').error(
      {
        channel: data.channel,
        externalChatId: data.externalChatId,
        kind,
        deliveryKey: data.deliveryKey ?? null,
        identityId: data.identityId ?? null,
        errorCode: errorCode ?? null,
        reason: 'dead_letter_activity_failed',
      },
      'Channel outbound dead-letter activity entry failed; delivery outcome unchanged'
    )
  }
}

/**
 * Outbound channel message (K035 contract, K036 delivery): the payload a
 * link-code redeem or reply enqueues through the outbox so the actual
 * send happens outside the ingest/dashboard transaction (DAC-22).
 *
 * Versioning: stays at v1. Every K036+ field is optional and `text`
 * became optional for `typing`/`delete` kinds, so pre-K036 v1 payloads
 * (K035 link results) validate unchanged under QL-24 — no
 * `previousVersions` needed. Per-kind requirements (edit targets, text
 * or fallback, button shape) are enforced by the handler as permanent
 * dead-letters, not by the validator, because they depend on the kind
 * combination or on legacy payloads that bypassed the delivery service.
 *
 * Pacing has ONE reservation authority (QL-30): the delivery service
 * reserves the per-chat slot at enqueue and the payload carries it as
 * `reservedAt`. Dispatch *claims* that slot — never re-reserves it;
 * early claim attempts defer attempt-free via {@link DeferredJobError}
 * (BullMQ `moveToDelayed`), so pacing waits never burn the bounded
 * attempts meant for real send errors. Legacy payloads without
 * `reservedAt` (K035 outbox path) keep a dispatch-time space check,
 * deferred the same attempt-free way. On an actual send the job stamps
 * the chat's last-send time, which future reservations build on.
 *
 * Failure mapping: a {@link TransientChannelError} is rethrown so
 * BullMQ retries it after `retryAfterMs` (the worker's backoff strategy
 * honors it, QL-30), bounded by the enqueue's attempts; exhaustion on
 * the final attempt dead-letters like a permanent failure. A
 * {@link PermanentChannelError} (403 blocked, 400 chat not found…) is
 * dead-lettered and thrown as {@link PermanentJobError} so the job
 * fails into the dead-letter state on the first attempt (QL-25).
 * Message text never enters logs.
 */
export const sendOutboundJob = defineJob({
  name: 'channel.telegram.outbound',
  queue: 'outbound',
  version: 1,
  payload: vine.create({
    channel: vine.string().trim().minLength(1),
    externalChatId: vine.string().trim().minLength(1),
    text: vine.string().optional(),
    kind: vine.enum(OUTBOUND_KINDS).optional(),
    buttons: vine
      .array(
        vine.object({
          label: vine.string().trim().minLength(1).maxLength(64),
          callbackData: vine.string().maxLength(64).optional(),
          url: vine.string().optional(),
        })
      )
      .maxLength(8)
      .optional(),
    replyToExternalId: vine.string().trim().minLength(1).optional(),
    editMessageId: vine.string().trim().minLength(1).optional(),
    reactionEmoji: vine.string().trim().minLength(1).maxLength(16).optional(),
    linkFallback: vine.string().optional(),
    deliveryKey: vine.string().trim().minLength(1).optional(),
    reservedAt: vine.number().optional(),
    userId: vine.string().uuid().optional(),
    identityId: vine.string().uuid().optional(),
    approvalId: vine.string().uuid().optional(),
    deliveryId: vine.string().uuid().optional(),
    sourceMessageId: vine.string().uuid().optional(),
    sourceMessageCreatedAt: vine.string().trim().minLength(1).optional(),
  }),
  async handle(data, context) {
    const payload = data as OutboundPayload
    const kind: OutboundJobKind = payload.kind ?? 'reply'
    const sender = await app.container.make(ChannelSender)
    const store = await app.container.make(OutboundStateStore)
    const now = Date.now()
    const chatKey = outboundChatKey(payload.channel, payload.externalChatId)

    if (payload.deliveryKey) {
      const alreadySent = await store.getSentMarker(payload.deliveryKey, now)
      if (alreadySent !== null) {
        logger
          .use('app')
          .debug(
            { channel: payload.channel, kind, deliveryKey: payload.deliveryKey },
            'Channel outbound delivery already completed; replay skipped'
          )
        return
      }
    }

    if (payload.channel !== 'telegram') {
      await recordDeadLetter(payload, kind, undefined, 'unsupported_channel', 'permanent')
      throw new PermanentJobError('Unsupported channel')
    }

    const invalidButtonsReason = validateOutboundButtons(payload.buttons)
    if (invalidButtonsReason !== null) {
      await recordDeadLetter(payload, kind, undefined, invalidButtonsReason, 'permanent')
      throw new PermanentJobError('Invalid outbound buttons')
    }

    // Per-chat pacing at dispatch (QL-30): claim the enqueue-time
    // reservation, or — for legacy unreserved payloads — claim a fresh
    // slot against the last stamped send. Either way an early dispatch
    // defers attempt-free; typing/delete are not messages and skip it.
    const needsPacing = kind !== 'typing' && kind !== 'delete'
    if (needsPacing) {
      if (payload.reservedAt !== undefined) {
        const claim = await store.claimReservedSlot(
          chatKey,
          payload.reservedAt,
          now,
          PER_CHAT_SPACING_MS
        )
        if (!claim.claimed) {
          throw new DeferredJobError(claim.readyAtMs)
        }
      } else {
        const reservation = await store.tryReserveChatSlot(chatKey, now, PER_CHAT_SPACING_MS)
        if (!reservation.reserved) {
          throw new DeferredJobError(now + reservation.retryAfterMs)
        }
      }
    }

    // K040-R9 late-landing copies: an approval copy dispatched after
    // the decision loses its buttons and carries the decided-outcome
    // text instead of arriving stale. Best-effort: a guard failure
    // sends the copy as queued.
    if (
      payload.approvalId &&
      (kind === 'reply' || kind === 'notification' || kind === 'link_result')
    ) {
      try {
        const guard = await app.container.make(ApprovalDispatchGuard)
        const lateText = await guard.resolveLateLandingCopy(payload.approvalId)
        if (lateText !== null) {
          payload.text = lateText
          payload.buttons = undefined
        }
      } catch (error) {
        logger.use('app').warn(
          {
            channel: payload.channel,
            kind,
            errName: error instanceof Error ? error.name : 'UnknownError',
            reason: 'late_landing_guard_failed',
          },
          'Approval late-landing check failed; sending the copy as queued'
        )
      }
    }

    let externalMessageId = payload.editMessageId ?? ''
    // K083: the first chunk's landed ID, for the stored-message write-back.
    let firstExternalMessageId: string | null = null
    try {
      if (kind === 'typing') {
        await sender.sendTyping(payload.externalChatId)
        externalMessageId = 'typing'
      } else if (kind === 'edit') {
        if (!payload.editMessageId) {
          throw new PermanentChannelError({ reason: 'missing_edit_target' })
        }
        const text = resolveSendText(payload)
        if (text === null) {
          throw new PermanentChannelError({ reason: 'missing_text' })
        }
        // Over-long edits split (4096 limit): the first chunk edits the
        // target message; the rest follow as new messages, buttons on
        // the last chunk only.
        const chunks = splitMessageText(text)
        await sender.editText(payload.externalChatId, payload.editMessageId, chunks[0], {
          buttons: chunks.length === 1 ? payload.buttons : undefined,
        })
        for (let index = 1; index < chunks.length; index++) {
          const sent = await sender.sendText(payload.externalChatId, chunks[index], {
            buttons: index === chunks.length - 1 ? payload.buttons : undefined,
          })
          externalMessageId = sent.externalMessageId
        }
      } else if (kind === 'reaction') {
        if (!payload.editMessageId || !payload.reactionEmoji) {
          throw new PermanentChannelError({ reason: 'missing_reaction_target' })
        }
        if (!sender.setReaction) {
          throw new PermanentChannelError({ reason: 'reaction_unsupported' })
        }
        await sender.setReaction(
          payload.externalChatId,
          payload.editMessageId,
          payload.reactionEmoji
        )
      } else if (kind === 'delete') {
        if (!payload.editMessageId) {
          throw new PermanentChannelError({ reason: 'missing_edit_target' })
        }
        await sender.deleteMessage(payload.externalChatId, payload.editMessageId)
      } else {
        const text = resolveSendText(payload)
        if (text === null) {
          throw new PermanentChannelError({ reason: 'missing_text' })
        }
        // Over-long texts split into sequential ≤4096 chunks sent in
        // order from this one job; buttons ride only the last chunk.
        const chunks = splitMessageText(text)
        for (let index = 0; index < chunks.length; index++) {
          const sent = await sender.sendText(payload.externalChatId, chunks[index], {
            buttons: index === chunks.length - 1 ? payload.buttons : undefined,
            replyToExternalId: index === 0 ? payload.replyToExternalId : undefined,
          })
          externalMessageId = sent.externalMessageId
          firstExternalMessageId ??= sent.externalMessageId
        }
      }
    } catch (error) {
      if (error instanceof PermanentChannelError) {
        await recordDeadLetter(payload, kind, error.code, error.reason, 'permanent')
        throw new PermanentJobError('Channel outbound delivery failed permanently')
      }
      if (error instanceof TransientChannelError && context.isFinalAttempt) {
        await recordDeadLetter(payload, kind, error.code, 'transient_exhausted', 'exhausted')
      }
      throw error
    }

    if (needsPacing) {
      await store.stampChatSend(chatKey, Date.now())
    }
    if (payload.deliveryKey) {
      await store.setSentMarker(
        payload.deliveryKey,
        externalMessageId,
        Date.now(),
        SENT_MARKER_TTL_MS
      )
    }

    // K083 / CH-08: write the landed channel ID onto the stored message
    // so a later reply or reaction on it resolves. Best-effort: the send
    // already landed, and a retry would send it twice.
    if (
      firstExternalMessageId &&
      payload.sourceMessageId &&
      payload.sourceMessageCreatedAt &&
      payload.userId
    ) {
      try {
        const conversations = await app.container.make(ConversationService)
        await conversations.recordChannelMessageId(
          payload.userId,
          payload.sourceMessageId,
          DateTime.fromISO(payload.sourceMessageCreatedAt),
          payload.channel,
          firstExternalMessageId
        )
      } catch (error) {
        logger.use('app').warn(
          {
            channel: payload.channel,
            kind,
            errName: error instanceof Error ? error.name : 'UnknownError',
            reason: 'source_message_external_id_record_failed',
          },
          'Sent message external id could not be recorded; the send already landed'
        )
      }
    }

    // K040-R9: record the landed external id on the delivery row so
    // sibling closes can edit this copy later. Best-effort.
    if (payload.deliveryId && externalMessageId) {
      try {
        const guard = await app.container.make(ApprovalDispatchGuard)
        await guard.recordDeliveryExternalMessageId(payload.deliveryId, externalMessageId)
      } catch (error) {
        logger.use('app').warn(
          {
            channel: payload.channel,
            kind,
            errName: error instanceof Error ? error.name : 'UnknownError',
            reason: 'delivery_external_id_record_failed',
          },
          'Approval delivery external id could not be recorded; the send already landed'
        )
      }
    }
  },
})
