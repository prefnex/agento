import { type DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UserDevice from '#models/user_device'

export interface CreateUserDeviceData {
  userId: string
  deviceLabel: string
  userAgent: string | null
  approxLocation: string | null
  lastIp: string | null
  signedInAt: DateTime
  lastSeenAt: DateTime
}

export default class UserDeviceRepository {
  create(data: CreateUserDeviceData, trx?: TransactionClientContract): Promise<UserDevice> {
    return UserDevice.create(
      {
        userId: data.userId,
        deviceLabel: data.deviceLabel,
        userAgent: data.userAgent,
        approxLocation: data.approxLocation,
        lastIp: data.lastIp,
        signedInAt: data.signedInAt,
        lastSeenAt: data.lastSeenAt,
        revokedAt: null,
      },
      { client: trx }
    )
  }

  findActiveByIdForUser(
    userId: string,
    deviceId: string,
    trx?: TransactionClientContract
  ): Promise<UserDevice | null> {
    return UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', deviceId)
      .whereNull('revoked_at')
      .first()
  }

  listActiveForUser(userId: string, trx?: TransactionClientContract): Promise<UserDevice[]> {
    return UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereNull('revoked_at')
      .orderBy('last_seen_at', 'desc')
      .exec()
  }

  /** The device's row, locked until the transaction ends. */
  lockActiveByIdForUser(
    userId: string,
    deviceId: string,
    trx: TransactionClientContract
  ): Promise<UserDevice | null> {
    return UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', deviceId)
      .whereNull('revoked_at')
      .forUpdate()
      .first()
  }

  /** The signed-in devices the user turned screen control on for (SCN-01). */
  listScreenControlEnabledForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<UserDevice[]> {
    return UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereNull('revoked_at')
      .whereNotNull('screen_control_enabled_at')
      .orderBy('last_seen_at', 'desc')
      .exec()
  }

  /** Whether an app that can control its screen ever signed in here and still is. */
  async hasScreenControlApp(userId: string): Promise<boolean> {
    const device = await UserDevice.query()
      .withScopes((s) => s.forUser(userId))
      .whereNull('revoked_at')
      .whereNotNull('screen_control_support')
      .first()
    return device !== null
  }

  async touchLastSeen(
    deviceId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<void> {
    const rows = await UserDevice.query({ client: trx })
      .where('id', deviceId)
      .update({ lastSeenAt: now })
    void rows
  }

  async revokeOneForUser(
    userId: string,
    deviceId: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', deviceId)
      .whereNull('revoked_at')
      .update({ revokedAt: now })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Revokes every active device except `keepDeviceId` (all of them when
   * null) and returns the revoked device ids.
   */
  async revokeAllExceptForUser(
    userId: string,
    keepDeviceId: string | null,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<string[]> {
    const query = UserDevice.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereNull('revoked_at')
    if (keepDeviceId) {
      query.whereNot('id', keepDeviceId)
    }
    const active = await query.select('id').exec()
    const ids = active.map((device) => device.id)
    if (ids.length === 0) {
      return ids
    }

    await UserDevice.query({ client: trx }).whereIn('id', ids).update({ revokedAt: now })
    return ids
  }

  /**
   * Hard-deletes rows revoked before the cutoff or not seen since (the
   * 90-day cleanup, DAT-10/IAM-16). Returns the number of deleted rows.
   */
  async deleteStaleBefore(cutoff: DateTime, trx?: TransactionClientContract): Promise<number> {
    const cutoffValue = cutoff.toJSDate()
    const rows = await UserDevice.query({ client: trx })
      .where((query) => {
        query
          .where((inner) => {
            inner.whereNotNull('revoked_at').where('revoked_at', '<', cutoffValue)
          })
          .orWhere('last_seen_at', '<', cutoffValue)
      })
      .delete()
    return Number(Array.isArray(rows) ? (rows[0] ?? 0) : rows)
  }
}
