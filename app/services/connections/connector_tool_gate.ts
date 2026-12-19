import { inject } from '@adonisjs/core'
import { ConnectorRegistry } from '#contracts/connector'
import type Connection from '#models/connection'
import ConnectionRepository from '#repositories/connections/connection_repository'
import ConnectionPermissionRepository from '#repositories/connections/connection_permission_repository'
import ConnectorGateException, {
  type ConnectorCandidate,
} from '#exceptions/connections/connector_gate_exception'

export interface AssertUsableInput {
  userId: string
  connectionId: string
  /** INT-14 permission the calling tool needs (CN-03), when it has one. */
  permission?: string | null
  /** Optional resource scope (a calendar id, a folder id, ...). */
  resource?: string | null
}

export interface ResolveConnectionInput {
  userId: string
  connector: string
  /**
   * The user's words for WHICH account (id or label, INT-05). Absent
   * means "the only account of this connector" — with more than one
   * candidate the gate refuses ambiguous instead of guessing.
   */
  reference?: string | null
  permission?: string | null
  resource?: string | null
}

function candidateOf(connection: Connection): ConnectorCandidate {
  return {
    connectionId: connection.id,
    connector: connection.connector,
    label: connection.label,
    accessLevel: connection.accessLevel,
  }
}

/**
 * The connector tool gate (K062, CN-04/INT-13): every connector tool
 * asserts the link is usable and holds the required INT-14
 * permission BEFORE executing. Refusals are typed
 * (`connection_stopped` / `permission_denied` / `upgrade_required`
 * carrying the missing permission) so the task runner pauses with
 * an upgrade path — no execution, no fallback to another service.
 * A missing write-level permission reads as `upgrade_required` (the
 * user can raise the level), everything else as `permission_denied`.
 */
@inject()
export default class ConnectorToolGate {
  constructor(
    private connections: ConnectionRepository,
    private permissions: ConnectionPermissionRepository,
    private registry: ConnectorRegistry
  ) {}

  async assertUsable(input: AssertUsableInput): Promise<Connection> {
    const connection = await this.connections.findForUser(input.userId, input.connectionId)
    if (!connection || connection.status !== 'active') {
      throw new ConnectorGateException({
        code: 'connection_stopped',
        connectionId: input.connectionId,
        permission: input.permission ?? null,
        message:
          connection?.status === 'revoked'
            ? 'The connection was disconnected.'
            : 'The connection is stopped or missing.',
      })
    }
    const permission = input.permission?.trim() || null
    if (permission) {
      let granted = await this.permissions.hasPermission(
        input.userId,
        connection.id,
        permission,
        input.resource ?? null
      )
      // K067-R9: pre-K067 Notion links carry the legacy coarse
      // `write` grant (the old notion definition's write level).
      // For notion connections ONLY, a stored `write` row satisfies
      // the fine-grained create/edit permissions so existing links
      // self-heal at the gate without a re-upgrade round. `delete`
      // already existed under the same name and needs no compat.
      if (
        !granted &&
        connection.connector === 'notion' &&
        (permission === 'create' || permission === 'edit')
      ) {
        granted = await this.permissions.hasPermission(
          input.userId,
          connection.id,
          'write',
          input.resource ?? null
        )
      }
      // K065-R2: with no specific resource named, a resource-scoped
      // grant passes this COARSE gate for google_drive ONLY —
      // connection usable + some grant for the permission. The
      // Drive tools enforce the exact INT-14 folder subtree at
      // execution (they need provider ancestry lookups the gate
      // cannot do) and refuse typed outside the scope. Every other
      // connector still refuses here: a resource-only grant never
      // opens the coarse gate for them.
      const scopedGranted =
        !granted &&
        !input.resource &&
        connection.connector === 'google_drive' &&
        (await this.permissions.hasAnyResourcePermission(input.userId, connection.id, permission))
      if (!granted && !scopedGranted) {
        const definition = this.registry.get(connection.connector)
        const upgradeable = definition?.writePermissions.includes(permission) ?? false
        throw new ConnectorGateException({
          code: upgradeable ? 'upgrade_required' : 'permission_denied',
          connectionId: connection.id,
          permission,
          message: upgradeable
            ? 'This action needs a higher access level on the connection.'
            : 'The connection does not grant this permission.',
        })
      }
    }
    return connection
  }

  /**
   * INT-05 disambiguation: exact id/label match wins; a single
   * candidate is unambiguous; anything else refuses with the
   * candidate list for the model/user to pick from.
   */
  async resolveConnectionForTool(input: ResolveConnectionInput): Promise<Connection> {
    const candidates = await this.connections.listForConnector(input.userId, input.connector)
    const reference = input.reference?.trim()
    if (reference) {
      // K062-R11: an exact id match wins over any label; duplicate
      // labels are ambiguous (never first-wins).
      const byId = candidates.find((candidate) => candidate.id === reference)
      if (byId) {
        return this.assertUsable({
          userId: input.userId,
          connectionId: byId.id,
          permission: input.permission ?? null,
          resource: input.resource ?? null,
        })
      }
      const needle = reference.toLowerCase()
      const byLabel = candidates.filter(
        (candidate) => candidate.label.trim().toLowerCase() === needle
      )
      if (byLabel.length === 1) {
        return this.assertUsable({
          userId: input.userId,
          connectionId: byLabel[0].id,
          permission: input.permission ?? null,
          resource: input.resource ?? null,
        })
      }
      if (byLabel.length > 1) {
        throw new ConnectorGateException({
          code: 'ambiguous_connection',
          permission: input.permission ?? null,
          candidates: byLabel.map(candidateOf),
          message: 'More than one connected account carries that label; pick one by id.',
        })
      }
      throw new ConnectorGateException({
        code: 'ambiguous_connection',
        permission: input.permission ?? null,
        candidates: candidates.map(candidateOf),
        message: 'No connected account matches that reference.',
      })
    }
    if (candidates.length === 1) {
      return this.assertUsable({
        userId: input.userId,
        connectionId: candidates[0].id,
        permission: input.permission ?? null,
        resource: input.resource ?? null,
      })
    }
    throw new ConnectorGateException({
      code: 'ambiguous_connection',
      permission: input.permission ?? null,
      candidates: candidates.map(candidateOf),
      message:
        candidates.length === 0
          ? 'No account of this service is connected.'
          : 'More than one account of this service is connected; pick one.',
    })
  }
}
