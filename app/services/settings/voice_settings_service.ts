import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

const VOICE_SETTING_KEY = 'voice'

/**
 * Who does the work in a voice conversation (P005 ACC-41, T308 LVC-06): the
 * assistant's own turn, or the voice model with the assistant's tools.
 */
export const VOICE_WORKERS = ['assistant', 'direct'] as const
export type VoiceWorker = (typeof VOICE_WORKERS)[number]

@inject()
export default class VoiceSettingsService {
  constructor(
    private store: InstanceSettingStoreService,
    private activity: ActivityService
  ) {}

  async getWorker(): Promise<VoiceWorker> {
    const setting = await this.store.read(VOICE_SETTING_KEY)
    return VOICE_WORKERS.find((worker) => worker === setting?.value.worker) ?? 'assistant'
  }

  async chooseWorker(actor: Actor, worker: VoiceWorker): Promise<void> {
    await db.transaction(async (trx) => {
      await this.store.upsert(VOICE_SETTING_KEY, { worker }, null, trx)
      await this.activity.append(
        actor,
        {
          action: 'voice_worker.updated',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: { worker },
        },
        trx
      )
    })
  }
}
