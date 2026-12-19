import { inject } from '@adonisjs/core'
import ReminderService, {
  effectiveFireAt,
  recurrenceLabel,
} from '#services/schedule/reminder_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import type { ReminderResource } from '#transformers/schedule/reminder_transformer'

/**
 * Read side of `/schedule` (K055, screens §3.7): the owner's
 * reminders with the channel each fires on (origin conversation's
 * linked identity; dashboard-created reminders read `web`), the
 * localized recurrence label, and the effective next fire
 * (snooze-aware). The monitors/summaries tabs land with K057.
 */
@inject()
export default class ScheduleDashboardService {
  constructor(
    private reminders: ReminderService,
    private conversations: ConversationService,
    private outbound: OutboundDeliveryService
  ) {}

  async getDashboard(userId: string, locale: string): Promise<{ reminders: ReminderResource[] }> {
    const [reminders, identities] = await Promise.all([
      this.reminders.listRemindersForUser(userId),
      this.outbound.listOutboundIdentitiesForUser(userId),
    ])
    const channelByIdentityId = new Map(
      identities.map((identity) => [identity.id, identity.channel])
    )
    const resources: ReminderResource[] = []
    for (const reminder of reminders) {
      let channel = 'web'
      if (reminder.conversationId) {
        try {
          const conversation = await this.conversations.getConversationForUser(
            userId,
            reminder.conversationId
          )
          channel =
            (conversation.channelIdentityId &&
              channelByIdentityId.get(conversation.channelIdentityId)) ||
            'web'
        } catch {
          channel = 'web'
        }
      }
      const effective = effectiveFireAt(reminder)
      resources.push({
        id: reminder.id,
        body: reminder.body,
        kind: reminder.kind,
        status: reminder.status,
        recurrence: reminder.recurrence,
        recurrenceLabel: recurrenceLabel(locale, reminder.recurrence),
        timezone: reminder.timezone,
        nextFireAt: reminder.nextFireAt?.toISO() ?? null,
        snoozedUntil: reminder.snoozedUntil?.toISO() ?? null,
        effectiveFireAt: effective ? effective.toISO() : null,
        channel,
        conversationId: reminder.conversationId,
        createdAt: reminder.createdAt?.toISO() ?? null,
        updatedAt: reminder.updatedAt?.toISO() ?? null,
      })
    }
    return { reminders: resources }
  }
}
