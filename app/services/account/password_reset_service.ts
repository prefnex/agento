import { inject } from '@adonisjs/core'
import MailNotConfiguredException from '#exceptions/account/mail_not_configured_exception'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import router from '@adonisjs/core/services/router'
import env from '#start/env'
import AuthTokenService from '#services/account/auth_token_service'
import { revokeOtherSessionsForUser } from '#services/account/reauth_service'
import UserRepository from '#repositories/account/user_repository'
import MailSettingsService from '#services/settings/mail_settings_service'
import MailService from '#services/mail/mail_service'
import ActivityService from '#services/activity/activity_service'

const RESET_PASSWORD_TTL_MINUTES = 60

@inject()
export default class PasswordResetService {
  constructor(
    private authTokens: AuthTokenService,
    private users: UserRepository,
    private mailSettings: MailSettingsService,
    private mail: MailService,
    private activity: ActivityService
  ) {}

  private resetUrl(rawToken: string): string {
    const prefixUrl = env.get('APP_URL').replace(/\/$/, '')
    try {
      // WEB-21: prefer the named route once routes are committed (HTTP process).
      return router.urlBuilder.signedUrlFor(
        'password_reset.edit',
        { token: rawToken },
        {
          prefixUrl,
          expiresIn: '1 hour',
        }
      )
    } catch {
      // The mail job runs in the worker/console process, where routes are
      // never committed and the named-route lookup fails. Fall back to the
      // route pattern; the signature is computed over the same expanded
      // URL, so it still validates against the named route over HTTP.
      // (`makeSignedUrl` is used here because the typed URL builder only
      // accepts registered route identifiers, not patterns.)
      return router.makeSignedUrl(
        '/reset-password/:token',
        { token: rawToken },
        {
          prefixUrl,
          expiresIn: '1 hour',
          disableRouteLookup: true,
        }
      )
    }
  }

  /** IAM-06/EML-09: password reset exists only when mail is configured. */
  async isAvailable(): Promise<boolean> {
    const settings = await this.mailSettings.readPublic()
    return settings.configured === true
  }

  async assertAvailable(): Promise<void> {
    if (!(await this.isAvailable())) {
      throw new MailNotConfiguredException()
    }
  }

  /**
   * Queues the reset email inside a transaction. Only the `password_reset`
   * message key is queued: no raw token and no signed URL ever enter the
   * outbox payload or Redis (SCR-05, T401, K018-Q1). A fresh token is issued
   * at send time by the `mail.send` job (see `issueFreshResetLink`).
   *
   * Uniform no-op (ACC-07, IAM-06): when mail is unconfigured, the email is
   * unknown, or the account is suspended, nothing is queued and nothing is
   * revealed to the caller.
   */
  async requestReset(email: string): Promise<void> {
    if (!(await this.isAvailable())) {
      return
    }

    const user = await this.users.findByEmail(email)
    if (!user || user.status === 'suspended') {
      return
    }

    await db.transaction(async (trx) => {
      await this.mail.queue(user.id, 'password_reset', {}, trx)
    })
  }

  /**
   * Issues a fresh 1-hour reset link at send time: invalidates any previous
   * active `reset_password` tokens, stores only the new token's hash, and
   * builds the signed URL. The returned URL (and the raw token inside it)
   * exists in memory only — callers must never log or persist it.
   */
  async issueFreshResetLink(userId: string, trx?: TransactionClientContract): Promise<string> {
    const issue = async (client?: TransactionClientContract): Promise<string> => {
      const { rawToken } = await this.authTokens.issue(
        {
          userId,
          purpose: 'reset_password',
          ttlMinutes: RESET_PASSWORD_TTL_MINUTES,
          invalidatePrevious: true,
        },
        client
      )
      return this.resetUrl(rawToken)
    }

    if (trx) {
      return issue(trx)
    }
    return db.transaction(async (innerTrx) => issue(innerTrx))
  }

  /**
   * Consumes the single-use reset token atomically (DAC-33), updates the
   * password, revokes other sessions, logs the reset (P018), and queues the
   * changed-notice email (EML-07). Returns the user id.
   */
  async resetPassword(rawToken: string, newPassword: string): Promise<string> {
    return db.transaction(async (trx) => {
      const token = await this.authTokens.consume(rawToken, 'reset_password', trx)

      await this.users.updatePassword(token.userId, newPassword, trx)
      await revokeOtherSessionsForUser(token.userId, null, trx, 'dashboard')

      await this.activity.append(
        { userId: token.userId, via: 'dashboard' },
        {
          action: 'account.password_reset',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(token.userId, 'password_changed_notice', {}, trx)

      return token.userId
    })
  }

  /**
   * CLI entry point (`node ace user:reset-password`, IAM-06): updates the
   * password directly (no token, no email) and logs it as an admin action.
   * Returns `false` when no user owns the email.
   */
  async resetPasswordFromCli(email: string, newPassword: string): Promise<boolean> {
    const user = await this.users.findByEmail(email)
    if (!user) {
      return false
    }

    await db.transaction(async (trx) => {
      await this.users.updatePassword(user.id, newPassword, trx)
      await revokeOtherSessionsForUser(user.id, null, trx, 'admin')

      await this.activity.append(
        { userId: user.id, via: 'admin' },
        {
          action: 'account.password_reset',
          params: { via: 'admin' },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    return true
  }
}
