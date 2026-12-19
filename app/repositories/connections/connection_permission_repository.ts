import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ConnectionPermission from '#models/connection_permission'

export interface GrantPermissionData {
  userId: string
  connectionId: string
  permission: string
  resource: string | null
}

/**
 * All `connection_permissions` queries (INT-14): exact grant/revoke
 * of single rows, always owner-scoped. The unique index on
 * (connection, permission, resource) makes a re-grant idempotent at
 * the storage level; `grant` still reads first so callers can tell
 * "already granted" from "newly granted" for their activity entry.
 */
export default class ConnectionPermissionRepository {
  listForConnection(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<ConnectionPermission[]> {
    return ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
      .orderBy('permission', 'asc')
      .exec()
  }

  /** Grants of many connections at once (INT-06 list hydration). */
  async listForConnections(
    userId: string,
    connectionIds: string[],
    trx?: TransactionClientContract
  ): Promise<ConnectionPermission[]> {
    if (connectionIds.length === 0) {
      return []
    }
    return ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('connection_id', connectionIds)
      .orderBy('permission', 'asc')
      .exec()
  }

  findGrant(
    userId: string,
    connectionId: string,
    permission: string,
    resource: string | null,
    trx?: TransactionClientContract
  ): Promise<ConnectionPermission | null> {
    const query = ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
      .where('permission', permission)
    if (resource === null) {
      query.whereNull('resource')
    } else {
      query.where('resource', resource)
    }
    return query.first()
  }

  /** True when the permission is granted on at least one specific resource (INT-14). */
  async hasAnyResourcePermission(
    userId: string,
    connectionId: string,
    permission: string
  ): Promise<boolean> {
    const grant = await ConnectionPermission.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
      .where('permission', permission)
      .whereNotNull('resource')
      .first()
    return grant !== null
  }

  /** True when the permission is granted connection-wide or on `resource`. */
  async hasPermission(
    userId: string,
    connectionId: string,
    permission: string,
    resource?: string | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    if (await this.findGrant(userId, connectionId, permission, null, trx)) {
      return true
    }
    if (resource) {
      return (await this.findGrant(userId, connectionId, permission, resource, trx)) !== null
    }
    return false
  }

  async grant(data: GrantPermissionData, trx?: TransactionClientContract): Promise<boolean> {
    const existing = await this.findGrant(
      data.userId,
      data.connectionId,
      data.permission,
      data.resource,
      trx
    )
    if (existing) {
      return false
    }
    await ConnectionPermission.create(
      {
        userId: data.userId,
        connectionId: data.connectionId,
        permission: data.permission,
        resource: data.resource,
      },
      { client: trx }
    )
    return true
  }

  async revoke(
    userId: string,
    connectionId: string,
    permission: string,
    resource: string | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
      .where('permission', permission)
    if (resource === null) {
      query.whereNull('resource')
    } else {
      query.where('resource', resource)
    }
    const [deleted] = await query.delete()
    return deleted > 0
  }

  /** Revoke every grant except the keep-list (access-level downgrade). */
  async revokeAllExcept(
    userId: string,
    connectionId: string,
    keepPermissions: readonly string[],
    trx?: TransactionClientContract
  ): Promise<number> {
    const query = ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
    if (keepPermissions.length > 0) {
      query.whereNotIn('permission', [...keepPermissions])
    }
    const [deleted] = await query.delete()
    return deleted
  }

  /** Owner wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await ConnectionPermission.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
