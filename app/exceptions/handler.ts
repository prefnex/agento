import app from '@adonisjs/core/services/app'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'
import { pageMessages } from '#services/i18n/page_messages'
import { isApiRequest } from '#config/api'
import { describeApiError } from '#exceptions/api_error'
import { describeKnownError, errorCode, translated } from '#exceptions/error_description'

export default class HttpExceptionHandler extends ExceptionHandler {
  /**
   * In debug mode, the exception handler will display verbose errors
   * with pretty printed stack traces.
   */
  protected debug = !app.inProduction

  /**
   * Status pages are used to display custom HTML pages for certain error
   * codes. They render in production (and in tests, so the localized
   * 404/500 pages are verified); in development the detailed error
   * pages show instead.
   */
  protected renderStatusPages = app.inProduction || app.inTest

  /**
   * Expected domain denials are handled with a flash + redirect and must
   * not spam error reporting (ARC-50, WEB-33).
   */
  protected ignoreCodes = [
    'REGISTRATION_CLOSED',
    'REGISTRATION_WAITLISTED',
    'ACCOUNT_SUSPENDED',
    'AGE_CONFIRMATION_REQUIRED',
    'TERMS_ACCEPTANCE_REQUIRED',
    'INVALID_AUTH_TOKEN',
    'EMAIL_NOT_VERIFIED',
    'EMAIL_ALREADY_REGISTERED',
    'REAUTH_REQUIRED',
    'INVALID_TWO_FACTOR_CODE',
    'TWO_FACTOR_MANDATORY',
    'TWO_FACTOR_NOT_ENABLED',
    'INVALID_PASSKEY',
    'MAIL_NOT_CONFIGURED',
    'ACCOUNT_CLOSED',
    'ACCOUNT_NOT_CLOSED',
    'ACCOUNT_CLOSURE_EXPIRED',
    'AI_EMBEDDING_DIMS_MISMATCH',
    'MEMORY_NOT_FOUND',
    'ERASURE_NOT_FOUND',
    'INVALID_ERASURE_REQUEST',
    'INVALID_ERASE_CONFIRMATION',
    'DATA_EXPORT_NOT_FOUND',
    'INVALID_RETENTION_OPTIONS',
    'INVALID_RETENTION_CHOICE',
    'DATA_EXPORT_UNAVAILABLE',
    'ASSISTANT_PRESET_NOT_FOUND',
    'INVALID_ASSISTANT_PRESET',
    'CUSTOM_DESCRIPTION_NOT_ALLOWED',
    'CUSTOM_DESCRIPTION_TOO_LONG',
    'ASSISTANT_DOCUMENT_NOT_ALLOWED',
    'ASSISTANT_DOCUMENT_VERSION_NOT_FOUND',
    'WELCOME_DRAFT_NOT_FOUND',
    'THEME_CHOICE_NOT_ALLOWED',
    'CUSTOM_ACCENT_CONTRAST',
    'AI_PROVIDER_NOT_FOUND',
    'AI_MODEL_NOT_FOUND',
    'AI_FUNCTION_MODEL_REJECTED',
    'AI_MODEL_FETCH_FAILED',
    'AI_UNAVAILABLE',
    'AI_REQUEST_REJECTED',
    'CONVERSATION_NOT_FOUND',
    'INVALID_WEB_CHAT_FILE',
    'INVALID_MESSAGE',
    'INVALID_CONVERSATION_REQUEST',
    'VOICE_REFUSED',
    'SPACE_NOT_FOUND',
    'SPACE_CAP_EXCEEDED',
    'INVALID_SPACE_REQUEST',
    'SECRET_NOT_FOUND',
    'SECRET_REFUSED',
    'INVALID_SECRET',
    'SECRET_DECRYPT_FAILED',
    'E_TOO_MANY_REQUESTS',
    'E_AUTHORIZATION_FAILURE',
  ]

  /**
   * Status pages is a collection of error code range and a callback
   * to return the HTML contents to send as a response.
   */
  protected statusPages: Record<StatusPageRange, StatusPageRenderer> = {
    '403': (_, ctx) =>
      ctx.inertia.render('errors/forbidden', {
        ...pageMessages(ctx.i18n, 'errors'),
      }),
    '404': (_, ctx) =>
      ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      }),
    '500..599': (_, ctx) =>
      ctx.inertia.render('errors/server_error', {
        ...pageMessages(ctx.i18n, 'errors'),
        requestId: ctx.request.id() ?? '',
      }),
  }

  /** `Retry-After` and the limit headers of a rate-limit error (IAM-20). */
  private setThrottleHeaders(error: unknown, ctx: HttpContext): void {
    if (errorCode(error) !== 'E_TOO_MANY_REQUESTS') {
      return
    }
    const throttle = error as {
      headers?: Record<string, unknown>
      getDefaultHeaders?: () => Record<string, unknown>
    }
    const headers = throttle.headers ?? throttle.getDefaultHeaders?.() ?? {}
    for (const [name, value] of Object.entries(headers)) {
      ctx.response.header(name, String(value))
    }
  }

  private isInertiaRequest(ctx: HttpContext): boolean {
    return Boolean(ctx.request.header('X-Inertia'))
  }

  private acceptsJson(ctx: HttpContext): boolean {
    const accepted = ctx.request.accepts(['html', 'json', 'application/vnd.api+json'])
    return accepted === 'json' || accepted === 'application/vnd.api+json'
  }

  /**
   * The method is used for handling errors and returning
   * response to the client
   */
  async handle(error: unknown, ctx: HttpContext) {
    /**
     * The app's API answers in JSON only: no redirect, flash or page
     * (T109 API-03).
     */
    if (isApiRequest(ctx)) {
      this.setThrottleHeaders(error, ctx)
      const { status, body } = describeApiError(error, ctx)
      return ctx.response.status(status).send(body)
    }

    /**
     * Authorization denials (IAM-10) render the localized 403 page for
     * Inertia/HTML requests. This runs before super.handle because the
     * bouncer exception self-handles plain-text responses, which would
     * bypass the status pages.
     */
    if (errorCode(error) === 'E_AUTHORIZATION_FAILURE') {
      const message = translated(
        ctx,
        'errors.E_AUTHORIZATION_FAILURE',
        'You are not allowed to access this page.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(403).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/forbidden', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(403).send(page)
    }

    /**
     * Rate limit denials (IAM-20) redirect back with a translated flash
     * error on Inertia/browser form submissions; API callers receive a
     * 429 JSON response instead.
     */
    if (errorCode(error) === 'E_TOO_MANY_REQUESTS') {
      const message = translated(
        ctx,
        'errors.E_TOO_MANY_REQUESTS',
        'Too many attempts. Please wait a moment and try again.'
      )

      this.setThrottleHeaders(error, ctx)

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(429).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    const known = describeKnownError(error, ctx)
    if (known) {
      const { message, field } = known.description
      if (known.siteJson && !this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(known.status).send({ errors: [{ message }] })
      }

      if (known.site === 'not_found') {
        const page = await ctx.inertia.render('errors/not_found', {
          ...pageMessages(ctx.i18n, 'errors'),
        })
        return ctx.response.status(404).send(page)
      }

      if (field) {
        ctx.session?.flash('inputErrorsBag', { [field]: [message] })
      } else {
        ctx.session?.flash('error', message)
      }

      switch (known.site) {
        case 'login':
          return ctx.response.redirect().toRoute('session.create')
        case 'verify_notice':
          return ctx.response.redirect().withQs(false).toRoute('email_verification.notice')
        default:
          return ctx.response.redirect().back()
      }
    }

    return super.handle(error, ctx)
  }

  /**
   * The method is used for handling errors and returning
   * response to the client
   */
  async report(error: unknown, ctx: HttpContext) {
    return super.report(error, ctx)
  }
}
