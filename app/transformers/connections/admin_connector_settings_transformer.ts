import { BaseTransformer } from '@adonisjs/core/transformers'
import type { ConnectorDefinition } from '#contracts/connector'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type { PublicConnectorCredentials } from '#services/connections/connector_credentials_service'

/** One connector row of the admin connectors page (secret-free). */
export interface AdminConnectorResource {
  id: string
  category: string
  displayNameKey: string
  enabled: boolean
  configured: boolean
  source: string | null
  hasClientId: boolean
  hasClientSecret: boolean
}

export interface AdminConnectorSettingsData {
  connectors: AdminConnectorResource[]
  maxActive: number | null
  extensionPages: AdminExtensionPage[]
}

export function toAdminConnectorSettings(
  rows: Array<{
    definition: ConnectorDefinition
    enabled: boolean
    credentials: PublicConnectorCredentials
  }>,
  maxActive: number | null,
  extensionPages: AdminExtensionPage[] = []
): AdminConnectorSettingsData {
  return {
    connectors: rows.map((row) => ({
      id: row.definition.id,
      category: row.definition.category,
      displayNameKey: row.definition.displayNameKey,
      enabled: row.enabled,
      configured: row.credentials.configured,
      source: row.credentials.source,
      hasClientId: row.credentials.hasClientId,
      hasClientSecret: row.credentials.hasClientSecret,
    })),
    maxActive,
    extensionPages: extensionPages.map((page) => ({ ...page })),
  }
}

export default class AdminConnectorSettingsTransformer extends BaseTransformer<AdminConnectorSettingsData> {
  toObject(): AdminConnectorSettingsData {
    return { ...this.resource }
  }
}
