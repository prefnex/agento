import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'

const REGISTRATION_SETTING_KEY = 'registration'

@inject()
export default class RegistrationSettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async isOpenSetting(trx?: TransactionClientContract): Promise<boolean> {
    const row = await this.instanceSettingRepository.findByKey(REGISTRATION_SETTING_KEY, trx)
    return Boolean((row?.value as { open?: unknown } | undefined)?.open)
  }

  async setOpen(actor: Actor, open: boolean): Promise<void> {
    await db.transaction(async (trx) => {
      await this.instanceSettingRepository.upsert(
        {
          key: REGISTRATION_SETTING_KEY,
          value: { open },
          secretValueEncrypted: null,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.registration_updated',
          params: { open },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })
  }
}
