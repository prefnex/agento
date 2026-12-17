import app from '@adonisjs/core/services/app'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'
import { pageMessages } from '#services/i18n/page_messages'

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

  /**
   * The method is used for handling errors and returning
   * response to the client
   */
  async handle(error: unknown, ctx: HttpContext) {
    return super.handle(error, ctx)
  }

  /**
   * The method is used to report error to the logging service or
   * the a third party error monitoring service.
   *
   * @note You should not attempt to send a response from this method.
   */
  async report(error: unknown, ctx: HttpContext) {
    return super.report(error, ctx)
  }
}
