import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Transport contract for scheduled third-party messages (K056,
 * SCH-05, T400): the approval/scheduling substrate is
 * transport-independent; a sender only delivers an already-approved
 * `{recipient, body}` pair. Abstract class as the container token
 * (ARC-21, ApprovalDispatchGuard precedent): the schedule provider
 * binds it to the v1 Telegram implementation under
 * `app/integrations/schedule/`; connector transports (email etc.)
 * plug in at R39 behind the same contract without touching approval
 * or scheduling code.
 *
 * Contract: `send` resolves on a durable enqueue/delivery and
 * throws a typed failure otherwise — never a fake success. An
 * unresolvable recipient (no linked identity for
 * `{channel, externalId}`) throws `UnresolvableRecipientException`
 * (see `app/exceptions/schedule/`); the fire path surfaces that to
 * the owner and never silently resends.
 */
export interface ScheduledMessageRecipient {
  channel: string
  externalId: string
}

export interface ScheduledMessageSendInput {
  /** The scheduling owner (identities resolve inside the owner's links). */
  userId: string
  recipient: ScheduledMessageRecipient
  body: string
  /** Caller idempotency key (one per reminder occurrence). */
  deliveryKey?: string
  /** Enqueue inside the caller's transaction (DAC-22 outbox pattern). */
  trx?: TransactionClientContract
}

export abstract class ScheduledMessageSender {
  abstract send(input: ScheduledMessageSendInput): Promise<void>
}
