import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import router from '@adonisjs/core/services/router'
import env from '#start/env'
import AuthTokenService from '#services/account/auth_token_service'
import { revokeOtherSessionsForUser } from '#services/account/reauth_service'
import UserRepository from '#repositories/account/user_repository'
import MailService from '#services/mail/mail_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import MailNotConfiguredException from '#exceptions/account/mail_not_configured_exception'

const CHANGE_EMAIL_TTL_MINUTES = 1440

@inject()
export default class CredentialChangeService {
  constructor(
    private authTokens: AuthTokenService,
    private users: UserRepository,
    private mail: MailService,
    private mailSettings: MailSettingsService,
    private activity: ActivityService
  ) {}

  private confirmUrl(rawToken: string): string {
    const prefixUrl = env.get('APP_URL').replace(/\/$/, '')
    try {
      // WEB-21: prefer the named route once routes are committed (HTTP process).
      return router.urlBuilder.signedUrlFor(
        'email_change.confirm',
        { token: rawToken },
        {
          prefixUrl,
          expiresIn: '24 hours',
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
        '/confirm-email-change/:token',
        { token: rawToken },
        {
          prefixUrl,
          expiresIn: '24 hours',
          disableRouteLookup: true,
        }
      )
    }
  }

  /**
   * Verifies the current password, updates it in a transaction, revokes
   * other sessions, logs the change (P018), and queues the changed-notice
   * email (EML-07).
   */
  async changePassword(
    actor: Actor,
    currentPassword: string,
    newPassword: string,
    keepDeviceId?: string | null
  ): Promise<void> {
    const user = await this.users.findById(actor.userId)
    if (!user) {
      throw new AccountNotFoundException()
    }

    await this.users.verifyCredentials(user.email, currentPassword)

    await db.transaction(async (trx) => {
      await this.users.updatePassword(actor.userId, newPassword, trx)
      await revokeOtherSessionsForUser(actor.userId, keepDeviceId ?? null, trx, actor.via)

      await this.activity.append(
        actor,
        {
          action: 'account.password_changed',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(actor.userId, 'password_changed_notice', {}, trx)
    })
  }

  /**
   * Queues the two dual-alert emails inside a transaction (EML-08): the
   * confirmation link for the NEW address and a warning notice for the OLD
   * (current) address. Only the message keys and the pending `newEmail`
   * address enter the outbox payload (SCR-05, T401, K018-Q1): the fresh
   * token and signed URL are issued at send time by the `mail.send` job
   * (see `issueFreshEmailChangeLink`).
   */
  async requestEmailChange(actor: Actor, newEmail: string): Promise<void> {
    // EML-09: without configured mail there is no email-change flow at all.
    // Guard before the transaction so nothing is logged or queued and no
    // caller can mistake this for a sent confirmation.
    const settings = await this.mailSettings.readPublic()
    if (!settings.configured) {
      throw new MailNotConfiguredException()
    }

    await db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      if (user.email.toLowerCase() === newEmail.toLowerCase()) {
        throw new EmailAlreadyRegisteredException()
      }

      const existing = await this.users.findByEmail(newEmail, trx)
      if (existing && existing.id !== actor.userId) {
        throw new EmailAlreadyRegisteredException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.email_change_requested',
          params: { newEmail },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(actor.userId, 'email_change_confirm', { newEmail }, trx)
      await this.mail.queue(actor.userId, 'email_change_requested_notice', { newEmail }, trx)
    })
  }

  /**
   * Issues a fresh 24-hour email-change link at send time: invalidates any
   * previous active `change_email` tokens, stores only the new token's hash
   * (with the pending address) and builds the signed URL. The returned URL
   * (and the raw token inside it) exists in memory only — callers must
   * never log or persist it.
   */
  async issueFreshEmailChangeLink(
    userId: string,
    newEmail: string,
    trx?: TransactionClientContract
  ): Promise<string> {
    const issue = async (client?: TransactionClientContract): Promise<string> => {
      const { rawToken } = await this.authTokens.issue(
        {
          userId,
          purpose: 'change_email',
          ttlMinutes: CHANGE_EMAIL_TTL_MINUTES,
          newEmail,
          invalidatePrevious: true,
        },
        client
      )
      return this.confirmUrl(rawToken)
    }

    if (trx) {
      return issue(trx)
    }
    return db.transaction(async (innerTrx) => issue(innerTrx))
  }

  /**
   * Consumes the single-use change token atomically (DAC-33), swaps the
   * user's email, logs the change (P018), and queues the completion notice
   * to the OLD address (EML-08). Returns the user id.
   */
  async confirmEmailChange(rawToken: string): Promise<string> {
    return db.transaction(async (trx) => {
      const token = await this.authTokens.consume(rawToken, 'change_email', trx)

      if (!token.newEmail) {
        throw new InvalidAuthTokenException()
      }

      const existing = await this.users.findByEmail(token.newEmail, trx)
      if (existing && existing.id !== token.userId) {
        throw new EmailAlreadyRegisteredException()
      }

      const user = await this.users.findById(token.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      const oldEmail = user.email
      const newEmail = token.newEmail

      await this.users.updateEmail(token.userId, newEmail, DateTime.now(), trx)

      await this.activity.append(
        { userId: token.userId, via: 'dashboard' },
        {
          action: 'account.email_changed',
          params: { oldEmail, newEmail },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(
        token.userId,
        'email_change_completed_notice',
        { oldEmail, newEmail },
        trx
      )

      return token.userId
    })
  }
}
