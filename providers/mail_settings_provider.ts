import type { ApplicationService } from '@adonisjs/core/types'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import MailService from '#services/mail/mail_service'
import OutboxService from '#services/queue/outbox_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'

/**
 * Registers `MailSettingsService` and `MailService` as container singletons so
 * the in-memory settings cache cleared on `MailSettingsService.save()` is
 * shared across every caller and background job in the process (T502 EML-11).
 */
export default class MailSettingsProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(MailSettingsService, async (resolver) => {
      const repo = await resolver.make(InstanceSettingRepository)
      const activity = await resolver.make(ActivityService)
      return new MailSettingsService(repo, activity)
    })

    this.app.container.singleton(MailService, async (resolver) => {
      const settings = await resolver.make(MailSettingsService)
      const outbox = await resolver.make(OutboxService)
      const recipients = await resolver.make(UserRecipientService)
      const generalSettings = await resolver.make(GeneralSettingsService)
      return new MailService(settings, outbox, recipients, generalSettings)
    })
  }
}
