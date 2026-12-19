import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import StorageLocation, { type StorageLocationKind } from '#models/storage_location'

export interface CreateStorageLocationData {
  userId: string
  kind: StorageLocationKind
  label: string | null
  connectionId?: string | null
  secretAccessId?: string | null
  secretRefreshId?: string | null
  isDefault?: boolean
}

export type StorageLocationStatus = 'available' | 'unavailable' | 'disconnected'

/**
 * Owns every `storage_locations` query (T204, K050): owner-scoped via
 * the model's `forUser` scope. Row semantics: a managed file carries
 * `backend_id` + the managed `location_id`; an external (Drive) file
 * carries `backend_id` null + its `location_id` (VLT-13 retrieval
 * resolves by location first, then backend). `connection_id` stays a
 * plain uuid until R38; the oauth secret ids live in
 * `secret_access_id`/`secret_refresh_id`.
 */
export default class StorageLocationRepository {
  create(
    data: CreateStorageLocationData,
    trx?: TransactionClientContract
  ): Promise<StorageLocation> {
    return StorageLocation.create(
      {
        userId: data.userId,
        kind: data.kind,
        label: data.label,
        connectionId: data.connectionId ?? null,
        secretAccessId: data.secretAccessId ?? null,
        secretRefreshId: data.secretRefreshId ?? null,
        isDefault: data.isDefault ?? false,
        status: 'available',
      },
      { client: trx }
    )
  }

  listForUser(userId: string, trx?: TransactionClientContract): Promise<StorageLocation[]> {
    return StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('created_at', 'asc')
      .exec()
  }

  findForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<StorageLocation | null> {
    return StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /**
   * The owner's UI locale for localized notices (K050 sweep): a
   * raw read keeps the vault module from importing the account
   * module's User model (ARC-31).
   */
  async findUserLocale(userId: string): Promise<string> {
    const result: unknown = await db.rawQuery('SELECT locale FROM users WHERE id = ?', [userId])
    const rows = Array.isArray(result)
      ? result
      : ((result as { rows?: unknown })?.rows as Array<{ locale?: string }> | undefined)
    return rows?.[0]?.locale === 'ar' ? 'ar' : 'en'
  }

  /** Lookup by id alone (bytes-store seam, which has no actor). */
  findById(id: string, trx?: TransactionClientContract): Promise<StorageLocation | null> {
    return StorageLocation.query({ client: trx }).where('id', id).first()
  }

  findDefault(userId: string, trx?: TransactionClientContract): Promise<StorageLocation | null> {
    return StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ isDefault: true })
      .first()
  }

  /**
   * The managed location, created on first use (K050 lazy-create;
   * the partial unique index makes the race-safe create possible).
   * It becomes the default only when the user has no default yet —
   * switching the default away must survive later ensure calls.
   */
  async ensureManaged(userId: string, trx?: TransactionClientContract): Promise<StorageLocation> {
    const existing = await this.findManaged(userId, trx)
    if (existing) {
      return existing
    }
    const hasDefault = (await this.findDefault(userId, trx)) !== null
    try {
      return await this.create(
        {
          userId,
          kind: 'managed',
          label: 'Managed',
          isDefault: !hasDefault,
        },
        trx
      )
    } catch {
      // Lost the create race — the winner's row is the managed one.
      const raced = await this.findManaged(userId, trx)
      if (raced) {
        return raced
      }
      throw new Error('Could not create the managed storage location')
    }
  }

  findManaged(userId: string, trx?: TransactionClientContract): Promise<StorageLocation | null> {
    return StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', 'managed')
      .orderBy('created_at', 'asc')
      .first()
  }

  /** All locations of one kind across users (the sweep driver). */
  listByKind(
    kind: StorageLocationKind,
    trx?: TransactionClientContract
  ): Promise<StorageLocation[]> {
    return StorageLocation.query({ client: trx })
      .where('kind', kind)
      .orderBy('created_at', 'asc')
      .exec()
  }

  async clearDefault(userId: string, trx?: TransactionClientContract): Promise<void> {
    await StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('is_default', true)
      .update({ isDefault: false })
  }

  async setDefault(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .update({ isDefault: true })
    return Number(rows[0] ?? 0) === 1
  }

  async updateStatus(
    userId: string,
    id: string,
    status: StorageLocationStatus,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .update({ status })
    return Number(rows[0] ?? 0) === 1
  }

  /** Conditional status change (DAC-33): only from the expected state. */
  async updateStatusFrom(
    userId: string,
    id: string,
    from: StorageLocationStatus,
    to: StorageLocationStatus,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await StorageLocation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: from })
      .update({ status: to })
    return Number(rows[0] ?? 0) === 1
  }
}
