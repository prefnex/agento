import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import { ConnectorRegistry, type ConnectorDefinition } from '#contracts/connector'
import {
  ConnectorOAuthTransport,
  ConnectorRefreshError,
  type ConnectorOAuthCredentials,
} from '#contracts/connector_oauth_transport'
import ResourceLimits from '#contracts/extensions/resource_limits'
import ResourcePolicy, {
  policyAllowsFeature,
  tightestLimit,
} from '#contracts/extensions/resource_policy'
import type Connection from '#models/connection'
import { CONNECTION_ACCESS_LEVELS, type ConnectionAccessLevel } from '#models/connection'
import type ConnectionPermission from '#models/connection_permission'
import ConnectionRepository from '#repositories/connections/connection_repository'
import ConnectionPermissionRepository from '#repositories/connections/connection_permission_repository'
import ActivityService from '#services/activity/activity_service'
import ConversationService, { type Task } from '#services/conversations/conversation_service'
import MemoryService from '#services/memory/memory_service'
import MonitorService from '#services/monitoring/monitor_service'
import NotificationService from '#services/tasks/notification_service'
import OutboxService from '#services/queue/outbox_service'
import UserRecipientService from '#services/account/user_recipient_service'
import UserSecretService, {
  type PreparedConnectionTokenStore,
} from '#services/secrets/user_secret_service'
import { TASK_DISPATCH_JOB_NAME } from '#services/approvals/approval_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import ConnectorToolGate from '#services/connections/connector_tool_gate'
import type { Actor } from '#services/actor'
import ConnectionNotFoundException from '#exceptions/connections/connection_not_found_exception'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'

export const OAUTH_INTENTS = ['connect', 'upgrade', 'reconnect'] as const
export type OAuthIntent = (typeof OAUTH_INTENTS)[number]

export interface ConnectorAuthorization {
  definition: ConnectorDefinition
  credentials: ConnectorOAuthCredentials
  /** The link this round raises or reconnects; null for a new one. */
  connectionId: string | null
  scopes: string[]
}

export interface CompleteOAuthInput {
  connector: string
  intent: OAuthIntent
  connectionId?: string | null
  /** Provider-side account id from the Ally user payload. */
  externalAccountId: string
  label: string
  accessToken: string
  refreshToken?: string | null
  accessExpiresAt?: Date | null
  /** Scopes actually granted by this authorization round. */
  grantedScopes: string[]
}

export interface AvailableConnector {
  definition: ConnectorDefinition
  enabled: boolean
  configured: boolean
}

export interface DependentTaskSummary {
  id: string
  title: string | null
  status: string
}

export interface ConnectionSummary {
  connection: Connection
  permissions: ConnectionPermission[]
  dependentTasks: DependentTaskSummary[]
  dependentMonitorCount: number
}

export interface DisconnectOutcome {
  connection: Connection
  stoppedTaskTitles: string[]
  stoppedMonitorCount: number
  stoppedMonitorTitles: string[]
  erasedMemories: number
}

/** Refresh when the access token expires within this window (SCR-07). */
const REFRESH_SKEW_MS = 60_000
const PAUSABLE_TASK_STATUSES = ['queued', 'running', 'waiting_approval', 'waiting_input'] as const

/**
 * The connections service (K062, P016): OAuth completion behind
 * Ally, token storage through the K041 secrets doorway (CN-05),
 * access-level changes with incremental authorization (INT-11,
 * CN-02), the INT-21 disconnect cascade and INT-23 stopped/reconnect
 * lifecycle — each in ONE transaction together with its INT-15
 * activity line. Dependent work pauses through the owning modules'
 * services (ARC-31): tasks via the conversation doorway at
 * `paused_reason='connection'` (the K053 sweeper's resume signal),
 * monitors via the monitoring doorway. Tokens never leave the
 * secrets store except into `getUsableAccessToken` for the calling
 * tool; the model never sees them (SCR-02).
 */
@inject()
export default class ConnectionService {
  constructor(
    private connections: ConnectionRepository,
    private permissions: ConnectionPermissionRepository,
    private registry: ConnectorRegistry,
    private credentials: ConnectorCredentialsService,
    private secrets: UserSecretService,
    private activity: ActivityService,
    private gate: ConnectorToolGate,
    private conversations: ConversationService,
    private monitors: MonitorService,
    private memories: MemoryService,
    private notifications: NotificationService,
    private outbox: OutboxService,
    private recipients: UserRecipientService,
    private transport: ConnectorOAuthTransport,
    private resourceLimits: ResourceLimits,
    // Optional so existing manual constructions keep working; the
    // container always supplies the bound policy (EXT-14).
    private resourcePolicy?: ResourcePolicy
  ) {}

  // -- dashboard reads ------------------------------------------------------

  async listAvailable(actor: Actor): Promise<AvailableConnector[]> {
    const available: AvailableConnector[] = []
    for (const definition of this.registry.list()) {
      available.push({
        definition,
        enabled: await this.credentials.isEnabled(definition.id),
        configured: await this.credentials.hasCredentials(definition.id),
      })
    }
    void actor
    return available
  }

  async listConnections(actor: Actor): Promise<ConnectionSummary[]> {
    const rows = await this.connections.listForUser(actor.userId)
    const grants = await this.permissions.listForConnections(
      actor.userId,
      rows.map((row) => row.id)
    )
    const grantsByConnection = new Map<string, ConnectionPermission[]>()
    for (const grant of grants) {
      const list = grantsByConnection.get(grant.connectionId) ?? []
      list.push(grant)
      grantsByConnection.set(grant.connectionId, list)
    }
    const summaries: ConnectionSummary[] = []
    for (const connection of rows) {
      summaries.push({
        connection,
        permissions: grantsByConnection.get(connection.id) ?? [],
        dependentTasks: await this.dependentTasksFor(actor.userId, connection.id),
        dependentMonitorCount: await this.dependentMonitorCount(actor.userId, connection.id),
      })
    }
    return summaries
  }

  async getForUser(actor: Actor, connectionId: string): Promise<Connection> {
    const connection = await this.connections.findForUser(actor.userId, connectionId)
    if (!connection) {
      throw new ConnectionNotFoundException()
    }
    return connection
  }

  /**
   * Pre bargains for the OAuth start route: the connector must exist,
   * be instance-enabled (INT-42 core half) and have credentials, and
   * a fresh link must fit under the INT-05 cap. Throws the typed
   * invalid-request refusal the controller flashes.
   */
  async assertConnectable(
    actor: Actor,
    connectorId: string,
    intent: OAuthIntent = 'connect'
  ): Promise<ConnectorDefinition> {
    const definition = this.registry.get(connectorId)
    if (!definition) {
      throw new InvalidConnectionRequestException('unknown_connector')
    }
    if (!(await this.credentials.isEnabled(connectorId))) {
      throw new InvalidConnectionRequestException('connector_disabled')
    }
    if (!(await this.credentials.hasCredentials(connectorId))) {
      throw new InvalidConnectionRequestException('connector_not_configured')
    }
    // K062-R6: the INT-05 cap gates NEW links only — upgrade and
    // reconnect rounds re-authorize an existing link (R5: read
    // through the ResourceLimits seam, never the setting directly).
    if (intent === 'connect') {
      const policy = await this.policyFor(actor)
      if (policy && !policyAllowsFeature(policy, 'connections')) {
        throw new InvalidConnectionRequestException('connection_limit')
      }
      const cap = await this.maxConnectionsFor(actor)
      if (cap !== null) {
        const active = await this.connections.countUsableForUser(actor.userId)
        if (active >= cap) {
          throw new InvalidConnectionRequestException('connection_limit')
        }
      }
    }
    return definition
  }

  /**
   * What one round on the provider's page asks for: the least scopes for a
   * new link, only the added ones for a raise, and what the link already had
   * for a reconnect (CN-02).
   */
  async authorizationFor(
    actor: Actor,
    request: { connector: string; intent: OAuthIntent; connectionId: string | null }
  ): Promise<ConnectorAuthorization> {
    const { connector, intent } = request
    const definition = await this.assertConnectable(actor, connector, intent)
    const credentials = await this.credentials.resolveCredentials(connector)
    if (!credentials) {
      throw new InvalidConnectionRequestException('connector_not_configured')
    }
    const { readScopes, writeScopes } = definition
    if (intent === 'connect') {
      return { definition, credentials, connectionId: null, scopes: readScopes }
    }

    const connection = request.connectionId
      ? await this.getForUser(actor, request.connectionId)
      : null
    if (connection?.connector !== connector) {
      throw new ConnectionNotFoundException()
    }
    let scopes = connection.grantedScopeList
    if (intent === 'upgrade') {
      scopes = this.upgradeScopesFor(connection)
    } else if (scopes.length === 0 && connection.accessLevel === 'write') {
      scopes = [...readScopes, ...writeScopes]
    }
    return {
      definition,
      credentials,
      connectionId: connection.id,
      scopes: scopes.length > 0 ? scopes : readScopes,
    }
  }

  private async policyFor(actor: Actor) {
    const policy = this.resourcePolicy ?? (await app.container.make(ResourcePolicy))
    return policy.forActor(actor)
  }

  /**
   * INT-05 cap via the ResourceLimits seam (EXT-04), tightened by
   * the actor's linked-account policy cap (K150, EXT-14);
   * absent everywhere = unlimited.
   */
  private async maxConnectionsFor(actor: Actor): Promise<number | null> {
    const [limits, policy] = await Promise.all([
      this.resourceLimits.forActor(actor),
      this.policyFor(actor),
    ])
    return tightestLimit(limits.maxConnections ?? null, policy.maxLinkedAccounts)
  }

  /**
   * K062-R2: permissions whose required scopes are all inside the
   * PROVIDER-granted set. Scope-less providers (no permissionScopes
   * map) grant their whole level pool.
   */
  private grantedPermissionsFor(
    definition: ConnectorDefinition,
    grantedScopes: readonly string[],
    includeWrite: boolean
  ): string[] {
    const pool = includeWrite
      ? [...definition.readPermissions, ...definition.writePermissions]
      : definition.readPermissions
    if (!definition.permissionScopes) {
      return pool
    }
    const granted = new Set(grantedScopes)
    return pool.filter((permission) => {
      const needed = definition.permissionScopes?.[permission]
      return !needed || needed.every((scope) => granted.has(scope))
    })
  }

  /** K062-R4: the provider account must be the account this link was made for. */
  private assertAccountMatches(connection: Connection, input: CompleteOAuthInput): void {
    if (connection.externalAccountId !== input.externalAccountId) {
      throw new InvalidConnectionRequestException('account_mismatch')
    }
  }

  /** Sweeper doorway (K062-R3): is this owner's link live again? */
  async isActiveConnection(userId: string, connectionId: string): Promise<boolean> {
    const connection = await this.connections.findForUser(userId, connectionId)
    return connection?.status === 'active'
  }

  /** Scopes an upgrade round must request: write scopes not yet granted (CN-02). */
  upgradeScopesFor(connection: Connection): string[] {
    const definition = this.registry.get(connection.connector)
    if (!definition) {
      return []
    }
    const granted = new Set(connection.grantedScopeList)
    return definition.writeScopes.filter((scope) => !granted.has(scope))
  }

  // -- OAuth completion -----------------------------------------------------

  /**
   * Lands a completed provider authorization. `connect` always
   * creates a `read` link (INT-11) — a revoked row for the same
   * external account revives instead of violating the unique index.
   * `upgrade` raises to write with only the added scopes granted in
   * this round. `reconnect` revives a stopped/revoked link, stores
   * fresh tokens and auto-resumes connection-paused dependents
   * (INT-23). Every path writes its INT-15 activity line in the
   * same transaction as the token store.
   */
  async completeOAuth(actor: Actor, input: CompleteOAuthInput): Promise<Connection> {
    const definition = this.registry.get(input.connector)
    if (!definition) {
      throw new InvalidConnectionRequestException('unknown_connector')
    }
    // Key material BEFORE the transaction (K041-R1 mint tx must not
    // nest on a second pool connection — K062 deadlock note).
    const prepared = await this.secrets.prepareConnectionTokenStore(actor.userId)
    const cap = await this.maxConnectionsFor(actor)
    return db.transaction(async (trx) => {
      if (input.intent === 'connect') {
        return this.completeConnect(actor, definition, input, trx, prepared, cap)
      }
      if (input.intent === 'upgrade') {
        return this.completeUpgrade(actor, definition, input, trx, prepared)
      }
      return this.completeReconnect(actor, definition, input, trx, prepared)
    })
  }

  private async completeConnect(
    actor: Actor,
    definition: ConnectorDefinition,
    input: CompleteOAuthInput,
    trx: TransactionClientContract,
    prepared: PreparedConnectionTokenStore,
    cap: number | null
  ): Promise<Connection> {
    const existing = await this.connections.findByExternalAccount(
      actor.userId,
      definition.id,
      input.externalAccountId,
      trx
    )
    if (existing && existing.status !== 'revoked') {
      throw new InvalidConnectionRequestException('already_connected')
    }

    let connection: Connection
    if (existing) {
      // Re-linking a disconnected account revives its row (INT-20
      // disconnect kept the row as `revoked` precisely for this).
      const moved = await this.connections.transitionStatus(
        actor.userId,
        existing.id,
        ['revoked'],
        'active',
        trx
      )
      if (!moved) {
        throw new InvalidConnectionRequestException('already_connected')
      }
      await this.connections.update(
        actor.userId,
        existing.id,
        {
          label: input.label,
          accessLevel: 'read',
          grantedScopes: input.grantedScopes,
        },
        trx
      )
      await this.permissions.revokeAllExcept(actor.userId, existing.id, [], trx)
      connection = (await this.connections.findForUser(actor.userId, existing.id, trx))!
    } else {
      if (cap !== null) {
        const active = await this.connections.countUsableForUser(actor.userId, trx)
        if (active >= cap) {
          throw new InvalidConnectionRequestException('connection_limit')
        }
      }
      connection = await this.connections.create(
        {
          userId: actor.userId,
          connector: definition.id,
          externalAccountId: input.externalAccountId,
          label: input.label,
          accessLevel: 'read',
          grantedScopes: input.grantedScopes,
        },
        trx
      )
    }

    await this.grantPermissions(
      actor,
      connection,
      this.grantedPermissionsFor(definition, input.grantedScopes, false),
      trx
    )
    await this.storeTokens(actor, definition, connection, input, trx, prepared)
    await this.activity.append(
      actor,
      {
        action: 'connection.connected',
        service: definition.id,
        decisionSource: 'user',
        result: 'success',
        accountLabel: connection.label,
        params: { connector: definition.id, connectionId: connection.id, accessLevel: 'read' },
      },
      trx
    )
    return connection
  }

  private async completeUpgrade(
    actor: Actor,
    definition: ConnectorDefinition,
    input: CompleteOAuthInput,
    trx: TransactionClientContract,
    prepared: PreparedConnectionTokenStore
  ): Promise<Connection> {
    const connection = await this.ownedConnection(actor, input.connectionId, trx)
    // K062-R4: a revoked link was disconnected by the owner — an
    // upgrade round must not silently revive it; reconnect instead.
    if (connection.status === 'revoked') {
      throw new InvalidConnectionRequestException('connection_revoked')
    }
    this.assertAccountMatches(connection, input)
    const from = connection.accessLevel
    if (connection.status === 'stopped') {
      await this.connections.transitionStatus(
        actor.userId,
        connection.id,
        ['stopped'],
        'active',
        trx
      )
    }
    const granted = [...new Set([...connection.grantedScopeList, ...input.grantedScopes])]
    // K062-R2: the level rises only when EVERY write scope is in the
    // provider-granted set; permissions follow the granted scopes
    // either way (partial grant → stays read, granted write perms only).
    const grantedSet = new Set(granted)
    const level: ConnectionAccessLevel = definition.writeScopes.every((scope) =>
      grantedSet.has(scope)
    )
      ? 'write'
      : (from as ConnectionAccessLevel)
    await this.connections.update(
      actor.userId,
      connection.id,
      { accessLevel: level, grantedScopes: granted },
      trx
    )
    await this.storeTokens(actor, definition, connection, input, trx, prepared)
    await this.grantPermissions(
      actor,
      connection,
      this.grantedPermissionsFor(definition, granted, true),
      trx
    )
    if (level !== from) {
      await this.appendLevelActivity(actor, connection, from, level, trx)
    }
    return (await this.connections.findForUser(actor.userId, connection.id, trx))!
  }

  private async completeReconnect(
    actor: Actor,
    definition: ConnectorDefinition,
    input: CompleteOAuthInput,
    trx: TransactionClientContract,
    prepared: PreparedConnectionTokenStore
  ): Promise<Connection> {
    const connection = await this.ownedConnection(actor, input.connectionId, trx)
    this.assertAccountMatches(connection, input)
    const wasStopped = connection.status === 'stopped'
    const wasRevoked = connection.status === 'revoked'
    const moved = await this.connections.transitionStatus(
      actor.userId,
      connection.id,
      ['stopped', 'revoked'],
      'active',
      trx
    )
    if (!moved && connection.status === 'active') {
      // A live link re-authorized in place (token rotation): refresh
      // the stored tokens and scopes, no lifecycle change.
    }
    const granted =
      input.grantedScopes.length > 0
        ? [...new Set([...connection.grantedScopeList, ...input.grantedScopes])]
        : connection.grantedScopeList
    await this.connections.update(
      actor.userId,
      connection.id,
      { label: input.label || connection.label, grantedScopes: granted },
      trx
    )
    await this.storeTokens(actor, definition, connection, input, trx, prepared)
    await this.grantPermissions(
      actor,
      connection,
      this.grantedPermissionsFor(definition, granted, connection.accessLevel === 'write'),
      trx
    )
    await this.activity.append(
      actor,
      {
        action: 'connection.reconnected',
        service: definition.id,
        decisionSource: 'user',
        result: 'success',
        accountLabel: connection.label,
        params: {
          connector: definition.id,
          connectionId: connection.id,
          accessLevel: connection.accessLevel,
        },
      },
      trx
    )
    // K062-R9: reconnecting a revoked link resumes dependents too,
    // exactly like the stopped path.
    if (wasStopped || wasRevoked) {
      await this.resumeDependents(actor, connection, trx)
    }
    return (await this.connections.findForUser(actor.userId, connection.id, trx))!
  }

  // -- access level & permissions ------------------------------------------

  /**
   * Direct level changes: downgrade revokes the write permissions
   * immediately (INT-11). Raising to write is NOT done here — it
   * needs an incremental OAuth round for the added scopes, so this
   * refuses and the dashboard routes through the OAuth start with
   * intent `upgrade` (see {@link upgradeScopesFor}).
   */
  async setAccessLevel(
    actor: Actor,
    connectionId: string,
    accessLevel: ConnectionAccessLevel
  ): Promise<Connection> {
    if (!CONNECTION_ACCESS_LEVELS.includes(accessLevel)) {
      throw new InvalidConnectionRequestException('invalid_access_level')
    }
    const connection = await this.getForUser(actor, connectionId)
    if (connection.accessLevel === accessLevel) {
      return connection
    }
    if (accessLevel === 'write') {
      throw new InvalidConnectionRequestException('invalid_access_level')
    }
    const definition = this.registry.get(connection.connector)
    const from = connection.accessLevel
    await db.transaction(async (trx) => {
      const owned = await this.ownedConnection(actor, connectionId, trx)
      await this.connections.update(actor.userId, owned.id, { accessLevel: 'read' }, trx)
      if (definition) {
        await this.permissions.revokeAllExcept(
          actor.userId,
          owned.id,
          definition.readPermissions,
          trx
        )
      }
      await this.appendLevelActivity(actor, owned, from, 'read', trx)
    })
    return this.getForUser(actor, connectionId)
  }

  async grantPermission(
    actor: Actor,
    connectionId: string,
    permission: string,
    resource: string | null = null
  ): Promise<ConnectionPermission[]> {
    const connection = await this.getForUser(actor, connectionId)
    const definition = this.registry.get(connection.connector)
    const allowed = definition
      ? connection.accessLevel === 'write'
        ? [...definition.readPermissions, ...definition.writePermissions]
        : definition.readPermissions
      : []
    if (!allowed.includes(permission)) {
      throw new InvalidConnectionRequestException('invalid_permission')
    }
    await db.transaction(async (trx) => {
      const owned = await this.ownedConnection(actor, connectionId, trx)
      const granted = await this.permissions.grant(
        { userId: actor.userId, connectionId: owned.id, permission, resource },
        trx
      )
      if (granted) {
        await this.activity.append(
          actor,
          {
            action: 'connection.permission_granted',
            service: owned.connector,
            decisionSource: 'user',
            result: 'success',
            accountLabel: owned.label,
            params: { connector: owned.connector, connectionId: owned.id, permission },
          },
          trx
        )
      }
    })
    return this.permissions.listForConnection(actor.userId, connectionId)
  }

  /** K065: the tool-facing grant list behind folder-scope checks. */
  async listConnectionPermissions(
    actor: Actor,
    connectionId: string
  ): Promise<ConnectionPermission[]> {
    await this.getForUser(actor, connectionId)
    return this.permissions.listForConnection(actor.userId, connectionId)
  }

  async revokePermission(
    actor: Actor,
    connectionId: string,
    permission: string,
    resource: string | null = null
  ): Promise<ConnectionPermission[]> {
    await this.getForUser(actor, connectionId)
    await db.transaction(async (trx) => {
      const owned = await this.ownedConnection(actor, connectionId, trx)
      const revoked = await this.permissions.revoke(
        actor.userId,
        owned.id,
        permission,
        resource,
        trx
      )
      if (revoked) {
        await this.activity.append(
          actor,
          {
            action: 'connection.permission_revoked',
            service: owned.connector,
            decisionSource: 'user',
            result: 'success',
            accountLabel: owned.label,
            params: { connector: owned.connector, connectionId: owned.id, permission },
          },
          trx
        )
      }
    })
    return this.permissions.listForConnection(actor.userId, connectionId)
  }

  // -- disconnect / stopped --------------------------------------------------

  /**
   * Instant disconnect (INT-20/21) in one transaction: status
   * `revoked`, token secrets wiped through the K041 doorway,
   * dependent monitors stopped, dependent tasks paused at
   * `paused_reason='connection'`, the INT-15 activity line. The
   * INT-22 memory question defaults to KEEP (provided memory stays
   * unless the owner opted into erasing it here). Returns what
   * stopped so the dashboard can name it.
   */
  async disconnect(
    actor: Actor,
    connectionId: string,
    options: { eraseMemories?: boolean } = {}
  ): Promise<DisconnectOutcome> {
    const outcome = await db.transaction(async (trx) => {
      const connection = await this.ownedConnection(actor, connectionId, trx)
      const wasUsable = connection.status !== 'revoked'
      if (wasUsable) {
        await this.connections.transitionStatus(
          actor.userId,
          connection.id,
          ['active', 'stopped'],
          'revoked',
          trx
        )
      }
      await this.secrets.deleteConnectionSecretsInTransaction(actor.userId, connection.id, trx)

      let stoppedTaskTitles: string[] = []
      let stoppedMonitorCount = 0
      let stoppedMonitorTitles: string[] = []
      if (wasUsable) {
        stoppedTaskTitles = await this.pauseDependents(actor, connection, trx)
        const stoppedMonitors = await this.monitors.stopMonitorsForConnectionInTransaction(
          actor,
          connection.id,
          trx
        )
        stoppedMonitorCount = stoppedMonitors.length
        stoppedMonitorTitles = stoppedMonitors.map((monitor) => monitor.kind)
      }

      let erasedMemories = 0
      if (options.eraseMemories) {
        // K062-R14: candidates read inside the disconnect tx.
        const learned = await this.memories.findBySourceConnectionId(
          actor.userId,
          connection.id,
          trx
        )
        erasedMemories = await this.memories.deleteManyInTransaction(
          actor.userId,
          learned.map((memory) => memory.id),
          trx
        )
      }

      await this.activity.append(
        actor,
        {
          action: 'connection.disconnected',
          service: connection.connector,
          decisionSource: 'user',
          result: 'success',
          accountLabel: connection.label,
          params: {
            connector: connection.connector,
            connectionId: connection.id,
            erasedMemories,
            stoppedTasks: stoppedTaskTitles.length,
            stoppedMonitors: stoppedMonitorCount,
          },
        },
        trx
      )
      return {
        connection,
        stoppedTaskTitles,
        stoppedMonitorCount,
        stoppedMonitorTitles,
        erasedMemories,
      } satisfies DisconnectOutcome
    })
    return outcome
  }

  /**
   * Provider-side revocation / refresh failure (INT-23): the link
   * becomes `stopped` (not revoked — reconnect revives it), dependent
   * work pauses exactly like a disconnect, and the owner gets a
   * notification naming the reconnect path. Idempotent: stopping an
   * already stopped/revoked link changes nothing.
   */
  async markStopped(
    actor: Actor,
    connectionId: string,
    reason = 'refresh_failed'
  ): Promise<Connection> {
    const connection = await this.getForUser(actor, connectionId)
    if (connection.status !== 'active') {
      return connection
    }
    await db.transaction(async (trx) => {
      const owned = await this.ownedConnection(actor, connectionId, trx)
      const moved = await this.connections.transitionStatus(
        actor.userId,
        owned.id,
        ['active'],
        'stopped',
        trx
      )
      if (!moved) {
        return
      }
      await this.pauseDependents(actor, owned, trx)
      await this.monitors.stopMonitorsForConnectionInTransaction(actor, owned.id, trx)
      await this.activity.append(
        actor,
        {
          action: 'connection.stopped',
          service: owned.connector,
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'failed',
          accountLabel: owned.label,
          params: { connector: owned.connector, connectionId: owned.id, reason },
        },
        trx
      )
      const locale = await this.localeFor(actor.userId)
      const text = i18nManager.locale(locale).t('connections.stoppedNotice', {
        connector: owned.connector,
        label: owned.label,
      })
      await this.notifications.createGroupedNotification(
        {
          userId: actor.userId,
          kind: 'connection.stopped',
          text,
          groupKey: `connection:${owned.id}:stopped`,
          deliverAfter: DateTime.now(),
        },
        trx
      )
    })
    return this.getForUser(actor, connectionId)
  }

  // -- token use -------------------------------------------------------------

  /**
   * The ONLY token read path for connector tools (CN-05, SCR-03):
   * asserts the gate, returns the live access token, refreshes it
   * first when it expired or is about to (SCR-07) and re-stores the
   * bundle encrypted in the same call. A failed refresh marks the
   * link stopped (INT-23) and refuses typed — never a silent retry.
   * Touches `last_used_at` (INT-06).
   */
  async getUsableAccessToken(
    actor: Actor,
    connectionId: string,
    permission?: string | null
  ): Promise<string> {
    const connection = await this.gate.assertUsable({
      userId: actor.userId,
      connectionId,
      permission: permission ?? null,
    })
    const definition = this.registry.get(connection.connector)
    if (!definition) {
      throw new ConnectorGateException({
        code: 'connection_stopped',
        connectionId: connection.id,
        message: 'The connection is stopped or missing.',
      })
    }
    const access = await this.secrets.resolveConnectionToken(
      actor.userId,
      connection.id,
      'oauth_access',
      definition.allowedHost
    )
    const now = Date.now()
    const expiresSoon =
      access?.expiresAt !== null &&
      access?.expiresAt !== undefined &&
      access.expiresAt.toJSDate().getTime() - now <= REFRESH_SKEW_MS
    if (access && !expiresSoon) {
      await this.touchLastUsed(actor.userId, connection.id)
      return access.value
    }

    return this.refreshConnectionTokens(actor, connection, definition)
  }

  /**
   * K063: forced rotation used by connector clients when the
   * provider answers 401 mid-call (token revoked/expired race).
   * Same classification as refresh-on-use (R7): transient failures
   * stay retryable, terminal auth failures stop the link.
   */
  async forceRefreshAccessToken(actor: Actor, connectionId: string): Promise<string> {
    const connection = await this.gate.assertUsable({
      userId: actor.userId,
      connectionId,
    })
    const definition = this.registry.get(connection.connector)
    if (!definition) {
      throw new ConnectorGateException({
        code: 'connection_stopped',
        connectionId: connection.id,
        message: 'The connection is stopped or missing.',
      })
    }
    return this.refreshConnectionTokens(actor, connection, definition)
  }

  private async refreshConnectionTokens(
    actor: Actor,
    connection: Connection,
    definition: ConnectorDefinition
  ): Promise<string> {
    const refresh = await this.secrets.resolveConnectionToken(
      actor.userId,
      connection.id,
      'oauth_refresh',
      definition.allowedHost
    )
    const credentials = await this.credentials.resolveCredentials(definition.id)
    if (!definition.supportsRefresh || !refresh || !credentials) {
      await this.markStopped(actor, connection.id, 'token_expired')
      throw new ConnectorGateException({
        code: 'connection_stopped',
        connectionId: connection.id,
        message: 'The connection is stopped or missing.',
      })
    }
    let bundle
    try {
      bundle = await this.transport.refreshAccessToken(definition, credentials, refresh.value)
    } catch (error) {
      // K062-R7: transient provider/network failures are retryable —
      // no stopped state, no pause cascade. Only terminal auth
      // failures (invalid_grant / revoked grant) stop the link.
      if (error instanceof ConnectorRefreshError && error.transient) {
        throw new InvalidConnectionRequestException('token_refresh_failed')
      }
      await this.markStopped(actor, connection.id, 'refresh_failed')
      throw new ConnectorGateException({
        code: 'connection_stopped',
        connectionId: connection.id,
        message: 'The connection is stopped or missing.',
      })
    }
    const preparedRefresh = await this.secrets.prepareConnectionTokenStore(actor.userId)
    await db.transaction(async (trx) => {
      await this.secrets.storeConnectionTokensInTransaction(
        actor.userId,
        connection.id,
        {
          label: definition.id,
          allowedHost: definition.allowedHost,
          accessToken: bundle.accessToken,
          refreshToken: bundle.refreshToken ?? refresh.value,
          accessExpiresAt: bundle.expiresAt,
        },
        trx,
        preparedRefresh
      )
      await this.connections.update(
        actor.userId,
        connection.id,
        { lastUsedAt: DateTime.now() },
        trx
      )
    })
    return bundle.accessToken
  }

  /** INT-05 tool-side resolution (delegates to the gate's typed refusal). */
  async resolveConnectionForTool(input: {
    userId: string
    connector: string
    reference?: string | null
    permission?: string | null
    resource?: string | null
  }): Promise<Connection> {
    return this.gate.resolveConnectionForTool(input)
  }

  // -- erasure ---------------------------------------------------------------

  async countConnectionsForUser(userId: string): Promise<number> {
    // K062-R14: erasure counts every link, revoked included.
    return this.connections.countAllForUser(userId)
  }

  /** Tx-joining wipe for the everything erasure (K046 chunk; secrets go through their own chunk). */
  async deleteAllConnectionsInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    await this.permissions.deleteAllForUser(userId, trx)
    return this.connections.deleteAllForUser(userId, trx)
  }

  // -- internals ---------------------------------------------------------------

  private async ownedConnection(
    actor: Actor,
    connectionId: string | null | undefined,
    trx: TransactionClientContract
  ): Promise<Connection> {
    if (!connectionId) {
      throw new ConnectionNotFoundException()
    }
    const connection = await this.connections.findForUser(actor.userId, connectionId, trx)
    if (!connection) {
      throw new ConnectionNotFoundException()
    }
    return connection
  }

  private async storeTokens(
    actor: Actor,
    definition: ConnectorDefinition,
    connection: Connection,
    input: CompleteOAuthInput,
    trx: TransactionClientContract,
    prepared: PreparedConnectionTokenStore
  ): Promise<void> {
    await this.secrets.storeConnectionTokensInTransaction(
      actor.userId,
      connection.id,
      {
        label: definition.id,
        allowedHost: definition.allowedHost,
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? null,
        accessExpiresAt: input.accessExpiresAt ?? null,
      },
      trx,
      prepared
    )
  }

  private async grantPermissions(
    actor: Actor,
    connection: Connection,
    permissions: readonly string[],
    trx: TransactionClientContract
  ): Promise<void> {
    for (const permission of permissions) {
      await this.permissions.grant(
        { userId: actor.userId, connectionId: connection.id, permission, resource: null },
        trx
      )
    }
  }

  private async appendLevelActivity(
    actor: Actor,
    connection: Connection,
    from: string,
    to: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await this.activity.append(
      actor,
      {
        action: 'connection.access_level_changed',
        service: connection.connector,
        decisionSource: 'user',
        result: 'success',
        accountLabel: connection.label,
        params: {
          connector: connection.connector,
          connectionId: connection.id,
          fromLevel: from,
          toLevel: to,
        },
      },
      trx
    )
  }

  private async touchLastUsed(userId: string, connectionId: string): Promise<void> {
    await this.connections.update(userId, connectionId, { lastUsedAt: DateTime.now() })
  }

  private async localeFor(userId: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    return recipient?.locale ?? 'en'
  }

  private async dependentTaskIds(userId: string, connectionId: string): Promise<string[]> {
    const steps = await this.conversations.findStepsByConnectionForUser(userId, connectionId)
    return [...new Set(steps.map((step) => step.taskId))]
  }

  private async dependentTasksFor(
    userId: string,
    connectionId: string
  ): Promise<DependentTaskSummary[]> {
    const tasks: DependentTaskSummary[] = []
    for (const taskId of await this.dependentTaskIds(userId, connectionId)) {
      const task = await this.conversations.findTaskForUser(userId, taskId)
      // K062-R14: terminal tasks are not dependents worth naming.
      if (
        task &&
        task.status !== 'completed' &&
        task.status !== 'failed' &&
        task.status !== 'cancelled'
      ) {
        tasks.push({ id: task.id, title: task.title, status: task.status })
      }
    }
    return tasks
  }

  private async dependentMonitorCount(userId: string, connectionId: string): Promise<number> {
    const all = await this.monitors.listMonitorsForUser(userId)
    return all.filter((monitor) => monitor.connectionId === connectionId).length
  }

  /**
   * Pauses every non-terminal task behind steps bound to this
   * connection at `paused_reason='connection'` inside the caller's
   * transaction (mirrors the runner's resource pause: system notice
   * + notification + `task.paused` activity). Returns the titles
   * that stopped so the caller names them.
   */
  private async pauseDependents(
    actor: Actor,
    connection: Connection,
    trx: TransactionClientContract
  ): Promise<string[]> {
    const titles: string[] = []
    const locale = await this.localeFor(actor.userId)
    for (const taskId of await this.dependentTaskIdsInTransaction(
      actor.userId,
      connection.id,
      trx
    )) {
      const task = await this.conversations.findTaskForUser(actor.userId, taskId)
      if (!task || !(PAUSABLE_TASK_STATUSES as readonly string[]).includes(task.status)) {
        continue
      }
      const moved = await this.conversations.transitionTaskStatus(
        actor.userId,
        task.id,
        [...PAUSABLE_TASK_STATUSES],
        'paused',
        { pausedReason: 'connection' },
        trx
      )
      if (!moved) {
        continue
      }
      const title = task.title?.trim() ? task.title : task.id.slice(0, 8)
      titles.push(title)
      const text = i18nManager.locale(locale).t('connections.taskPaused', {
        title,
        connector: connection.connector,
      })
      await this.conversations.appendMessage(
        actor,
        {
          conversationId: task.conversationId,
          role: 'system',
          inputType: 'text',
          content: text,
          card: { type: 'task', id: task.id },
        },
        trx
      )
      await this.notifications.createTaskNotification(
        {
          userId: actor.userId,
          kind: 'task.paused_resource',
          taskId: task.id,
          text,
          urgent: false,
          groupKey: `task:${task.id}:task.paused_resource`,
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'task.paused',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { taskId: task.id, reason: 'connection', connectionId: connection.id },
          taskId: task.id,
        },
        trx
      )
    }
    return titles
  }

  /**
   * Reconnect resume (INT-23): connection-paused tasks go back to
   * `queued` with a dispatch wake-up in the same transaction (the
   * K053 sweeper remains the backstop), and stopped monitors
   * reactivate through the monitoring doorway.
   */
  private async resumeDependents(
    actor: Actor,
    connection: Connection,
    trx: TransactionClientContract
  ): Promise<void> {
    await this.monitors.resumeMonitorsForConnectionInTransaction(actor, connection.id, trx)
    for (const taskId of await this.dependentTaskIdsInTransaction(
      actor.userId,
      connection.id,
      trx
    )) {
      const task: Task | null = await this.conversations.findTaskForUser(actor.userId, taskId)
      if (!task || task.status !== 'paused' || task.pausedReason !== 'connection') {
        continue
      }
      const moved = await this.conversations.transitionTaskStatus(
        actor.userId,
        task.id,
        ['paused'],
        'queued',
        { pausedReason: null },
        trx
      )
      if (moved) {
        await this.outbox.add(actor.userId, TASK_DISPATCH_JOB_NAME, { taskId: task.id }, trx, {
          jobId: `task:dispatch:${task.id}`,
        })
      }
    }
  }

  private async dependentTaskIdsInTransaction(
    userId: string,
    connectionId: string,
    trx: TransactionClientContract
  ): Promise<string[]> {
    const steps = await this.conversations.findStepsByConnectionForUser(userId, connectionId, trx)
    return [...new Set(steps.map((step) => step.taskId))]
  }
}
