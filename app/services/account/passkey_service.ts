import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import env from '#start/env'
import { DateTime } from 'luxon'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import PasskeyRepository from '#repositories/account/passkey_repository'
import UserRepository from '#repositories/account/user_repository'
import ReauthService from '#services/account/reauth_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import MailService from '#services/mail/mail_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import type Passkey from '#models/passkey'
import type User from '#models/user'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import InvalidPasskeyException from '#exceptions/account/invalid_passkey_exception'
import PasskeyNotFoundException from '#exceptions/account/passkey_not_found_exception'

export type PasskeyChallengePurpose = 'registration' | 'authentication' | 'reauth'

/** The rows `listForUser` returns; named so cross-module consumers that must not import the Passkey model (ARC-31) can type precomputed lists. */
export type PasskeyList = Passkey[]

const CHALLENGE_TTL_SECONDS = 300

/**
 * WebAuthn Passkeys (ACC-09, IAM-09): registration and passwordless
 * sign-in via `@simplewebauthn/server`, with single-use challenges held
 * in Redis under a per-ceremony random id stored in the session (so the
 * challenge is bound to the session that began the ceremony; 5-minute
 * TTL, IAM-09) and the RP ID/origin
 * derived strictly from `APP_URL`. Adding or deleting a Passkey requires
 * the 15-minute re-auth window (IAM-14), logs the change (P018), and
 * queues the security alert (EML-07). A Passkey sign-in is a complete
 * sign-in on its own — no TOTP step follows it (ACC-09); it does not
 * satisfy the TOTP enrolment mandate (K021-Q1, answer A).
 */
@inject()
export default class PasskeyService {
  constructor(
    private passkeys: PasskeyRepository,
    private users: UserRepository,
    private reauth: ReauthService,
    private generalSettings: GeneralSettingsService,
    private mail: MailService,
    private activity: ActivityService
  ) {}

  private rpId(): string {
    return new URL(env.get('APP_URL')).hostname
  }

  private expectedOrigin(): string {
    return new URL(env.get('APP_URL')).origin
  }

  private challengeKey(challengeScope: string, purpose: PasskeyChallengePurpose): string {
    return `webauthn:challenge:${challengeScope}:${purpose}`
  }

  private async storeChallenge(
    challengeScope: string,
    purpose: PasskeyChallengePurpose,
    challenge: string
  ): Promise<void> {
    await redis
      .connection()
      .ioConnection.set(
        this.challengeKey(challengeScope, purpose),
        challenge,
        'EX',
        CHALLENGE_TTL_SECONDS
      )
  }

  /**
   * Atomically reads and deletes a challenge: the Lua script runs inside
   * Redis, so two concurrent verifies cannot both spend the same
   * challenge (IAM-09 single-use).
   */
  private async consumeChallenge(
    challengeScope: string,
    purpose: PasskeyChallengePurpose
  ): Promise<string | null> {
    const result = await redis
      .connection()
      .ioConnection.eval(
        "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]) end; return v",
        1,
        this.challengeKey(challengeScope, purpose)
      )
    return typeof result === 'string' ? result : null
  }

  async generateRegistrationOptions(
    actor: Actor,
    challengeScope: string,
    reauthenticatedAtMs: unknown
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    const user = await this.users.findById(actor.userId)
    if (!user) {
      throw new AccountNotFoundException()
    }

    const existing = await this.passkeys.listByUserId(user.id)
    const options = await generateRegistrationOptions({
      rpName: await this.generalSettings.getProductName(),
      rpID: this.rpId(),
      userName: user.email,
      userID: Buffer.from(user.id, 'utf8'),
      userDisplayName: user.fullName ?? user.email,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      excludeCredentials: existing.map((passkey) => ({
        id: passkey.credentialId.toString('base64url'),
        transports: passkey.transports ?? undefined,
      })),
    })
    await this.storeChallenge(challengeScope, 'registration', options.challenge)
    return options
  }

  async verifyRegistration(
    actor: Actor,
    challengeScope: string,
    response: unknown,
    name: string | undefined,
    reauthenticatedAtMs: unknown
  ): Promise<Passkey> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    const expectedChallenge = await this.consumeChallenge(challengeScope, 'registration')
    if (!expectedChallenge) {
      throw new InvalidPasskeyException()
    }

    // The validator has already checked the response shape; the library
    // re-validates the ceremony cryptographically. Any library rejection
    // is one domain error to the user.
    const verified = await verifyRegistrationResponse({
      // Library boundary: shape was validated by VineJS in the controller.
      response: response as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: this.expectedOrigin(),
      expectedRPID: this.rpId(),
      requireUserVerification: true,
    }).catch(() => null)
    if (!verified?.verified) {
      throw new InvalidPasskeyException()
    }

    const credential = verified.registrationInfo.credential
    const credentialId = Buffer.from(credential.id, 'base64url')
    const label = name?.trim() ? name.trim() : undefined

    return db.transaction(async (trx) => {
      const duplicate = await this.passkeys.findByCredentialId(credentialId, trx)
      if (duplicate) {
        throw new InvalidPasskeyException()
      }

      const created = await this.passkeys.create(
        {
          userId: actor.userId,
          credentialId,
          publicKey: Buffer.from(credential.publicKey),
          signCount: credential.counter,
          transports: credential.transports ?? [],
          name: label ?? 'Passkey',
        },
        trx
      )

      await this.activity.append(
        actor,
        {
          action: 'account.passkey_added',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
      await this.mail.queue(actor.userId, 'security_notice', {}, trx)
      return created
    })
  }

  async generateAuthenticationOptions(
    challengeScope: string
  ): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const options = await generateAuthenticationOptions({
      rpID: this.rpId(),
      userVerification: 'preferred',
    })
    await this.storeChallenge(challengeScope, 'authentication', options.challenge)
    return options
  }

  /**
   * Passwordless sign-in (ACC-09): verifies the assertion, advances the
   * signature counter (rejecting a non-increasing non-zero counter as a
   * cloned authenticator; synced passkeys reporting 0 keep working),
   * logs `account.signed_in_passkey` (P018), and returns the user for the
   * controller to sign in — bypassing any TOTP pending challenge.
   */
  async verifyAuthentication(challengeScope: string, response: unknown): Promise<User> {
    const expectedChallenge = await this.consumeChallenge(challengeScope, 'authentication')
    if (!expectedChallenge) {
      throw new InvalidPasskeyException()
    }

    const { row, user, newCounter } = await this.verifyAssertion(
      response as AuthenticationResponseJSON,
      expectedChallenge
    )

    await db.transaction(async (trx) => {
      await this.advanceCounter(row, newCounter, trx)
      await this.activity.append(
        { userId: user.id, via: 'dashboard' },
        {
          action: 'account.signed_in_passkey',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    return user
  }

  async generateReauthOptions(
    actor: Actor,
    challengeScope: string
  ): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const existing = await this.passkeys.listByUserId(actor.userId)
    const options = await generateAuthenticationOptions({
      rpID: this.rpId(),
      allowCredentials: existing.map((passkey) => ({
        id: passkey.credentialId.toString('base64url'),
        transports: passkey.transports ?? undefined,
      })),
      userVerification: 'required',
    })
    await this.storeChallenge(challengeScope, 'reauth', options.challenge)
    return options
  }

  /**
   * Passkey re-authentication (IAM-14): same assertion check as sign-in,
   * plus the credential must belong to the signed-in actor — another
   * user's Passkey fails (IAM-12). Returns the timestamp the controller
   * stores as `reauthenticatedAt`, mirroring
   * `ReauthService.verifyPasswordForUser`.
   */
  async verifyReauthAssertion(
    actor: Actor,
    challengeScope: string,
    response: unknown
  ): Promise<number> {
    const expectedChallenge = await this.consumeChallenge(challengeScope, 'reauth')
    if (!expectedChallenge) {
      throw new InvalidPasskeyException()
    }

    const { row, newCounter } = await this.verifyAssertion(
      response as AuthenticationResponseJSON,
      expectedChallenge
    )
    if (row.userId !== actor.userId) {
      throw new InvalidPasskeyException()
    }

    await db.transaction(async (trx) => {
      await this.advanceCounter(row, newCounter, trx)
    })

    return Date.now()
  }

  async deletePasskey(
    actor: Actor,
    passkeyId: string,
    reauthenticatedAtMs: unknown
  ): Promise<void> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    await db.transaction(async (trx) => {
      const deleted = await this.passkeys.deleteForUser(actor.userId, passkeyId, trx)
      if (!deleted) {
        throw new PasskeyNotFoundException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.passkey_removed',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
      await this.mail.queue(actor.userId, 'security_notice', {}, trx)
    })
  }

  listForUser(userId: string): Promise<Passkey[]> {
    return this.passkeys.listByUserId(userId)
  }

  private async verifyAssertion(
    response: AuthenticationResponseJSON,
    expectedChallenge: string
  ): Promise<{ row: Passkey; user: User; newCounter: number }> {
    const row = await this.passkeys.findByCredentialId(Buffer.from(response.id, 'base64url'))
    if (!row) {
      throw new InvalidPasskeyException()
    }

    const user = await this.users.findById(row.userId)
    if (!user) {
      throw new InvalidPasskeyException()
    }

    const verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.expectedOrigin(),
      expectedRPID: this.rpId(),
      credential: {
        id: row.credentialId.toString('base64url'),
        publicKey: new Uint8Array(row.publicKey),
        counter: Number(row.signCount),
        transports: row.transports ?? undefined,
      },
      requireUserVerification: true,
    }).catch(() => null)
    if (!verified?.verified) {
      throw new InvalidPasskeyException()
    }

    // K021-R4: the account-status decision comes only after the
    // assertion is cryptographically valid (mirrors
    // AccountService.authenticate: credentials first, status second).
    if (user.status === 'suspended') {
      throw new AccountSuspendedException()
    }

    return { row, user, newCounter: verified.authenticationInfo.newCounter }
  }

  /**
   * Advances the stored counter inside the caller's transaction
   * (DAC-31): a non-zero counter must move strictly forward via one
   * conditional UPDATE, so a cloned authenticator racing the same
   * assertion loses; synced passkeys reporting 0 are exempt by design
   * and only refresh `last_used_at`.
   */
  private async advanceCounter(
    row: Passkey,
    newCounter: number,
    trx: TransactionClientContract
  ): Promise<void> {
    if (newCounter === 0) {
      // Preserve the stored counter (K021-R7): only the usage timestamp moves.
      await this.passkeys.touchLastUsed(row.id, DateTime.now(), trx)
      return
    }

    const advanced = await this.passkeys.advanceCounterIfGreater(
      row.id,
      newCounter,
      DateTime.now(),
      trx
    )
    if (!advanced) {
      throw new InvalidPasskeyException()
    }
  }
}
