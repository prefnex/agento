import type { ApplicationService } from '@adonisjs/core/types'
import { ScheduledMessageSender } from '#contracts/scheduled_message_sender'
import { TelegramScheduledMessageSender } from '#integrations/schedule/scheduled_message_sender'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'

/**
 * Binds the scheduled-message transport contract (K056, ARC-21):
 * services depend on the abstract `ScheduledMessageSender`, only
 * this provider knows the v1 Telegram implementation. Connector
 * transports (R39) rebind here without touching scheduling code.
 */
export default class ScheduleProvider {
  constructor(protected app: ApplicationService) {}

  register() {
    this.app.container.singleton(ScheduledMessageSender, async () => {
      return new TelegramScheduledMessageSender(
        await this.app.container.make(OutboundDeliveryService)
      )
    })
  }
}
