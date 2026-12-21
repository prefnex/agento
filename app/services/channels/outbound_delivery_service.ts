import { randomInt, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import type { OutboundButton } from '#contracts/channel_adapter'
import {
  ChannelSender,
  PermanentChannelError,
  TransientChannelError,
  splitMessageText,
  validateOutboundButtons,
} from '#contracts/channel_sender'
import { OutboundStateStore, outboundChatKey } from '#contracts/outbound_state_store'
import { sendOutboundJob, type OutboundJobKind } from '#jobs/channels/send_outbound_job'
import OutboxService from '#services/queue/outbox_service'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'

/**
 * QL-30 per-chat pacing: at most one send per second to the same chat.
 * This service is the single reservation authority — it reserves the
 * slot at enqueue (the payload carries it as `reservedAt`) and the job
 * only claims it at dispatch and stamps the actual send.
 */
export const PER_CHAT_SPACING_MS = 1000

/** Bounded attempts for a queued send, honoring `retry_after` (QL-30). */
export const OUTBOUND_ATTEMPTS = 5

/** Bot-wide send ceiling for direct (streamed) sends (QL-30). */
export const GLOBAL_SEND_LIMIT = 30
export const GLOBAL_WINDOW_MS = 1000

/** Transient retries inside one streaming operation, after the first try. */
const STREAM_TRANSIENT_RETRIES = 3

/**
 * The identity fields delivery routing needs (OVR-14). Structural on
 * purpose: K039/K040 pass the rows they already resolved, and the
 * service stays channel-generic (CH-04) — `channel`/`externalId` only
 * ever reach the payload.
 */
export interface OutboundIdentity {
  id: string
  userId: string
  channel: string
  externalId: string
  notificationsEnabled: boolean
  approvalsEnabled: boolean
}

export type OutboundSendKind = Extract<
  OutboundJobKind,
  'link_result' | 'reply' | 'notification' | 'reminder' | 'monitor_expiry' | 'security_notice'
>

export interface SendOptions {
  kind?: OutboundSendKind
  buttons?: readonly OutboundButton[]
  replyToExternalId?: string
  linkFallback?: string
  /** Caller-provided idempotency key; a fresh UUID is minted when absent. */
  deliveryKey?: string
  /**
   * Approval seam (K040): when true, the send is dropped unless the
   * identity accepts approvals on this channel (OVR-14). K040's
   * enqueue-time decision; this service only enforces it.
   */
  respectApprovalsPref?: boolean
  /** Writes the outbox rows inside the caller's transaction (DAC-22). */
  trx?: TransactionClientContract
  /**
   * Approval copy linkage (K040-R9): carried into the outbound
   * payload so dispatch can close late-landing copies and record the
   * landed external id on the delivery row.
   */
  approvalId?: string
  deliveryId?: string
  /**
   * The stored message this send delivers (K083, CH-08): the first
   * chunk's landed channel ID is written back onto it, so a later reply
   * or reaction on that channel message resolves to it.
   */
  sourceMessage?: { id: string; createdAt: DateTime }
}

export type SendResult =
  | { status: 'queued'; deliveryKey: string; delayMs: number; chunkCount: number }
  | { status: 'dropped'; reason: 'notifications_disabled' | 'approvals_disabled' }

/** Buttons failed the channel limits at enqueue (see `validateOutboundButtons`). */
export class InvalidOutboundButtonsError extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(`Invalid outbound buttons: ${reason}`)
    this.name = 'InvalidOutboundButtonsError'
    this.reason = reason
  }
}

/** The identity's channel has no sender on the direct (streaming) path. */
export class UnsupportedChannelError extends Error {
  readonly channel: string

  constructor(channel: string) {
    super(`Unsupported channel for streaming delivery: ${channel}`)
    this.name = 'UnsupportedChannelError'
    this.channel = channel
  }
}

/** The stream produced no non-empty snapshot, so nothing was sent. */
export class EmptyStreamError extends Error {
  constructor() {
    super('Outbound stream produced no content to send')
    this.name = 'EmptyStreamError'
  }
}

/**
 * The snapshot producer threw mid-stream. The latest snapshot was
 * landed as a final edit first (no silent loss, no partial garbage
 * beyond what the producer already emitted); the caller replies with
 * its error message as a NEW message.
 */
export class StreamFailedError extends Error {
  readonly cause: unknown

  constructor(cause: unknown) {
    super('Outbound stream producer failed')
    this.name = 'StreamFailedError'
    this.cause = cause
  }
}

export interface StreamReplyOptions {
  buttons?: readonly OutboundButton[]
  replyToExternalId?: string
  /** Minimum spacing between sends/edits to the chat (QL-45 default: ~1s). */
  intervalMs?: number
}

export interface StreamReplyResult {
  /** The first (streamed) message's external id. */
  externalMessageId: string
  /** How many ≤4096-char messages the complete text was split into. */
  chunkCount: number
}

function assertValidButtons(buttons: readonly OutboundButton[] | undefined): void {
  const reason = validateOutboundButtons(buttons)
  if (reason !== null) {
    throw new InvalidOutboundButtonsError(reason)
  }
}

function channelErrorCode(error: unknown): number | undefined {
  if (error instanceof TransientChannelError || error instanceof PermanentChannelError) {
    return error.code
  }
  return undefined
}

/**
 * Delivery policy for channel outbound messages (CH-15..17, OVR-14):
 * resolves an identity to its chat, applies the notification/approval
 * routing preferences, reserves the per-chat pacing slot, and writes
 * the send to the outbox — the actual Telegram call happens in the
 * `outbound` queue job (`send_outbound_job`), never in the caller's
 * transaction. K035 confirmations keep their existing direct outbox
 * path; K039/K040 goes through here.
 */
@inject()
export default class OutboundDeliveryService {
  private nowFn: () => number = () => Date.now()
  private sleepFn: (ms: number) => Promise<void> = (ms) => {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, ms)
    return promise
  }

  constructor(
    private outbox: OutboxService,
    private sender: ChannelSender,
    private store: OutboundStateStore,
    private identities: ChannelIdentityRepository
  ) {}

  /** Owner identity count (K046 everything preview). */
  async countIdentitiesForUser(userId: string): Promise<number> {
    return this.identities.countForUser(userId)
  }

  /** Tx-joining wipe of every linked identity (K046 everything scope). */
  async deleteAllIdentitiesInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.identities.deleteAllForUser(userId, trx)
  }

  /**
   * Resolves one of the user's channel identities to its delivery
   * routing fields (K039 run loop): owner-scoped, so a foreign
   * identity id reads as absent.
   */
  async findOutboundIdentityById(
    userId: string,
    identityId: string
  ): Promise<OutboundIdentity | null> {
    const identity = await this.identities.findByIdForUser(identityId, userId)
    if (!identity) {
      return null
    }
    return {
      id: identity.id,
      userId: identity.userId,
      channel: identity.channel,
      externalId: identity.externalId,
      notificationsEnabled: identity.notificationsEnabled,
      approvalsEnabled: identity.approvalsEnabled,
    }
  }

  private toOutboundIdentity(identity: {
    id: string
    userId: string
    channel: string
    externalId: string
    notificationsEnabled: boolean
    approvalsEnabled: boolean
  }): OutboundIdentity {
    return {
      id: identity.id,
      userId: identity.userId,
      channel: identity.channel,
      externalId: identity.externalId,
      notificationsEnabled: identity.notificationsEnabled,
      approvalsEnabled: identity.approvalsEnabled,
    }
  }

  /** All of the user's outbound identities (K040 approval routing, OVR-14). */
  async listOutboundIdentitiesForUser(userId: string): Promise<OutboundIdentity[]> {
    const identities = await this.identities.findAllForUser(userId)
    return identities.map((identity) => this.toOutboundIdentity(identity))
  }

  /** Resolves a sender by channel + external id (K040 callback routing). */
  async findOutboundIdentityByChannelExternalId(
    channel: string,
    externalId: string
  ): Promise<OutboundIdentity | null> {
    const identity = await this.identities.findByChannelAndExternalId(channel, externalId)
    return identity ? this.toOutboundIdentity(identity) : null
  }

  /**
   * Queues an edit of an already-sent message (K040 closing sibling
   * approval copies, APR-24): same pacing reservation as `send`, one
   * outbox row of kind `edit` targeting the external message. Buttons
   * ride along only when provided — omitting them removes the buttons.
   */
  async edit(
    identity: OutboundIdentity,
    externalMessageId: string,
    text: string,
    options: {
      buttons?: readonly OutboundButton[]
      deliveryKey?: string
      trx?: TransactionClientContract
    } = {}
  ): Promise<{ deliveryKey: string; delayMs: number }> {
    assertValidButtons(options.buttons)
    const deliveryKey = options.deliveryKey ?? randomUUID()
    const chatKey = outboundChatKey(identity.channel, identity.externalId)
    const enqueue = async (trx: TransactionClientContract): Promise<number> => {
      const now = this.nowFn()
      const slotMs = await this.store.reserveChatSlot(chatKey, now, PER_CHAT_SPACING_MS)
      const delayMs = Math.max(0, slotMs - now)
      await this.outbox.add(
        identity.userId,
        sendOutboundJob.name,
        {
          channel: identity.channel,
          externalChatId: identity.externalId,
          text,
          kind: 'edit',
          editMessageId: externalMessageId,
          buttons: options.buttons,
          deliveryKey,
          reservedAt: slotMs,
          userId: identity.userId,
          identityId: identity.id,
        },
        trx,
        { delay: delayMs, attempts: OUTBOUND_ATTEMPTS }
      )
      return delayMs
    }
    const delayMs = options.trx
      ? await enqueue(options.trx)
      : await db.transaction(async (trx) => enqueue(trx))
    return { deliveryKey, delayMs }
  }

  /**
   * Queues the assistant's reaction on a channel message (K085, CH-15):
   * one outbox row of kind `reaction`, with the same per-chat pacing
   * reservation as `edit`, so a reaction never jumps the queue or
   * ignores `retry_after`. Joins the caller's transaction when given,
   * so the stored reaction and its delivery commit together.
   */
  async react(
    identity: OutboundIdentity,
    externalMessageId: string,
    emoji: string,
    options: { deliveryKey?: string; trx?: TransactionClientContract } = {}
  ): Promise<{ deliveryKey: string; delayMs: number }> {
    const deliveryKey = options.deliveryKey ?? randomUUID()
    const chatKey = outboundChatKey(identity.channel, identity.externalId)
    const enqueue = async (trx: TransactionClientContract): Promise<number> => {
      const now = this.nowFn()
      const slotMs = await this.store.reserveChatSlot(chatKey, now, PER_CHAT_SPACING_MS)
      const delayMs = Math.max(0, slotMs - now)
      await this.outbox.add(
        identity.userId,
        sendOutboundJob.name,
        {
          channel: identity.channel,
          externalChatId: identity.externalId,
          kind: 'reaction',
          editMessageId: externalMessageId,
          reactionEmoji: emoji,
          deliveryKey,
          reservedAt: slotMs,
          userId: identity.userId,
          identityId: identity.id,
        },
        trx,
        { delay: delayMs, attempts: OUTBOUND_ATTEMPTS }
      )
      return delayMs
    }
    const delayMs = options.trx
      ? await enqueue(options.trx)
      : await db.transaction(async (trx) => enqueue(trx))
    return { deliveryKey, delayMs }
  }

  /** Test seam (MailService precedent): fake clock + sleeper, returns a restore fn. */
  setClockForTesting(nowFn: () => number, sleepFn: (ms: number) => Promise<void>): () => void {
    const previousNow = this.nowFn
    const previousSleep = this.sleepFn
    this.nowFn = nowFn
    this.sleepFn = sleepFn
    return () => {
      this.nowFn = previousNow
      this.sleepFn = previousSleep
    }
  }

  /**
   * Queues a text send for an identity. `notification` sends are
   * dropped (with a keyed log line, nothing user-facing) when the
   * identity disabled notifications on this channel (OVR-14);
   * transactional kinds (`link_result`, `reply`, `security_notice`)
   * bypass that pref.
   * Invalid buttons throw {@link InvalidOutboundButtonsError} before
   * anything is queued. Text over the 4096 limit splits into sequential
   * chunks — one job each, each with its own reserved pacing slot, in
   * order; buttons and the link fallback ride only the last chunk.
   * `delayMs` is the first chunk's pacing hold.
   */
  async send(
    identity: OutboundIdentity,
    text: string,
    options: SendOptions = {}
  ): Promise<SendResult> {
    assertValidButtons(options.buttons)
    const kind: OutboundSendKind = options.kind ?? 'reply'

    if (
      (kind === 'notification' || kind === 'reminder' || kind === 'monitor_expiry') &&
      !identity.notificationsEnabled
    ) {
      logger.use('app').warn(
        {
          identityId: identity.id,
          channel: identity.channel,
          reason: 'notifications_disabled',
        },
        'Channel notification dropped: notifications disabled for this identity'
      )
      return { status: 'dropped', reason: 'notifications_disabled' }
    }

    if (options.respectApprovalsPref && !identity.approvalsEnabled) {
      logger.use('app').warn(
        {
          identityId: identity.id,
          channel: identity.channel,
          reason: 'approvals_disabled',
        },
        'Channel outbound dropped: approvals disabled for this identity'
      )
      return { status: 'dropped', reason: 'approvals_disabled' }
    }

    const baseDeliveryKey = options.deliveryKey ?? randomUUID()
    const chunks = splitMessageText(text)
    const chatKey = outboundChatKey(identity.channel, identity.externalId)
    let firstDelayMs = 0

    const enqueueChunk = async (
      trx: TransactionClientContract,
      chunk: string,
      index: number
    ): Promise<void> => {
      const now = this.nowFn()
      const slotMs = await this.store.reserveChatSlot(chatKey, now, PER_CHAT_SPACING_MS)
      const delayMs = Math.max(0, slotMs - now)
      if (index === 0) {
        firstDelayMs = delayMs
      }
      const isLast = index === chunks.length - 1
      await this.outbox.add(
        identity.userId,
        sendOutboundJob.name,
        {
          channel: identity.channel,
          externalChatId: identity.externalId,
          text: chunk,
          kind,
          buttons: isLast ? options.buttons : undefined,
          replyToExternalId: index === 0 ? options.replyToExternalId : undefined,
          linkFallback: isLast ? options.linkFallback : undefined,
          deliveryKey: chunks.length === 1 ? baseDeliveryKey : `${baseDeliveryKey}#${index}`,
          reservedAt: slotMs,
          userId: identity.userId,
          identityId: identity.id,
          approvalId: isLast ? options.approvalId : undefined,
          deliveryId: isLast ? options.deliveryId : undefined,
          sourceMessageId: index === 0 ? options.sourceMessage?.id : undefined,
          sourceMessageCreatedAt:
            index === 0 ? (options.sourceMessage?.createdAt.toISO() ?? undefined) : undefined,
        },
        trx,
        { delay: delayMs, attempts: OUTBOUND_ATTEMPTS }
      )
    }

    if (options.trx) {
      for (const [index, chunk] of chunks.entries()) {
        await enqueueChunk(options.trx, chunk, index)
      }
    } else {
      await db.transaction(async (trx) => {
        for (const [index, chunk] of chunks.entries()) {
          await enqueueChunk(trx, chunk, index)
        }
      })
    }

    return {
      status: 'queued',
      deliveryKey: baseDeliveryKey,
      delayMs: firstDelayMs,
      chunkCount: chunks.length,
    }
  }

  /**
   * Queues the "typing…" indicator through the same outbound pipeline
   * (QL-41, CH-16). The run loop (K039) calls this at processing start;
   * typing is not a message, so it takes no pacing slot.
   */
  async sendTyping(identity: OutboundIdentity): Promise<{ deliveryKey: string }> {
    const deliveryKey = randomUUID()
    await db.transaction(async (trx) => {
      await this.outbox.add(
        identity.userId,
        sendOutboundJob.name,
        {
          channel: identity.channel,
          externalChatId: identity.externalId,
          kind: 'typing',
          deliveryKey,
          userId: identity.userId,
          identityId: identity.id,
        },
        trx,
        { attempts: OUTBOUND_ATTEMPTS }
      )
    })
    return { deliveryKey }
  }

  /**
   * Runs one streaming sender operation with transient retries: a
   * {@link TransientChannelError} sleeps its `retryAfterMs` (or the
   * spacing interval) and retries the same operation, up to
   * {@link STREAM_TRANSIENT_RETRIES} retries; permanent errors and
   * exhausted transients surface as-is.
   */
  private async withTransientRetry<T>(operation: () => Promise<T>): Promise<T> {
    let failures = 0
    for (;;) {
      try {
        return await operation()
      } catch (error) {
        if (!(error instanceof TransientChannelError) || failures >= STREAM_TRANSIENT_RETRIES) {
          throw error
        }
        failures++
        await this.sleepFn(error.retryAfterMs ?? PER_CHAT_SPACING_MS)
      }
    }
  }

  /**
   * Waits until both pacing authorities allow the next streamed
   * send/edit: the per-chat slot (reserved against the same store the
   * queued path stamps, so streamed traffic spaces against queued
   * traffic too), then the bot-wide window counter.
   */
  private async waitForStreamSlot(identity: OutboundIdentity, spacingMs: number): Promise<void> {
    const slotMs = await this.store.reserveChatSlot(
      outboundChatKey(identity.channel, identity.externalId),
      this.nowFn(),
      spacingMs
    )
    const chatWaitMs = slotMs - this.nowFn()
    if (chatWaitMs > 0) {
      await this.sleepFn(chatWaitMs)
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const availableAtMs = await this.store.acquireGlobalSlot(
        this.nowFn(),
        GLOBAL_SEND_LIMIT,
        GLOBAL_WINDOW_MS
      )
      const globalWaitMs = availableAtMs - this.nowFn()
      if (globalWaitMs <= 0) {
        return
      }
      await this.sleepFn(globalWaitMs)
    }
  }

  /**
   * Streams a reply (QL-45, CH-17): the first non-empty snapshot sends
   * one message, later snapshots edit that same message, throttled by
   * the shared per-chat pacing slot and the bot-wide window — so edits
   * space ≥1s from the last send/edit to that chat including queued
   * traffic. Snapshots are cumulative (each replaces the whole text on
   * edit). Complete text over the 4096 limit streams its first chunk
   * in the message; the remaining chunks follow as their own messages
   * at finalize (`chunkCount` in the result). Buttons attach to the
   * last chunk's surface (final edit, or last follow-up send).
   *
   * A producer throw lands the latest snapshot (edits + follow-ups)
   * best-effort — a finalization failure there is logged keyed and
   * never masks the producer error — then rethrows as
   * {@link StreamFailedError} for the caller to follow up with a new
   * error message. An empty stream sends nothing and throws
   * {@link EmptyStreamError}. The snapshot iterator is always closed
   * (`return()` in `finally`), so producer generators run cleanup on
   * every exit path. Non-Telegram identities throw
   * {@link UnsupportedChannelError} before anything is sent.
   */
  async streamReply(
    identity: OutboundIdentity,
    snapshots: AsyncIterable<string>,
    options: StreamReplyOptions = {}
  ): Promise<StreamReplyResult> {
    if (identity.channel !== 'telegram') {
      throw new UnsupportedChannelError(identity.channel)
    }
    assertValidButtons(options.buttons)
    const spacingMs = options.intervalMs ?? PER_CHAT_SPACING_MS
    const iterator = snapshots[Symbol.asyncIterator]()
    const sendDraftFn = this.sender.sendDraft?.bind(this.sender)
    const draftId = sendDraftFn ? randomInt(1, 2_147_483_647) : null

    let externalMessageId: string | null = null
    let lastSentText: string | null = null
    let latestText: string | null = null
    let draftActive = Boolean(sendDraftFn)
    let producerError: unknown
    let producerFailed = false

    const logFinalizeFailure = (error: unknown) => {
      logger.use('app').warn(
        {
          identityId: identity.id,
          channel: identity.channel,
          reason: 'stream_final_edit_failed',
          errorCode: channelErrorCode(error) ?? null,
        },
        'Stream finalization after producer failure did not land completely'
      )
    }

    try {
      for (;;) {
        let step: IteratorResult<string>
        try {
          step = await iterator.next()
        } catch (error) {
          producerFailed = true
          producerError = error
          break
        }
        if (step.done) {
          break
        }
        const snapshot = step.value
        if (!snapshot) {
          continue
        }
        latestText = snapshot
        const streamedText = splitMessageText(snapshot)[0]

        // Native Telegram streaming preview (CH-17): animate ephemeral
        // draft updates in place, then send ONE clean final message.
        if (draftActive && sendDraftFn && draftId !== null) {
          if (streamedText !== lastSentText) {
            await this.waitForStreamSlot(identity, spacingMs)
            try {
              // No retry: a draft frame is disposable — a failed one is
              // superseded by the next (newer) snapshot instead of being
              // re-sent stale after a wait.
              await sendDraftFn(identity.externalId, draftId, streamedText)
              lastSentText = streamedText
            } catch (error) {
              // If drafts are rejected permanently (e.g. unsupported chat/client),
              // drop back cleanly to typing + final single sendMessage.
              if (error instanceof PermanentChannelError) {
                draftActive = false
              } else {
                logger.use('app').warn(
                  {
                    identityId: identity.id,
                    channel: identity.channel,
                    reason: 'stream_draft_failed',
                    errorCode: channelErrorCode(error) ?? null,
                  },
                  'Telegram draft preview update failed; will send final message'
                )
                // A 429 carries Telegram's `retry_after` (CH-15, QL-30):
                // honor it before the next frame or the final message,
                // without re-sending this stale frame.
                if (error instanceof TransientChannelError && error.retryAfterMs) {
                  await this.sleepFn(error.retryAfterMs)
                }
              }
            }
          }
          continue
        }

        if (externalMessageId === null) {
          // If we already used drafts, wait until finalize to send ONE clean message.
          if (sendDraftFn) {
            continue
          }
          await this.waitForStreamSlot(identity, spacingMs)
          const sent = await this.withTransientRetry(() =>
            this.sender.sendText(identity.externalId, streamedText, {
              replyToExternalId: options.replyToExternalId,
            })
          )
          externalMessageId = sent.externalMessageId
          lastSentText = streamedText
          continue
        }

        if (streamedText !== lastSentText) {
          const currentMessageId = externalMessageId
          await this.waitForStreamSlot(identity, spacingMs)
          await this.withTransientRetry(() =>
            this.sender.editText(identity.externalId, currentMessageId, streamedText)
          )
          lastSentText = streamedText
        }
      }

      if (latestText === null) {
        if (producerFailed) {
          throw new StreamFailedError(producerError)
        }
        throw new EmptyStreamError()
      }

      const chunks = splitMessageText(latestText)
      const buttonsOnFirst = chunks.length === 1 && options.buttons !== undefined

      // Draft path: finalize by sending the permanent message ONCE (no `edited` tag).
      if (externalMessageId === null) {
        try {
          await this.waitForStreamSlot(identity, spacingMs)
          const sent = await this.withTransientRetry(() =>
            this.sender.sendText(identity.externalId, chunks[0], {
              replyToExternalId: options.replyToExternalId,
              buttons: buttonsOnFirst ? options.buttons : undefined,
            })
          )
          externalMessageId = sent.externalMessageId
          for (let index = 1; index < chunks.length; index++) {
            await this.waitForStreamSlot(identity, spacingMs)
            await this.withTransientRetry(() =>
              this.sender.sendText(identity.externalId, chunks[index], {
                buttons: index === chunks.length - 1 ? options.buttons : undefined,
              })
            )
          }
        } catch (error) {
          if (!producerFailed) {
            throw error
          }
          logFinalizeFailure(error)
        }

        if (producerFailed) {
          throw new StreamFailedError(producerError)
        }
        return { externalMessageId: externalMessageId ?? '', chunkCount: chunks.length }
      }

      // Edit path (legacy / channels without drafts).
      try {
        if (chunks[0] !== lastSentText || buttonsOnFirst) {
          await this.waitForStreamSlot(identity, spacingMs)
          await this.withTransientRetry(() =>
            this.sender.editText(identity.externalId, externalMessageId as string, chunks[0], {
              buttons: buttonsOnFirst ? options.buttons : undefined,
            })
          )
          lastSentText = chunks[0]
        }
        for (let index = 1; index < chunks.length; index++) {
          await this.waitForStreamSlot(identity, spacingMs)
          await this.withTransientRetry(() =>
            this.sender.sendText(identity.externalId, chunks[index], {
              buttons: index === chunks.length - 1 ? options.buttons : undefined,
            })
          )
        }
      } catch (error) {
        if (!producerFailed) {
          throw error
        }
        // The producer error is the outcome; a finalization failure
        // must not mask it (logged keyed, then StreamFailedError).
        logFinalizeFailure(error)
      }

      if (producerFailed) {
        throw new StreamFailedError(producerError)
      }
      return { externalMessageId, chunkCount: chunks.length }
    } finally {
      try {
        await iterator.return?.()
      } catch {
        // Producer cleanup errors never change the stream outcome.
      }
    }
  }
}
