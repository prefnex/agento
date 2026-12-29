import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import router from '@adonisjs/core/services/router'
import env from '#start/env'
import AuthTokenService from '#services/account/auth_token_service'
import UserRepository from '#repositories/account/user_repository'
import MailSettingsService from '#services/settings/mail_settings_service'
import MailService from '#services/mail/mail_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import EmailNotVerifiedException from '#exceptions/account/email_not_verified_exception'

const VERIFY_EMAIL_TTL_MINUTES = 1440

@inject()
export default class EmailVerificationService {
  constructor(
    private authTokens: AuthTokenService,
    private users: UserRepository,
    private mailSettings: MailSettingsService,
    private mail: MailService,
    private activity: ActivityService
  ) {}

  private verificationUrl(rawToken: string): string {
    const prefixUrl = env.get('APP_URL').replace(/\/$/, '')
    try {
      // WEB-21: prefer the named route once routes are committed (HTTP process).
      return router.urlBuilder.signedUrlFor(
        'email_verification.confirm',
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
        '/verify-email/confirm/:token',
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
   * Queues the verification email inside the caller's transaction. Only the
   * `verify_email` message key is queued: no raw token and no signed URL ever
   * enter the outbox payload or Redis (SCR-05, T401). A fresh token is issued
   * at send time by the `mail.send` job (see `issueFreshVerificationLink`).
   */
  async queueVerificationEmail(
    userId: string,
    trx: TransactionClientContract
  ): Promise<string | null> {
    return this.mail.queue(userId, 'verify_email', {}, trx)
  }

  /**
   * Issues a fresh 24h verification link at send time: invalidates any
   * previous active `verify_email` tokens, stores only the new token's hash,
   * and builds the signed URL. The returned URL (and the raw token inside it)
   * exists in memory only — callers must never log or persist it.
   */
  async issueFreshVerificationLink(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<string> {
    const issue = async (client?: TransactionClientContract): Promise<string> => {
      const { rawToken } = await this.authTokens.issue(
        {
          userId,
          purpose: 'verify_email',
          ttlMinutes: VERIFY_EMAIL_TTL_MINUTES,
          invalidatePrevious: true,
        },
        client
      )
      return this.verificationUrl(rawToken)
    }

    if (trx) {
      return issue(trx)
    }
    return db.transaction(async (innerTrx) => issue(innerTrx))
  }

  async verify(rawToken: string): Promise<string> {
    return db.transaction(async (trx) => {
      const token = await this.authTokens.consume(rawToken, 'verify_email', trx)

      await this.users.markEmailVerified(token.userId, DateTime.now(), trx)

      await this.activity.append(
        { userId: token.userId, via: 'dashboard' },
        {
          action: 'account.email_verified',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return token.userId
    })
  }

  async resend(actor: Actor): Promise<void> {
    if (!(await this.isVerificationRequired())) {
      return
    }

    await db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user || user.emailVerifiedAt) {
        return
      }

      await this.queueVerificationEmail(actor.userId, trx)
    })
  }

  async isVerificationRequired(): Promise<boolean> {
    const publicSettings = await this.mailSettings.readPublic()
    return publicSettings.configured === true
  }

  async assertEmailVerified(user: { emailVerifiedAt?: unknown }): Promise<void> {
    if ((await this.isVerificationRequired()) && !user.emailVerifiedAt) {
      throw new EmailNotVerifiedException()
    }
  }

  /**
   * The ACC-14 gate for services that open the assistant or a channel
   * (IAM-15): they hold only the actor's id, so the user is read here.
   */
  async assertVerifiedForUser(userId: string): Promise<void> {
    const user = await this.users.findById(userId)
    await this.assertEmailVerified({ emailVerifiedAt: user?.emailVerifiedAt })
  }
}
