import app from '@adonisjs/core/services/app'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'
import { pageMessages } from '#services/i18n/page_messages'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import RegistrationWaitlistedException from '#exceptions/account/registration_waitlisted_exception'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import AgeConfirmationRequiredException from '#exceptions/account/age_confirmation_required_exception'
import TermsAcceptanceRequiredException from '#exceptions/account/terms_acceptance_required_exception'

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
  ]

  /**
   * Status pages is a collection of error code range and a callback
   * to return the HTML contents to send as a response.
   */
  protected statusPages: Record<StatusPageRange, StatusPageRenderer> = {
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

  private hasTranslation(ctx: HttpContext, key: string): boolean {
    return ctx.i18n.hasMessage(key) || ctx.i18n.hasFallbackMessage(key)
  }

  private translated(ctx: HttpContext, key: string, fallback: string): string {
    if (this.hasTranslation(ctx, key)) {
      return ctx.i18n.t(key)
    }
    return fallback
  }

  /**
   * The method is used for handling errors and returning
   * response to the client
   */
  async handle(error: unknown, ctx: HttpContext) {
    if (
      error instanceof RegistrationClosedException ||
      error instanceof RegistrationWaitlistedException ||
      error instanceof AccountSuspendedException
    ) {
      let message: string
      if (error instanceof RegistrationClosedException) {
        message =
          error.reasonCode === 'auth.registration.closed' ||
          !this.hasTranslation(ctx, error.reasonCode)
            ? this.translated(ctx, 'auth.registration.closed', 'Registration is currently closed.')
            : ctx.i18n.t(error.reasonCode)
      } else if (error instanceof RegistrationWaitlistedException) {
        message =
          error.reasonCode === 'auth.registration.waitlisted' ||
          !this.hasTranslation(ctx, error.reasonCode)
            ? this.translated(
                ctx,
                'auth.registration.waitlisted',
                'Registration requires approval before continuing.'
              )
            : ctx.i18n.t(error.reasonCode)
      } else {
        message = this.translated(ctx, 'auth.account.suspended', 'This account has been suspended.')
      }

      if (ctx.session) {
        ctx.session.flash('error', message)
      }
      return ctx.response.redirect().toRoute('session.create')
    }

    if (
      error instanceof AgeConfirmationRequiredException ||
      error instanceof TermsAcceptanceRequiredException
    ) {
      const message =
        error instanceof AgeConfirmationRequiredException
          ? this.translated(
              ctx,
              'auth.signup.ageRequired',
              'You must confirm that you meet the minimum age to create an account.'
            )
          : this.translated(
              ctx,
              'auth.signup.termsRequired',
              'You must accept the current terms before continuing.'
            )

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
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
