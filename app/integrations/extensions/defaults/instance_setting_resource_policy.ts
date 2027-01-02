import ResourcePolicy, { type ActorResourcePolicy } from '#contracts/extensions/resource_policy'
import type InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import type { Actor } from '#services/actor'

/**
 * The core default `ResourcePolicy` implementation (K150, EXT-14):
 * every dimension is read from the instance's own settings rows —
 * the same keys the owning services read today — so a standalone
 * instance behaves exactly as before. Absent or malformed rows mean
 * no limit for that dimension; feature access stays open. An
 * enabled package may bind its own implementation per actor instead.
 */
export default class InstanceSettingResourcePolicy extends ResourcePolicy {
  constructor(private settings: InstanceSettingStoreService) {
    super()
  }

  async forActor(_actor: Actor): Promise<ActorResourcePolicy> {
    const positiveInt = async (key: string, field: string): Promise<number | null> => {
      const row = await this.settings.read(key)
      const raw = row?.value[field]
      return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null
    }
    // Count caps accept 0 (allow none), matching the owning services.
    const countCap = async (key: string, field: string): Promise<number | null> => {
      const row = await this.settings.read(key)
      const raw = row?.value[field]
      return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null
    }
    const positiveBytes = async (key: string): Promise<number | null> => {
      const row = await this.settings.read(key)
      const raw = row?.value.bytes
      return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null
    }
    const [
      maxMonitors,
      minMonitorCheckMinutes,
      maxReminders,
      maxFileSizeBytes,
      maxHostedStorageBytes,
      maxLinkedAccounts,
      maxVoiceSeconds,
      maxParallelTasks,
    ] = await Promise.all([
      countCap('monitors_max_active', 'maxActive'),
      positiveInt('monitor_min_check_minutes', 'minutes'),
      countCap('reminders_max_active', 'maxActive'),
      positiveBytes('vault_max_file_size_bytes'),
      positiveBytes('vault_managed_quota_bytes'),
      countCap('connections_max_active', 'maxActive'),
      countCap('voice_max_session_seconds', 'seconds'),
      positiveInt('task_concurrency_default', 'value'),
    ])
    return {
      maxMonitors,
      minMonitorCheckMinutes,
      maxReminders,
      maxFileSizeBytes,
      maxHostedStorageBytes,
      maxLinkedAccounts,
      maxVoiceSeconds,
      maxParallelTasks,
      // No core instance cap on retention days; any tighter value
      // arrives through an enabled package implementation.
      maxRetentionDays: null,
      allowedFeatures: null,
    }
  }
}
