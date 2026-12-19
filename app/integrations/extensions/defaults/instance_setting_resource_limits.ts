import ResourceLimits, { type UserResourceLimits } from '#contracts/extensions/resource_limits'
import type InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import type { Actor } from '#services/actor'

import { VAULT_MANAGED_QUOTA_SETTING_KEY } from '#services/vault/vault_service'

export { VAULT_MANAGED_QUOTA_SETTING_KEY }

/**
 * The core default `ResourceLimits` implementation (K049, EXT-04):
 * the managed-storage cap comes from the `vault_managed_quota_bytes`
 * instance setting (absent or malformed = unlimited); every other
 * dimension stays unlimited until a Cloud plan replaces this binding.
 */
export default class InstanceSettingResourceLimits extends ResourceLimits {
  constructor(private settings: InstanceSettingStoreService) {
    super()
  }

  async forActor(_actor: Actor): Promise<UserResourceLimits> {
    const row = await this.settings.read(VAULT_MANAGED_QUOTA_SETTING_KEY)
    const bytes = row?.value.bytes
    return {
      maxParallelTasks: null,
      maxMonitors: null,
      maxStorageBytes:
        typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : null,
      activityLogRetentionDays: null,
    }
  }
}
