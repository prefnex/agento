import { inject } from '@adonisjs/core'
import emitter from '@adonisjs/core/services/emitter'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import { FakeMailer, Mailer } from '@adonisjs/mail'
import mail from '@adonisjs/mail/services/main'
import { BrevoTransport } from '@adonisjs/mail/transports/brevo'
import { ResendTransport } from '@adonisjs/mail/transports/resend'
import { SMTPTransport } from '@adonisjs/mail/transports/smtp'
import type { MailTransportContract, MessageComposeCallback } from '@adonisjs/mail/types'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import env from '#start/env'
import UserRecipientService from '#services/account/user_recipient_service'
import OutboxService from '#services/queue/outbox_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import MailSettingsService, {
  type ResolvedMailSettings,
} from '#services/settings/mail_settings_service'

export type EmailParams = Record<string, string | number>

export interface SendSystemEmailInput {
  to: string
  locale?: string
  timezone?: string
  messageKey: string
  params?: EmailParams
  actionPath?: string
}

export type SendTestResult = { ok: true } | { ok: false; error: string }

function sanitizeErrorMessage(rawMessage: string, secret: string | null): string {
  if (!secret) return rawMessage

  let cleaned = rawMessage
  const variants = new Set<string>([
    secret,
    encodeURIComponent(secret),
    Buffer.from(secret, 'utf8').toString('base64'),
  ])

  for (const token of variants) {
    if (token.length > 0 && cleaned.includes(token)) {
      cleaned = cleaned.replaceAll(token, '[REDACTED]')
    }
  }

  return cleaned
}

function formatLocalizedParams(
  params: EmailParams | undefined,
  locale: string,
  timezone: string
): Record<string, string | number> {
  if (!params) return {}

  const formatted: Record<string, string | number> = { ...params }
  if (typeof params.occurredAtIso === 'string') {
    const date = new Date(params.occurredAtIso)
    if (!Number.isNaN(date.getTime())) {
      formatted.occurredAt = new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: timezone,
        numberingSystem: 'latn',
      }).format(date)
    }
  }
  return formatted
}

@inject()
export default class MailService {
  private transportFactory: (settings: ResolvedMailSettings) => MailTransportContract = (
    settings
  ) => this.buildDefaultTransport(settings)

  constructor(
    private mailSettingsService: MailSettingsService,
    private outboxService: OutboxService,
    private userRecipientService: UserRecipientService,
    private generalSettingsService: GeneralSettingsService
  ) {}

  setTransportFactoryForTesting(
    factory: (settings: ResolvedMailSettings) => MailTransportContract
  ): () => void {
    const previous = this.transportFactory
    this.transportFactory = factory
    return () => {
      this.transportFactory = previous
    }
  }

  /**
   * Queues a system email inside the caller's transaction via `OutboxService`
   * on the `outbound` queue (EML-03, DAC-22). If the transaction rolls back,
   * nothing is sent. If mail is not configured anywhere, logs a warning and
   * does not fail the caller (EML-09).
   */
  async queue(
    userId: string,
    messageKey: string,
    params: EmailParams,
    trx: TransactionClientContract
  ): Promise<string | null> {
    const settings = await this.mailSettingsService.resolveForSend()
    if (!settings) {
      logger
        .use('app')
        .warn(
          { userId, messageKey },
          'System email skipped because mail settings are not configured'
        )
      return null
    }

    return this.outboxService.add(
      userId,
      'mail.send',
      {
        userId,
        messageKey,
        params,
      },
      trx
    )
  }

  /**
   * Entry called by the `mail.send` background job: resolves the user's
   * current email, language, and time zone at execution time (LNG-11, EML-04).
   */
  async deliverForUser(
    userId: string,
    messageKey: string,
    params: EmailParams = {}
  ): Promise<boolean> {
    const recipient = await this.userRecipientService.findRecipientById(userId)
    if (!recipient) {
      logger.use('app').warn({ userId, messageKey }, 'System email skipped: recipient user missing')
      return false
    }

    return this.send({
      to: recipient.email,
      locale: recipient.locale,
      timezone: recipient.timezone,
      messageKey,
      params,
    })
  }

  /**
   * Sends one system email using live settings resolved for this send (EML-01,
   * EML-09, EML-11). Logs a warning and returns `false` when unconfigured.
   */
  async send(input: SendSystemEmailInput): Promise<boolean> {
    const settings = await this.mailSettingsService.resolveForSend()
    if (!settings) {
      logger
        .use('app')
        .warn(
          { messageKey: input.messageKey },
          'System email skipped because mail settings are not configured'
        )
      return false
    }

    await this.dispatchWithSettings(settings, input)
    return true
  }

  /**
   * Sends a test email using the currently configured settings and reports
   * either `{ ok: true }` or `{ ok: false, error }` with any secret stripped
   * from the transport error (EML-02, EML-10).
   */
  async sendTest(toAddress: string, locale?: string): Promise<SendTestResult> {
    const settings = await this.mailSettingsService.resolveForSend()
    if (!settings) {
      return { ok: false, error: 'Mail settings are not configured' }
    }

    try {
      await this.dispatchWithSettings(settings, {
        to: toAddress,
        locale,
        messageKey: 'test',
      })
      return { ok: true }
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        error: sanitizeErrorMessage(raw, settings.secret),
      }
    }
  }

  private async dispatchWithSettings(
    settings: ResolvedMailSettings,
    input: SendSystemEmailInput
  ): Promise<void> {
    const supported = i18nManager.supportedLocales()
    const resolvedLocale =
      input.locale && supported.includes(input.locale) ? input.locale : i18nManager.defaultLocale
    const resolvedTimezone = input.timezone || 'UTC'
    const dir: 'rtl' | 'ltr' = resolvedLocale === 'ar' ? 'rtl' : 'ltr'
    const i18n = i18nManager.locale(resolvedLocale)

    let productName = i18n.t('common.product.name')
    try {
      productName = await this.generalSettingsService.getProductName()
    } catch {
      productName = i18n.t('common.product.name')
    }
    const templateParams = {
      productName,
      ...formatLocalizedParams(input.params, resolvedLocale, resolvedTimezone),
    }

    const subject = i18n.t(`emails.${input.messageKey}.subject`, templateParams)
    const heading = i18n.t(`emails.${input.messageKey}.heading`, templateParams)
    const body = i18n.t(`emails.${input.messageKey}.body`, templateParams)
    const messageActionKey = `emails.${input.messageKey}.action`
    const actionLabel =
      i18n.hasMessage(messageActionKey) || i18n.hasFallbackMessage(messageActionKey)
        ? i18n.t(messageActionKey, templateParams)
        : i18n.t('emails.layout.dashboardAction', templateParams)
    const footerNotice = i18n.t('emails.layout.securityNotice', templateParams)
    const baseUrl = env.get('APP_URL').replace(/\/$/, '')
    const actionPath = input.actionPath ?? '/dashboard'
    const providedActionUrl =
      typeof input.params?.actionUrl === 'string' && input.params.actionUrl.length > 0
        ? input.params.actionUrl
        : null
    const actionUrl =
      providedActionUrl ?? `${baseUrl}${actionPath.startsWith('/') ? actionPath : `/${actionPath}`}`

    const compose: MessageComposeCallback = (message) => {
      message
        .from(settings.fromAddress, settings.fromName)
        .to(input.to)
        .subject(subject)
        .htmlView('emails/layout', {
          locale: resolvedLocale,
          dir,
          productName,
          subject,
          heading,
          body,
          actionUrl,
          actionLabel,
          footerNotice,
        })
    }

    const activeDefault = mail.use()
    if (activeDefault instanceof FakeMailer) {
      await activeDefault.send(compose)
      return
    }

    const transport = this.transportFactory(settings)
    const dynamicMailer = new Mailer(settings.transport, transport, emitter, {
      from: { address: settings.fromAddress, name: settings.fromName },
    })

    try {
      await dynamicMailer.send(compose)
    } finally {
      await dynamicMailer.close()
    }
  }

  private buildDefaultTransport(settings: ResolvedMailSettings): MailTransportContract {
    if (settings.transport === 'resend') {
      return new ResendTransport({
        key: settings.secret ?? '',
        baseUrl: settings.baseUrl ?? 'https://api.resend.com',
      })
    }

    if (settings.transport === 'brevo') {
      return new BrevoTransport({
        key: settings.secret ?? '',
        baseUrl: settings.baseUrl ?? 'https://api.brevo.com/v3',
      })
    }

    return new SMTPTransport({
      host: settings.host ?? '127.0.0.1',
      port: settings.port ?? 587,
      secure: settings.secure ?? settings.port === 465,
      ...(settings.user && settings.secret
        ? {
            auth: {
              type: 'login',
              user: settings.user,
              pass: settings.secret,
            },
          }
        : {}),
    })
  }
}
