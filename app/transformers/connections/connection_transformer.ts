import { BaseTransformer } from '@adonisjs/core/transformers'
import type Connection from '#models/connection'
import type ConnectionPermission from '#models/connection_permission'
import type {
  AvailableConnector,
  ConnectionSummary,
} from '#services/connections/connection_service'

/** Plain connection row for the `/connections` page (INT-06). */
export interface ConnectionResource {
  id: string
  connector: string
  displayNameKey: string
  label: string
  accessLevel: string
  askLevel: string | null
  status: string
  grantedScopes: string[]
  lastUsedAt: string | null
  connectedAt: string | null
  permissions: Array<{ permission: string; resource: string | null }>
  dependentTasks: Array<{ id: string; title: string | null; status: string }>
  dependentMonitorCount: number
  tools: string[]
  scopeNoteKey: string | null
}

export type ConnectionData = ConnectionResource

/** Builds the page resource from a dashboard summary (service-assembled). */
export function toConnectionResource(
  summary: ConnectionSummary,
  tools: string[] = [],
  scopeNoteKey: string | null = null
): ConnectionResource {
  const connection: Connection = summary.connection
  return {
    id: connection.id,
    connector: connection.connector,
    displayNameKey: `connections.connectors.${connection.connector}.name`,
    label: connection.label,
    accessLevel: connection.accessLevel,
    askLevel: connection.askLevel,
    status: connection.status,
    grantedScopes: connection.grantedScopeList,
    lastUsedAt: connection.lastUsedAt?.toISO() ?? null,
    connectedAt: connection.connectedAt?.toISO() ?? null,
    permissions: summary.permissions.map((grant: ConnectionPermission) => ({
      permission: grant.permission,
      resource: grant.resource,
    })),
    dependentTasks: summary.dependentTasks,
    dependentMonitorCount: summary.dependentMonitorCount,
    tools,
    scopeNoteKey,
  }
}

export default class ConnectionTransformer extends BaseTransformer<ConnectionResource> {
  toObject(): ConnectionData {
    return { ...this.resource }
  }
}

/** One available-connector tile (screens §3.10 "متاح"). */
export type AvailableConnectorResource = {
  id: string
  category: string
  displayNameKey: string
  enabled: boolean
  configured: boolean
  tools: string[]
  scopeNoteKey: string | null
}

export function toAvailableConnectorResource(
  available: AvailableConnector
): AvailableConnectorResource {
  return {
    id: available.definition.id,
    category: available.definition.category,
    displayNameKey: available.definition.displayNameKey,
    enabled: available.enabled,
    configured: available.configured,
    tools: available.definition.tools,
    scopeNoteKey: available.definition.scopeNoteKey ?? null,
  }
}

export class AvailableConnectorTransformer extends BaseTransformer<AvailableConnectorResource> {
  toObject(): AvailableConnectorResource {
    return { ...this.resource }
  }
}
