import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UserRepository from '#repositories/account/user_repository'
import DeviceService from '#services/account/device_service'
import type { ActorVia } from '#services/actor'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'

/** IAM-14: a fresh sign-in or re-authentication stays valid for 15 minutes. */
export const REAUTH_WINDOW_MS = 15 * 60 * 1000

/**
 * K019/K022 hook: revoke every other device session for the user after a
 * password change or reset (ACC-07). The current device
 * (`keepDeviceId`) always survives; when the caller's transaction is
 * supplied, the revocation joins it and the Redis cache is cleared
 * after commit (DAC-22).
 */
export async function revokeOtherSessionsForUser(
  userId: string,
  keepDeviceId?: string | null,
  trx?: TransactionClientContract,
  via?: ActorVia
): Promise<void> {
  const devices = await app.container.make(DeviceService)
  await devices.revokeOtherDevices({ userId, via: via ?? 'dashboard' }, keepDeviceId ?? null, trx)
}

@inject()
export default class ReauthService {
  constructor(private users: UserRepository) {}

  isFresh(reauthenticatedAtMs: unknown, nowMs = Date.now()): boolean {
    return (
      typeof reauthenticatedAtMs === 'number' && nowMs - reauthenticatedAtMs <= REAUTH_WINDOW_MS
    )
  }

  assertFresh(reauthenticatedAtMs: unknown, nowMs = Date.now()): void {
    if (!this.isFresh(reauthenticatedAtMs, nowMs)) {
      throw new ReauthRequiredException()
    }
  }

  /**
   * Verifies the password for `userId` and returns the timestamp to store in
   * the session (`session.put('reauthenticatedAt', ts)`). Throws the auth
   * package's invalid-credentials error on a wrong password.
   */
  async verifyPasswordForUser(userId: string, password: string): Promise<number> {
    const user = await this.users.findById(userId)
    if (!user) {
      throw new AccountNotFoundException()
    }

    await this.users.verifyCredentials(user.email, password)
    return Date.now()
  }
}
