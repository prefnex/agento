import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import db from '@adonisjs/lucid/services/db'
import { createHash, randomBytes } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import QRCode from 'qrcode'
import TotpRepository from '#repositories/account/totp_repository'
import RecoveryCodeRepository from '#repositories/account/recovery_code_repository'
import UserRepository from '#repositories/account/user_repository'
import ReauthService from '#services/account/reauth_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import MailService from '#services/mail/mail_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import InvalidTwoFactorCodeException from '#exceptions/account/invalid_two_factor_code_exception'
import TwoFactorMandatoryException from '#exceptions/account/two_factor_mandatory_exception'
import TwoFactorNotEnabledException from '#exceptions/account/two_factor_not_enabled_exception'

const SECRET_PURPOSE = 'user_totp.secret'
const RECOVERY_CODE_COUNT = 10
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export interface TwoFactorSetupStart {
  otpauthUri: string
  manualSecret: string
  qrSvg: string
  encryptedPendingSecret: string
}

export interface TwoFactorStatus {
  enabled: boolean
  remainingRecoveryCodes: number
}

function hashRecoveryCode(normalizedCode: string): Buffer {
  return createHash('sha256').update(normalizedCode).digest()
}

function normalizeRecoveryCode(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]/g, '')
}

function generateRecoveryCode(): string {
  // K020-Q2 (answer B): 16 chars grouped 4×4 (~80 bits) instead of 8.
  const chars: string[] = []
  for (const byte of randomBytes(16)) {
    chars.push(RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length])
  }
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4).join('')).join('-')
}

function generateRecoveryCodes(count: number): string[] {
  return Array.from({ length: count }, () => generateRecoveryCode())
}

/**
 * TOTP two-factor authentication (ACC-08, IAM-07, IAM-08): setup with an
 * `APP_KEY`-encrypted secret and 10 single-use hashed recovery codes,
 * anti-replay via `last_used_step`, and the sign-in challenge. Disabling
 * or regenerating codes requires a fresh re-auth window (IAM-14) and is
 * forbidden while 2FA is mandatory for the account (ACC-08).
 */
@inject()
export default class TwoFactorService {
  constructor(
    private totps: TotpRepository,
    private recoveryCodes: RecoveryCodeRepository,
    private users: UserRepository,
    private reauth: ReauthService,
    private securitySettings: SecuritySettingsService,
    private generalSettings: GeneralSettingsService,
    private mail: MailService,
    private activity: ActivityService
  ) {}

  private encryptSecret(base32: string): Buffer {
    return Buffer.from(encryption.encrypt(base32, undefined, SECRET_PURPOSE), 'utf8')
  }

  private decryptSecret(encrypted: Buffer | string): string {
    const value = typeof encrypted === 'string' ? encrypted : encrypted.toString('utf8')
    const decrypted = encryption.decrypt<string>(value, SECRET_PURPOSE)
    if (!decrypted) {
      throw new InvalidTwoFactorCodeException()
    }
    return decrypted
  }

  /**
   * Validates a 6-digit code against a base32 secret. Returns the matched
   * TOTP step (counter), or null when the code is not valid inside the
   * search window or not after `afterCounter` (IAM-07).
   */
  private matchedStep(base32: string, code: string, afterCounter: number | null): number | null {
    const totp = new TOTP({ secret: Secret.fromBase32(base32) })
    const timestamp = Date.now()
    const delta = totp.validate({ token: code, timestamp, afterCounter })
    if (delta === null) {
      return null
    }
    return TOTP.counter({ timestamp }) + delta
  }

  /**
   * Starts setup: generates a fresh secret, keeps it only as an encrypted
   * pending value for the caller to hold in the session (never active
   * until verified), and returns everything the setup screen renders —
   * the otpauth URI (issuer = configured product name, OVR-04), the
   * manual base32 key, and a locally rendered SVG QR code (UI-04).
   */
  async beginSetup(actor: Actor, reauthenticatedAtMs: unknown): Promise<TwoFactorSetupStart> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    const user = await this.users.findById(actor.userId)
    if (!user) {
      throw new AccountNotFoundException()
    }

    const secret = new Secret()
    const productName = await this.generalSettings.getProductName()
    const totp = new TOTP({ issuer: productName, label: user.email, secret })
    const otpauthUri = totp.toString()

    return {
      otpauthUri,
      manualSecret: secret.base32,
      qrSvg: await QRCode.toString(otpauthUri, { type: 'svg', margin: 1, width: 220 }),
      encryptedPendingSecret: encryption.encrypt(secret.base32, undefined, SECRET_PURPOSE),
    }
  }

  /**
   * Completes setup: requires the same fresh re-auth window as every
   * other 2FA mutation (IAM-14) and an unexpired pending secret; verifies
   * the first code against the pending secret and records its step as
   * already used (K020-Q1, IAM-07 single acceptance), then in one
   * transaction (DAC-20) stores the encrypted secret, replaces the
   * recovery codes (hashes only, plains returned once), logs
   * `account.totp_enabled` (P018), and queues the security alert
   * (EML-07).
   */
  async confirmSetup(
    actor: Actor,
    code: string,
    encryptedPendingSecret: string | null | undefined,
    reauthenticatedAtMs: unknown,
    pendingExpiresAtMs: unknown
  ): Promise<{ recoveryCodes: string[] }> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    if (
      !encryptedPendingSecret ||
      typeof pendingExpiresAtMs !== 'number' ||
      pendingExpiresAtMs <= Date.now()
    ) {
      throw new InvalidTwoFactorCodeException()
    }

    const base32 = this.decryptSecret(encryptedPendingSecret)
    const step = this.matchedStep(base32, code.trim(), null)
    if (step === null) {
      throw new InvalidTwoFactorCodeException()
    }

    const plainCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT)
    const hashes = plainCodes.map((plain) => hashRecoveryCode(normalizeRecoveryCode(plain)))

    await db.transaction(async (trx) => {
      await this.totps.upsert(actor.userId, this.encryptSecret(base32), trx, step)
      await this.recoveryCodes.replaceAllForUser(actor.userId, hashes, trx)
      await this.activity.append(
        actor,
        {
          action: 'account.totp_enabled',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
      await this.mail.queue(actor.userId, 'security_notice', {}, trx)
    })

    return { recoveryCodes: plainCodes }
  }

  /**
   * Verifies a sign-in challenge (IAM-08): either a 6-digit TOTP code —
   * accepted only when its step is newer than every previously used step,
   * recorded atomically so a replayed code never passes twice (IAM-07) —
   * or one unused recovery code, consumed atomically and logged
   * (`account.recovery_code_used`, P018). Throws
   * `InvalidTwoFactorCodeException` on any mismatch.
   */
  async verifyChallenge(userId: string, codeOrRecovery: string): Promise<void> {
    const row = await this.totps.findByUserId(userId)
    if (!row) {
      throw new InvalidTwoFactorCodeException()
    }

    const input = codeOrRecovery.trim()
    if (/^\d{6}$/.test(input)) {
      const lastUsed = row.lastUsedStep === null ? null : Number(row.lastUsedStep)
      const step = this.matchedStep(this.decryptSecret(row.secretEncrypted), input, lastUsed)
      if (step === null) {
        throw new InvalidTwoFactorCodeException()
      }

      const advanced = await db.transaction(async (trx) =>
        this.totps.updateLastUsedStepAtomic(userId, step, trx)
      )
      if (!advanced) {
        throw new InvalidTwoFactorCodeException()
      }
      return
    }

    const hash = hashRecoveryCode(normalizeRecoveryCode(input))
    await db.transaction(async (trx) => {
      const consumed = await this.recoveryCodes.consumeMatchingHashAtomic(userId, hash, trx)
      if (!consumed) {
        throw new InvalidTwoFactorCodeException()
      }

      await this.activity.append(
        { userId, via: 'dashboard' },
        {
          action: 'account.recovery_code_used',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })
  }

  /**
   * Replaces all recovery codes with a fresh set of 10 (plains returned
   * once), logs `account.recovery_codes_regenerated` (P018), and queues
   * the security alert (EML-07). Requires fresh re-auth (IAM-14).
   */
  async regenerateRecoveryCodes(
    actor: Actor,
    reauthenticatedAtMs: unknown
  ): Promise<{ recoveryCodes: string[] }> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    const existing = await this.totps.findByUserId(actor.userId)
    if (!existing) {
      throw new TwoFactorNotEnabledException()
    }

    const plainCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT)
    const hashes = plainCodes.map((plain) => hashRecoveryCode(normalizeRecoveryCode(plain)))

    await db.transaction(async (trx) => {
      await this.recoveryCodes.replaceAllForUser(actor.userId, hashes, trx)
      await this.activity.append(
        actor,
        {
          action: 'account.recovery_codes_regenerated',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
      await this.mail.queue(actor.userId, 'security_notice', {}, trx)
    })

    return { recoveryCodes: plainCodes }
  }

  /**
   * Turns 2FA off: removes the TOTP row and every recovery code, logs
   * `account.totp_disabled` (P018), and queues the security alert
   * (EML-07). Requires fresh re-auth (IAM-14) and is forbidden while 2FA
   * is mandatory for the actor under `SecuritySettingsService`'s
   * centralized decision (ACC-08 as amended: instance-wide mandate, or
   * the admins mandate while it is on).
   */
  async disable(actor: Actor, reauthenticatedAtMs: unknown): Promise<void> {
    this.reauth.assertFresh(reauthenticatedAtMs)

    const user = await this.users.findById(actor.userId)
    if (!user) {
      throw new AccountNotFoundException()
    }

    const existing = await this.totps.findByUserId(actor.userId)
    if (!existing) {
      throw new TwoFactorNotEnabledException()
    }

    const mandatory = await this.securitySettings.isMandatoryForRole(user.role)
    if (mandatory) {
      throw new TwoFactorMandatoryException()
    }

    await db.transaction(async (trx) => {
      await this.totps.deleteByUserId(actor.userId, trx)
      await this.recoveryCodes.replaceAllForUser(actor.userId, [], trx)
      await this.activity.append(
        actor,
        {
          action: 'account.totp_disabled',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
      await this.mail.queue(actor.userId, 'security_notice', {}, trx)
    })
  }

  async isEnabled(userId: string): Promise<boolean> {
    const row = await this.totps.findByUserId(userId)
    return row !== null
  }

  async getStatus(userId: string): Promise<TwoFactorStatus> {
    const row = await this.totps.findByUserId(userId)
    if (!row) {
      return { enabled: false, remainingRecoveryCodes: 0 }
    }

    return {
      enabled: true,
      remainingRecoveryCodes: await this.recoveryCodes.countRemaining(userId),
    }
  }
}
