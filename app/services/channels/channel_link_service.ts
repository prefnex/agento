import { createHash, randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'
import ChannelLinkCodeRepository from '#repositories/channels/channel_link_code_repository'
import ActivityService from '#services/activity/activity_service'
import MailService from '#services/mail/mail_service'
import type { Actor } from '#services/actor'
import ChannelMessageService from '#services/conversations/channel_message_service'
import OutboxService from '#services/queue/outbox_service'
import { sendOutboundJob } from '#jobs/channels/send_outbound_job'
import ChannelIdentityNotFoundException from '#exceptions/channels/channel_identity_not_found_exception'

export const LINK_CODE_TTL_MINUTES = 10
export const LINK_CHANNEL_TELEGRAM = 'telegram'

export interface CreateLinkCodeResult {
  code: string
  expiresAt: DateTime
}

export interface RedeemLinkCodeInput {
  channel: string
  externalId: string
  externalChatId: string
  displayName?: string | null
}

export type RedeemLinkCodeResult =
  | { outcome: 'linked'; userId: string; identityId: string }
  | { outcome: 'already_linked'; userId: string; identityId: string }
  | { outcome: 'identity_taken' }
  | { outcome: 'invalid' }

export interface LinkedIdentitySummary {
  id: string
  channel: string
  externalId: string
  displayName: string | null
  linkedAt: string
}

/**
 * Bot reply texts for link outcomes. Delivery is K036; the texts ride the
 * outbound payload as-is until then, so they are plain copy here rather
 * than i18n keys (the bot has no locale yet).
 */
const LINKED_TEXT = 'Your Telegram account is now linked to Agento.'
const ALREADY_LINKED_TEXT = 'This Telegram account is already linked to an Agento account.'
const INVALID_CODE_TEXT =
  'This linking code is invalid or has expired. Generate a new code in Settings and try again.'

function hashCode(code: string): Buffer {
  return createHash('sha256').update(code).digest()
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

/**
 * Telegram account linking by dashboard code (CH-05, IAM-03, IAM-06): a
 * signed-in user generates a short-lived code in Settings, sends
 * `/start <code>` to the bot, and the redeem transaction binds the
 * channel identity to that user's account. Codes follow the K018
 * `auth_tokens` precedent: random bytes, SHA-256 hash stored only
 * (`code_hash bytea`), plaintext returned once, single active code per
 * user+channel, 10-minute expiry.
 */
@inject()
export default class ChannelLinkService {
  constructor(
    private linkCodes: ChannelLinkCodeRepository,
    private identities: ChannelIdentityRepository,
    private channelMessages: ChannelMessageService,
    private activity: ActivityService,
    private outbox: OutboxService,
    private mail: MailService
  ) {}

  async createLinkCode(
    actor: Actor,
    channel: string = LINK_CHANNEL_TELEGRAM
  ): Promise<CreateLinkCodeResult> {
    const now = DateTime.now()
    // 16 random bytes, base64url (22 chars): same generation method as
    // K018 auth tokens, sized for manual entry into the bot chat while
    // keeping 128 bits of entropy against online guessing in the window.
    const code = randomBytes(16).toString('base64url')
    const expiresAt = now.plus({ minutes: LINK_CODE_TTL_MINUTES })

    await db.transaction(async (trx) => {
      await this.linkCodes.acquireUserChannelCreateLock(actor.userId, channel, trx)
      await this.linkCodes.invalidateActiveForUserChannel(actor.userId, channel, now, trx)
      await this.linkCodes.createCode(
        { userId: actor.userId, channel, codeHash: hashCode(code), expiresAt },
        trx
      )
    })

    return { code, expiresAt }
  }

  /**
   * Redeems a code for one channel identity in ONE transaction: hash
   * lookup, expiry + single-use claim, identity upsert honoring
   * `UNIQUE (channel, external_id)`, conversation resolve-or-create,
   * activity log and the confirmation outbound row are all-or-nothing.
   * Rejections (`invalid`, `identity_taken`, `already_linked`) change no
   * rows; the caller (ingest) decides which reply to queue.
   */
  async redeemLinkCode(code: string, input: RedeemLinkCodeInput): Promise<RedeemLinkCodeResult> {
    const codeHash = hashCode(code)

    try {
      return await db.transaction(async (trx) => {
        const found = await this.linkCodes.findByHash(codeHash, trx)
        if (!found || found.channel !== input.channel || found.usedAt !== null) {
          return { outcome: 'invalid' } as const
        }
        if (found.expiresAt <= DateTime.now()) {
          return { outcome: 'invalid' } as const
        }

        const existing = await this.identities.findByChannelAndExternalId(
          input.channel,
          input.externalId,
          trx
        )
        if (existing) {
          return existing.userId === found.userId
            ? ({
                outcome: 'already_linked',
                userId: existing.userId,
                identityId: existing.id,
              } as const)
            : ({ outcome: 'identity_taken' } as const)
        }

        const claimed = await this.linkCodes.claimByHash(codeHash, input.channel, trx)
        if (!claimed) {
          return { outcome: 'invalid' } as const
        }

        const identity = await this.identities.createIdentity(
          {
            userId: claimed.userId,
            channel: input.channel,
            externalId: input.externalId,
            displayName: input.displayName ?? null,
            notificationsEnabled: true,
            approvalsEnabled: true,
            linkedAt: DateTime.now(),
          },
          trx
        )

        await this.channelMessages.resolveOrCreateChannelConversation(
          claimed.userId,
          identity.id,
          trx
        )

        await this.activity.append(
          { userId: claimed.userId, via: 'channel' },
          {
            action: 'account.channel_linked',
            params: { channel: input.channel },
            decisionSource: 'user',
            result: 'success',
          },
          trx
        )

        // P003 ACC-03: notify the account owner about the new link (no
        // secrets in the payload). Queued in-transaction via the outbox
        // like every system email (K011/K018 pattern); a no-op when mail
        // is not configured.
        await this.mail.queue(
          claimed.userId,
          'channel_linked_notice',
          { channel: input.channel, occurredAtIso: DateTime.now().toISO() },
          trx
        )

        await this.outbox.add(
          claimed.userId,
          sendOutboundJob.name,
          {
            channel: input.channel,
            externalChatId: input.externalChatId,
            text: LINKED_TEXT,
            kind: 'link_result',
          },
          trx
        )

        return { outcome: 'linked', userId: claimed.userId, identityId: identity.id } as const
      })
    } catch (error) {
      // A concurrent redeem linked the same identity first: the unique
      // violation rolled the whole transaction back, code included.
      if (isUniqueViolation(error)) {
        return { outcome: 'identity_taken' }
      }
      throw error
    }
  }

  /**
   * Queues a link-result reply outside a larger transaction (ingest
   * already-linked and invalid-code replies): the outbox row is written
   * in its own transaction via `OutboxService.add` (K006 pattern).
   */
  async queueLinkResultReply(input: {
    userId: string | null
    channel: string
    externalChatId: string
    outcome: 'already_linked' | 'invalid'
  }): Promise<void> {
    const text = input.outcome === 'already_linked' ? ALREADY_LINKED_TEXT : INVALID_CODE_TEXT
    await db.transaction(async (trx) => {
      await this.outbox.add(
        input.userId,
        sendOutboundJob.name,
        {
          channel: input.channel,
          externalChatId: input.externalChatId,
          text,
          kind: 'link_result',
        },
        trx
      )
    })
  }

  /**
   * Unlinks one of the actor's own channel identities: the identity row
   * is deleted (conversations survive via the FK `SET NULL`) and the
   * unlink is logged. A foreign or unknown id is a 404, never a delete.
   */
  async unlinkChannelIdentity(actor: Actor, identityId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const identity = await this.identities.findByIdForUser(identityId, actor.userId, trx)
      if (!identity) {
        throw new ChannelIdentityNotFoundException()
      }

      await this.identities.deleteById(identity.id, trx)

      await this.activity.append(
        actor,
        {
          action: 'account.channel_unlinked',
          params: { channel: identity.channel },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })
  }

  async getLinkedIdentityForUser(
    userId: string,
    channel: string = LINK_CHANNEL_TELEGRAM
  ): Promise<LinkedIdentitySummary | null> {
    const identity = await this.identities.findForUserChannel(userId, channel)
    if (!identity) {
      return null
    }
    return {
      id: identity.id,
      channel: identity.channel,
      externalId: identity.externalId,
      displayName: identity.displayName,
      linkedAt: identity.linkedAt.toISO() ?? identity.linkedAt.toString(),
    }
  }

  /** All of the owner's currently linked identities (K042 chats list). */
  async listLinkedIdentitiesForUser(userId: string): Promise<LinkedIdentitySummary[]> {
    const identities = await this.identities.findAllForUser(userId)
    return identities.map((identity) => ({
      id: identity.id,
      channel: identity.channel,
      externalId: identity.externalId,
      displayName: identity.displayName,
      linkedAt: identity.linkedAt.toISO() ?? identity.linkedAt.toString(),
    }))
  }

  /** Bot username for the deep link (`t.me/<name>?start=<code>`), when configured. */
  getBotUsername(): string | null {
    const username = env.get('TELEGRAM_BOT_USERNAME')
    return username && username.trim() ? username.trim() : null
  }
}
