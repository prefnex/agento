import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { inject } from '@adonisjs/core'
import { ApiStateStore } from '#contracts/api_state_store'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import SignInCodeExpiredException from '#exceptions/account/sign_in_code_expired_exception'
import AccountService from '#services/account/account_service'
import ApiSignInService, { type SignedIn } from '#services/account/api_sign_in_service'
import type { SignInDeviceMeta } from '#services/account/device_service'
import type { Actor } from '#services/actor'

const CODE = 'browser_sign_in'
const CODE_TTL_SECONDS = 5 * 60

interface PendingSignIn {
  userId: string
  challenge: string
  reauthenticatedAt: number | null
}

/**
 * Signs the app in through the site, where a Passkey works (ACC-09, T109
 * API-20). The site hands the app a one-time code, useless without the
 * PKCE verifier that never left the app.
 */
@inject()
export default class BrowserSignInService {
  constructor(
    private accounts: AccountService,
    private signIn: ApiSignInService,
    private state: ApiStateStore
  ) {}

  /** Returns the code for the app. `reauthenticatedAt` is the site session's (IAM-14). */
  async approve(actor: Actor, challenge: string, reauthenticatedAt: unknown): Promise<string> {
    const code = randomBytes(32).toString('base64url')
    const pending: PendingSignIn = {
      userId: actor.userId,
      challenge,
      reauthenticatedAt: typeof reauthenticatedAt === 'number' ? reauthenticatedAt : null,
    }
    await this.state.put(CODE, code, pending, CODE_TTL_SECONDS)
    return code
  }

  /** The code is spent even when the verifier is wrong. */
  async exchange(code: string, verifier: string, meta: SignInDeviceMeta): Promise<SignedIn> {
    const pending = (await this.state.take(CODE, code)) as PendingSignIn | null
    if (!pending || !this.matches(verifier, pending.challenge)) {
      throw new SignInCodeExpiredException()
    }
    const user = await this.accounts.findById(pending.userId)
    if (!user) {
      throw new SignInCodeExpiredException()
    }
    if (user.status === 'suspended') {
      throw new AccountSuspendedException()
    }
    // An old site session must not confirm the user's identity in the app.
    return this.signIn.openDevice(user, meta, pending.reauthenticatedAt)
  }

  private matches(verifier: string, challenge: string): boolean {
    const expected = Buffer.from(challenge, 'base64url')
    const actual = createHash('sha256').update(verifier).digest()
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }
}
