import { inject } from '@adonisjs/core'
import ReminderService, {
  effectiveFireAt,
  recurrenceLabel,
} from '#services/schedule/reminder_service'
import MonitorService, { type DigestResource } from '#services/monitoring/monitor_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import UserRecipientService from '#services/account/user_recipient_service'
import ApprovalService from '#services/approvals/approval_service'
import type { ReminderResource } from '#transformers/schedule/reminder_transformer'
import type { MonitorResource } from '#transformers/schedule/monitor_transformer'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read side of `/schedule` (K055/K057, screens §3.7): the owner's
 * reminders with the channel each fires on (origin conversation's
 * linked identity; dashboard-created reminders read `web`), the
 * localized recurrence label, and the effective next fire
 * (snooze-aware) — plus K057's monitors tab (plain-words condition,
 * last value, end date, action summary) and summaries tab (the
 * digest switch state, time and chosen sections).
 */
@inject()
export default class ScheduleDashboardService {
  constructor(
    private reminders: ReminderService,
    private conversations: ConversationService,
    private outbound: OutboundDeliveryService,
    private monitors: MonitorService,
    private recipients: UserRecipientService,
    private approvals: ApprovalService
  ) {}

  async getDashboard(
    userId: string,
    locale: string
  ): Promise<{
    reminders: ReminderResource[]
    monitors: MonitorResource[]
    digest: DigestResource
  }> {
    const [reminders, identities, monitorRows, digest, recipient] = await Promise.all([
      this.reminders.listRemindersForUser(userId),
      this.outbound.listOutboundIdentitiesForUser(userId),
      this.monitors.listMonitorsForUser(userId),
      this.monitors.getDigest(userId),
      this.recipients.findRecipientById(userId),
    ])
    const timezone = recipient?.timezone ?? 'UTC'
    const monitorResources: MonitorResource[] = await Promise.all(
      monitorRows.map(async (monitor) => ({
        id: monitor.id,
        kind: monitor.kind,
        label: this.monitors.labelOf(monitor),
        conditionSummary: this.monitors.conditionSummary(monitor, locale, timezone),
        status: monitor.status,
        checkEveryMinutes: await this.monitors.checkEveryMinutesOf(monitor),
        nextCheckAt: monitor.nextCheckAt?.toISO() ?? null,
        endsAt: monitor.endsAt?.toISO() ?? null,
        lastStateText: monitor.lastStateText,
        hasAction: this.monitors.actionOf(monitor) !== null,
        actionSummary: this.monitors.actionOf(monitor)?.title ?? null,
        createdAt: monitor.createdAt?.toISO() ?? null,
        updatedAt: monitor.updatedAt?.toISO() ?? null,
      }))
    )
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
      // K056: the approved recipient snapshot comes from the linked
      // approval payload (the reminder row itself carries no recipient).
      let recipientChannel: string | null = null
      let recipientExternalId: string | null = null
      if (reminder.kind === 'third_party' && reminder.approvalId) {
        const approval = await this.approvals.findApprovalById(reminder.approvalId)
        if (approval && approval.userId === userId && isPlainRecord(approval.payload)) {
          const recipientPayload = approval.payload.recipient
          if (isPlainRecord(recipientPayload)) {
            recipientChannel =
              typeof recipientPayload.channel === 'string' ? recipientPayload.channel : null
            recipientExternalId =
              typeof recipientPayload.externalId === 'string' ? recipientPayload.externalId : null
          }
        }
      }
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
        recipientChannel,
        recipientExternalId,
        channel,
        conversationId: reminder.conversationId,
        createdAt: reminder.createdAt?.toISO() ?? null,
        updatedAt: reminder.updatedAt?.toISO() ?? null,
      })
    }
    return { reminders: resources, monitors: monitorResources, digest }
  }
}
