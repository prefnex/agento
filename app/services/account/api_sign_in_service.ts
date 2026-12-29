import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import type User from '#models/user'
import { ApiStateStore } from '#contracts/api_state_store'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import TwoFactorChallengeExpiredException from '#exceptions/account/two_factor_challenge_expired_exception'
import AccountService, { type RegisterAccountInput } from '#services/account/account_service'
import ApiTokenService, { currentDeviceId } from '#services/account/api_token_service'
import type { SignInDeviceMeta } from '#services/account/device_service'
import ReauthService, { REAUTH_WINDOW_MS } from '#services/account/reauth_service'
import TwoFactorService from '#services/account/two_factor_service'

/** IAM-08: the second step must follow the password within 5 minutes. */
const CHALLENGE_TTL_SECONDS = 5 * 60

const CHALLENGE = 'two_factor_challenge'
const REAUTH = 'reauthenticated_at'
const TWO_FACTOR_SETUP = 'two_factor_setup'

export interface SignedIn {
  status: 'signed_in'
  token: string
}

export type SignInResult = SignedIn | { status: 'two_factor_required'; challenge: string }
export type SignUpResult = SignedIn | { status: 'verification_required' }

/**
 * Sign-up and sign-in for the app (T109). The rules are the site's: this
 * service only keeps in `ApiStateStore` what the site keeps in the
 * session (API-14), and ends in a token instead of a cookie.
 */
@inject()
export default class ApiSignInService {
  constructor(
    private accounts: AccountService,
    private twoFactor: TwoFactorService,
    private tokens: ApiTokenService,
    private reauth: ReauthService,
    private state: ApiStateStore
  ) {}

  /**
   * A new account that must verify its email gets the same answer as an
   * email that is already registered (ACC-14), so no token here.
   */
  async signUp(input: RegisterAccountInput, meta: SignInDeviceMeta): Promise<SignUpResult> {
    const result = await this.accounts.register(input)
    if (result.status === 'pending_verification' || result.requiresEmailVerification) {
      return { status: 'verification_required' }
    }
    return this.openDevice(result.user, meta)
  }

  async signIn(email: string, password: string, meta: SignInDeviceMeta): Promise<SignInResult> {
    const user = await this.accounts.authenticate(email, password)
    if (!(await this.twoFactor.isEnabled(user.id))) {
      return this.openDevice(user, meta)
    }

    const challenge = randomBytes(32).toString('base64url')
    await this.state.put(CHALLENGE, challenge, user.id, CHALLENGE_TTL_SECONDS)
    return { status: 'two_factor_required', challenge }
  }

  /** A wrong code keeps the challenge, so the user can type it again. */
  async completeTwoFactor(
    challenge: string,
    code: string,
    meta: SignInDeviceMeta
  ): Promise<SignedIn> {
    const userId = await this.pendingUserId(challenge)
    const user = userId ? await this.accounts.findById(userId) : null
    if (!user) {
      throw new TwoFactorChallengeExpiredException()
    }
    if (user.status === 'suspended') {
      throw new AccountSuspendedException()
    }

    await this.twoFactor.verifyChallenge(user.id, code)
    // One challenge opens one device, even for two valid codes at once.
    if ((await this.state.take(CHALLENGE, challenge)) === null) {
      throw new TwoFactorChallengeExpiredException()
    }
    return this.openDevice(user, meta)
  }

  /** Who is behind a challenge: the 2FA rate limit counts by user (IAM-21). */
  async pendingUserId(challenge: string): Promise<string | null> {
    const userId = await this.state.get(CHALLENGE, challenge)
    return typeof userId === 'string' ? userId : null
  }

  /** IAM-14: a right password opens this device's 15-minute window. */
  async reauthenticate(userId: string, deviceId: string, password: string): Promise<void> {
    await this.reauth.verifyPasswordForUser(userId, password)
    await this.openReauthWindow(deviceId)
  }

  /** For `ReauthService.assertFresh`; `null` when the window is closed. */
  reauthenticatedAt(deviceId: string): Promise<unknown> {
    return this.state.get(REAUTH, deviceId)
  }

  /** IAM-14: a fresh sign-in counts as a confirmed identity, from `confirmedAt` on. */
  async openDevice(
    user: User,
    meta: SignInDeviceMeta,
    confirmedAt: number | null = Date.now()
  ): Promise<SignedIn> {
    const { token, deviceId } = await this.tokens.issue(user, meta)
    if (confirmedAt !== null) {
      await this.openReauthWindow(deviceId, confirmedAt)
    }
    return { status: 'signed_in', token }
  }

  private openReauthWindow(deviceId: string, confirmedAt = Date.now()): Promise<void> {
    return this.state.put(REAUTH, deviceId, confirmedAt, REAUTH_WINDOW_MS / 1000)
  }

  /** What the site reads from the session about the device in use (API-14). */
  async deviceState(user: User) {
    const deviceId = currentDeviceId(user)
    const values: Record<string, unknown> = {
      deviceId,
      reauthenticatedAt: await this.reauthenticatedAt(deviceId),
    }
    return {
      deviceId,
      reauthenticatedAt: values.reauthenticatedAt,
      get: (key: string): unknown => values[key],
    }
  }

  /** The new secret works only from the device that asked for it, for 15 minutes. */
  async beginTwoFactorSetup(user: User) {
    const { deviceId, reauthenticatedAt } = await this.deviceState(user)
    const { encryptedPendingSecret, qrSvg, manualSecret, otpauthUri } =
      await this.twoFactor.beginSetup({ userId: user.id, via: 'app' }, reauthenticatedAt)
    const pending = { secret: encryptedPendingSecret, expiresAt: Date.now() + REAUTH_WINDOW_MS }
    await this.state.put(TWO_FACTOR_SETUP, deviceId, pending, REAUTH_WINDOW_MS / 1000)
    return { qrSvg, manualSecret, otpauthUri }
  }

  /** A wrong code keeps the secret, so the user can type it again. */
  async confirmTwoFactorSetup(user: User, code: string): Promise<{ recoveryCodes: string[] }> {
    const { deviceId, reauthenticatedAt } = await this.deviceState(user)
    const pending = (await this.state.get(TWO_FACTOR_SETUP, deviceId)) as {
      secret: string
      expiresAt: number
    } | null
    const confirmed = await this.twoFactor.confirmSetup(
      { userId: user.id, via: 'app' },
      code,
      pending?.secret,
      reauthenticatedAt,
      pending?.expiresAt
    )
    await this.state.take(TWO_FACTOR_SETUP, deviceId)
    return confirmed
  }
}
