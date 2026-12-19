import ResourceLimits, { type UserResourceLimits } from '#contracts/extensions/resource_limits'
import type InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import type { Actor } from '#services/actor'

import { VAULT_MANAGED_QUOTA_SETTING_KEY } from '#services/vault/vault_service'
import { CONNECTIONS_MAX_ACTIVE_SETTING_KEY } from '#services/connections/connector_credentials_service'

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
    const [row, connectionsRow] = await Promise.all([
      this.settings.read(VAULT_MANAGED_QUOTA_SETTING_KEY),
      this.settings.read(CONNECTIONS_MAX_ACTIVE_SETTING_KEY),
    ])
    const bytes = row?.value.bytes
    const maxActive = connectionsRow?.value.maxActive
    return {
      maxParallelTasks: null,
      maxMonitors: null,
      maxStorageBytes:
        typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : null,
      activityLogRetentionDays: null,
      // INT-05 cap (K062): absent/null/malformed = unlimited.
      maxConnections:
        typeof maxActive === 'number' && Number.isFinite(maxActive) && maxActive > 0
          ? Math.floor(maxActive)
          : null,
      // SPC-06 cap (K069): no core instance setting for it — the
      // core default is unlimited; per-plan values arrive with R44.
      maxSpaces: null,
    }
  }
}
