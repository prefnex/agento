/**
 * Connector registration contract (K062, P016 INT-08/09, T501 CN-01):
 * every external service is one independent connector module. This
 * file carries only the definition shape and the registry token —
 * the concrete definitions live under `app/integrations/connectors/`
 * and a provider binds the registry (ARC-21, ScheduledMessageSender
 * precedent), so the connections services never import a concrete
 * connector and adding/disabling one connector cannot affect others
 * (INT-09).
 *
 * Scopes follow CN-02 least-first: a fresh link requests only
 * `readScopes`; raising the access level requests only the added
 * `writeScopes` the link does not already hold (INT-11 incremental
 * authorization). Permissions are the INT-14 fine-grained names the
 * tool gate checks at execution (CN-04).
 */
export type ConnectorCategory = 'email' | 'calendar' | 'files' | 'work' | 'shopping' | 'social'

export const CONNECTOR_CATEGORIES: readonly ConnectorCategory[] = [
  'email',
  'calendar',
  'files',
  'work',
  'shopping',
  'social',
]

export interface ConnectorDefinition {
  /** Stable connector id stored on `connections.connector`. */
  id: string
  /** Dashboard grouping (screens §3.10). */
  category: ConnectorCategory
  /** i18n key for the display name (`connections.connectors.<id>.name`). */
  displayNameKey: string
  /** Ally driver key the OAuth transport instantiates for this connector. */
  allyDriver: string
  /** Least scopes requested for a fresh (read) link (CN-02). */
  readScopes: string[]
  /** Additional scopes requested only when raising to write (INT-11). */
  writeScopes: string[]
  /** INT-14 permissions granted at the read level. */
  readPermissions: string[]
  /** INT-14 permissions added at the write level. */
  writePermissions: string[]
  /**
   * K062-R2: scopes that must be in the PROVIDER-granted set for a
   * permission to be granted (CN-02 partial grants). Unmapped
   * permissions fall back to their level list; providers whose
   * token response carries no scope field (Notion) omit the map.
   */
  permissionScopes?: Record<string, string[]>
  /** The single API host this connector's tokens may be sent to (SCR-04). */
  allowedHost: string
  /** Whether the provider issues refresh tokens this framework renews (SCR-07). */
  supportsRefresh: boolean
  /** Extra authorize-request params (e.g. Google `access_type=offline`). */
  authorizeParams?: Record<string, string>
  /** Env fallback names for the OAuth client credentials (K062-Q1 A). */
  envClientIdKeys?: string[]
  envClientSecretKeys?: string[]
  /** Tool names this connector exposes; filled by K063+ modules. */
  tools: string[]
  /**
   * K065: optional i18n key for a plain-language note stating what
   * the granted scopes can reach (shown in the connection detail
   * sheet). Absent means no note is rendered.
   */
  scopeNoteKey?: string
}

/**
 * The connector registry token (ARC-21 abstract-class binding): the
 * connections provider binds it to the static registry in
 * `app/integrations/connectors/`. Tests may bind a registry holding
 * only a stub definition, so the OAuth round-trip never needs a real
 * provider app.
 */
export abstract class ConnectorRegistry {
  abstract list(): ConnectorDefinition[]
  abstract get(connectorId: string): ConnectorDefinition | null
  abstract has(connectorId: string): boolean
}
