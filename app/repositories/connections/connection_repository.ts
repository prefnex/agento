import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import Connection, {
  type ConnectionAccessLevel,
  type ConnectionAskLevel,
  type ConnectionStatus,
} from '#models/connection'

export interface CreateConnectionData {
  userId: string
  connector: string
  externalAccountId: string
  label: string
  accessLevel: ConnectionAccessLevel
  grantedScopes: string[]
}

export interface ConnectionPatch {
  label?: string
  accessLevel?: ConnectionAccessLevel
  askLevel?: ConnectionAskLevel | null
  grantedScopes?: string[]
  lastUsedAt?: DateTime | null
}

/**
 * All `connections` queries (ARC-10/11): owner-scoped through the
 * model's `forUser` scope, with conditional status transitions
 * (DAC-33) so a racing disconnect/reconnect can never double-apply.
 */
export default class ConnectionRepository {
  listForUser(userId: string, trx?: TransactionClientContract): Promise<Connection[]> {
    return Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('connected_at', 'desc')
      .exec()
  }

  /** Non-revoked links (the INT-06 dashboard "connected" list). */
  listUsableForUser(userId: string, trx?: TransactionClientContract): Promise<Connection[]> {
    return Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('status', '<>', 'revoked')
      .orderBy('connected_at', 'desc')
      .exec()
  }

  findForUser(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<Connection | null> {
    return Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', connectionId)
      .first()
  }

  findByExternalAccount(
    userId: string,
    connector: string,
    externalAccountId: string,
    trx?: TransactionClientContract
  ): Promise<Connection | null> {
    return Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connector', connector)
      .where('external_account_id', externalAccountId)
      .first()
  }

  /** Active + stopped links of one connector (INT-05 disambiguation). */
  listForConnector(
    userId: string,
    connector: string,
    trx?: TransactionClientContract
  ): Promise<Connection[]> {
    return Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connector', connector)
      .whereIn('status', ['active', 'stopped'])
      .orderBy('connected_at', 'desc')
      .exec()
  }

  create(data: CreateConnectionData, trx?: TransactionClientContract): Promise<Connection> {
    return Connection.create(
      {
        userId: data.userId,
        connector: data.connector,
        externalAccountId: data.externalAccountId,
        label: data.label,
        accessLevel: data.accessLevel,
        status: 'active',
        // Query-builder/model inserts do not JSON-encode PG arrays
        // for jsonb (run_repository depends_on precedent).
        grantedScopes: JSON.stringify(data.grantedScopes),
        connectedAt: DateTime.now(),
      },
      { client: trx }
    )
  }

  private patchData(patch: ConnectionPatch): Record<string, unknown> {
    const data: Record<string, unknown> = {}
    if (patch.label !== undefined) data.label = patch.label
    if (patch.accessLevel !== undefined) data.accessLevel = patch.accessLevel
    if (patch.askLevel !== undefined) data.askLevel = patch.askLevel
    if (patch.grantedScopes !== undefined) data.grantedScopes = JSON.stringify(patch.grantedScopes)
    if (patch.lastUsedAt !== undefined) data.lastUsedAt = patch.lastUsedAt?.toJSDate() ?? null
    return data
  }

  async update(
    userId: string,
    connectionId: string,
    patch: ConnectionPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', connectionId)
      .update(this.patchData(patch))
    return updated > 0
  }

  /**
   * Conditional status transition (DAC-33): lands only while the row
   * is still in one of `from`; resolves whether the row changed.
   */
  async transitionStatus(
    userId: string,
    connectionId: string,
    from: readonly ConnectionStatus[],
    to: ConnectionStatus,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', connectionId)
      .whereIn('status', [...from])
      .update({ status: to })
    return updated > 0
  }

  /** Count of links counting against the INT-05 cap (active + stopped). */
  async countUsableForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('status', ['active', 'stopped'])
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Every link of the owner regardless of status (K062-R14 erasure count). */
  async countAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Owner wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await Connection.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
