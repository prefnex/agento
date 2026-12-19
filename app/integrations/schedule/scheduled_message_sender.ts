import { inject } from '@adonisjs/core'
import {
  ScheduledMessageSender,
  type ScheduledMessageSendInput,
} from '#contracts/scheduled_message_sender'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import UnresolvableRecipientException from '#exceptions/schedule/unresolvable_recipient_exception'

export type {
  ScheduledMessageRecipient,
  ScheduledMessageSendInput,
} from '#contracts/scheduled_message_sender'

/**
 * V1 scheduled-message transport (K056-Q1=A): Telegram delivery to
 * one of the owner's linked channel identities, through the K036
 * outbound service (per-chat pacing, durable outbox enqueue,
 * chunking). The recipient must resolve to a linked identity of
 * the scheduling owner — the only third party reachable today;
 * email/connector transports join at R39 behind the same
 * `ScheduledMessageSender` contract.
 *
 * The send kind is `reply` on purpose: an owner-approved scheduled
 * message to a third party is not an owner notification, so the
 * identity's notifications preference never gates it. Unresolvable
 * recipients throw `UnresolvableRecipientException` — loud, typed,
 * never a fake success.
 */
@inject()
export class TelegramScheduledMessageSender extends ScheduledMessageSender {
  constructor(private outbound: OutboundDeliveryService) {
    super()
  }

  async send(input: ScheduledMessageSendInput): Promise<void> {
    const channel = input.recipient.channel.trim()
    const externalId = input.recipient.externalId.trim()
    const identities = await this.outbound.listOutboundIdentitiesForUser(input.userId)
    const identity = identities.find(
      (item) => item.channel === channel && item.externalId === externalId
    )
    if (!identity) {
      throw new UnresolvableRecipientException(channel)
    }
    const result = await this.outbound.send(identity, input.body, {
      kind: 'reply',
      deliveryKey: input.deliveryKey,
      trx: input.trx,
    })
    if (result.status === 'dropped') {
      throw new UnresolvableRecipientException(channel)
    }
  }
}
