import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type User from '#models/user'

export type UserRole = 'user' | 'instance_admin'
export type UserLocale = 'ar' | 'en'

export interface CreateUserData {
  fullName: string | null
  email: string
  password: string
  role: UserRole
  locale: UserLocale
  timezone: string
  emailVerifiedAt?: DateTime | null
}

export interface UpdateUserProfileData {
  fullName?: string | null
  locale?: UserLocale
  timezone?: string
}

export default class UserRepository {
  async findById(userId: string, trx?: TransactionClientContract): Promise<User | null> {
    // Lazy: the mail provider loads this before hash is bound at boot, so User must load lazily.
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx }).where('id', userId).first()
  }

  async findByEmail(email: string, trx?: TransactionClientContract): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx }).where('email', email).first()
  }

  async countAll(trx?: TransactionClientContract): Promise<number> {
    const { default: UserModel } = await import('#models/user')
    const rows = await UserModel.query({ client: trx }).count('* as total')
    return Number(rows[0].$extras.total)
  }

  async acquireFirstUserLock(trx: TransactionClientContract): Promise<void> {
    await trx.rawQuery('SELECT pg_advisory_xact_lock(?, ?)', [1001, 1])
  }

  async createUser(data: CreateUserData, trx?: TransactionClientContract): Promise<User> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.create(
      {
        fullName: data.fullName,
        email: data.email,
        password: data.password,
        role: data.role,
        locale: data.locale,
        timezone: data.timezone,
        emailVerifiedAt: data.emailVerifiedAt ?? null,
      },
      { client: trx }
    )
  }

  async markEmailVerified(
    userId: string,
    verifiedAt: DateTime,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ emailVerifiedAt: verifiedAt })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  async updatePassword(
    userId: string,
    newPassword: string,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    // `withAuthFinder(hash)` hashes the plain password on save.
    user.merge({ password: newPassword })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  async updateEmail(
    userId: string,
    newEmail: string,
    verifiedAt: DateTime,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ email: newEmail, emailVerifiedAt: verifiedAt })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  async verifyCredentials(email: string, password: string): Promise<User> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.verifyCredentials(email, password)
  }

  async updateProfile(
    userId: string,
    data: UpdateUserProfileData,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    const updates: Partial<{ fullName: string | null; locale: UserLocale; timezone: string }> = {}
    if (data.fullName !== undefined) updates.fullName = data.fullName
    if (data.locale !== undefined) updates.locale = data.locale
    if (data.timezone !== undefined) updates.timezone = data.timezone

    user.merge(updates)
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** ACC-13: pause the assistant until `pausedUntil` (null = until manually resumed). */
  async setAssistantPaused(
    userId: string,
    pausedUntil: DateTime | null,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ status: 'paused', pausedUntil })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** ACC-13: clear the assistant pause and restore the active status. */
  async clearAssistantPause(userId: string, trx?: TransactionClientContract): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ status: 'active', pausedUntil: null })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** ACC-12: close the account, recording `closed_at`/`purge_after` and clearing any pause. */
  async setClosed(
    userId: string,
    closedAt: DateTime,
    purgeAfter: DateTime,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ status: 'closed', closedAt, purgeAfter, pausedUntil: null })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** ACC-12: reopen a closed account inside the grace period, clearing the closure stamps. */
  async clearClosed(userId: string, trx?: TransactionClientContract): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null

    user.merge({ status: 'active', closedAt: null, purgeAfter: null, pausedUntil: null })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** Every user id (K047-R3 retention purge enumerates accounts). */
  async listAllIds(trx?: TransactionClientContract): Promise<string[]> {
    const { default: UserModel } = await import('#models/user')
    const rows = await UserModel.query({ client: trx }).select('id')
    return rows.map((row) => row.id)
  }

  /** Active instance admins (role `instance_admin`), oldest first. */
  async listInstanceAdmins(trx?: TransactionClientContract): Promise<User[]> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx })
      .where('role', 'instance_admin')
      .where('status', 'active')
      .orderBy('created_at', 'asc')
      .exec()
  }

  /** Every account for the instance-admin list (K183), oldest first. */
  async listAllForAdmin(trx?: TransactionClientContract): Promise<User[]> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx }).orderBy('created_at', 'asc').exec()
  }

  /** Active `instance_admin` count (K183): the last one cannot be suspended. */
  async countActiveInstanceAdmins(trx?: TransactionClientContract): Promise<number> {
    const { default: UserModel } = await import('#models/user')
    const row = await UserModel.query({ client: trx })
      .where('role', 'instance_admin')
      .where('status', 'active')
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** K183: suspend (`status='suspended'`) or restore (`status='active'`), clearing any pause. */
  async setSuspended(
    userId: string,
    suspended: boolean,
    trx?: TransactionClientContract
  ): Promise<User | null> {
    const { default: UserModel } = await import('#models/user')
    const user = await UserModel.query({ client: trx }).where('id', userId).first()
    if (!user) return null
    user.merge({ status: suspended ? 'suspended' : 'active', pausedUntil: null })
    if (trx) user.useTransaction(trx)
    await user.save()
    return user
  }

  /** Users whose timed pause has expired (`paused_until <= now`), for the resume sweep. */
  async listUsersWithExpiredPause(now: DateTime, trx?: TransactionClientContract): Promise<User[]> {
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx })
      .where('status', 'paused')
      .whereNotNull('paused_until')
      .where('paused_until', '<=', now.toJSDate())
      .exec()
  }
}
