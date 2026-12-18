import { inject } from '@adonisjs/core'
import UserRepository from '#repositories/account/user_repository'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'

/** IAM-14: a fresh sign-in or re-authentication stays valid for 15 minutes. */
export const REAUTH_WINDOW_MS = 15 * 60 * 1000

/**
 * K022 hook: revoke every other device session for the user after a password
 * change or reset. No-op until the `user_devices` table lands; the current
 * session is always kept.
 */
export async function revokeOtherSessionsForUser(userId: string): Promise<void> {
  void userId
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
