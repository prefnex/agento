import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { AiExhaustionAlert } from '#contracts/ai_gateway'
import UserRecipientService from '#services/account/user_recipient_service'
import ActivityService from '#services/activity/activity_service'
import MailService from '#services/mail/mail_service'

/**
 * Q1 suppression window: the activity entry is always written, but admin
 * MAIL is queued at most once per hour per admin — a flapping provider
 * must not flood admin inboxes, while the log keeps every occurrence.
 */
export const AI_EXHAUSTION_MAIL_SUPPRESSION_MS = 60 * 60_000

/**
 * Fallback-exhaustion alerting (AIM-07): every active instance admin gets
 * a keyed activity entry and a queued system email, in one transaction.
 * Params carry only the capability — never a provider or model name
 * (AIM-08) and never key material. Wired into the gateway by the AI
 * provider as its exhaustion hook; a failure here is swallowed by the
 * gateway so it can never mask the `AiUnavailable` being raised.
 */
@inject()
export default class AiAlertService {
  constructor(
    private userRecipientService: UserRecipientService,
    private activityService: ActivityService,
    private mailService: MailService
  ) {}

  async alertExhaustion(alert: AiExhaustionAlert): Promise<void> {
    const admins = await this.userRecipientService.listInstanceAdmins()
    if (admins.length === 0) {
      return
    }

    const mailSuppressedSince = DateTime.now().minus({
      milliseconds: AI_EXHAUSTION_MAIL_SUPPRESSION_MS,
    })

    await db.transaction(async (trx) => {
      for (const admin of admins) {
        // Checked before appending this occurrence's entry, so only a
        // genuinely recent prior exhaustion suppresses the mail (Q1).
        const mailSuppressed = await this.activityService.hasRecentEntry(
          admin.id,
          'ai_gateway.exhausted',
          mailSuppressedSince
        )
        await this.activityService.append(
          { userId: admin.id, via: 'job' },
          {
            action: 'ai_gateway.exhausted',
            service: 'ai',
            decisionSource: 'automatic',
            result: 'failed',
            params: { capability: alert.capability },
          },
          trx
        )
        if (!mailSuppressed) {
          await this.mailService.queue(
            admin.id,
            'ai_unavailable_alert',
            { capability: alert.capability },
            trx
          )
        }
      }
    })
  }
}
