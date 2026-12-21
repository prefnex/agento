import app from '@adonisjs/core/services/app'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'
import { pageMessages } from '#services/i18n/page_messages'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import RegistrationWaitlistedException from '#exceptions/account/registration_waitlisted_exception'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import AgeConfirmationRequiredException from '#exceptions/account/age_confirmation_required_exception'
import TermsAcceptanceRequiredException from '#exceptions/account/terms_acceptance_required_exception'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import EmailNotVerifiedException from '#exceptions/account/email_not_verified_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'
import InvalidTwoFactorCodeException from '#exceptions/account/invalid_two_factor_code_exception'
import TwoFactorMandatoryException from '#exceptions/account/two_factor_mandatory_exception'
import TwoFactorNotEnabledException from '#exceptions/account/two_factor_not_enabled_exception'
import InvalidPasskeyException from '#exceptions/account/invalid_passkey_exception'
import MailNotConfiguredException from '#exceptions/account/mail_not_configured_exception'
import AccountNotClosedException from '#exceptions/account/account_not_closed_exception'
import AccountClosureExpiredException from '#exceptions/account/account_closure_expired_exception'
import AssistantPresetNotFoundException from '#exceptions/personalization/assistant_preset_not_found_exception'
import InvalidAssistantPresetException from '#exceptions/personalization/invalid_assistant_preset_exception'
import CustomDescriptionNotAllowedException from '#exceptions/personalization/custom_description_not_allowed_exception'
import CustomDescriptionTooLongException from '#exceptions/personalization/custom_description_too_long_exception'
import ThemeChoiceNotAllowedException from '#exceptions/appearance/theme_choice_not_allowed_exception'
import CustomAccentContrastException from '#exceptions/appearance/custom_accent_contrast_exception'
import AiProviderNotFoundException from '#exceptions/ai/ai_provider_not_found_exception'
import AiModelNotFoundException from '#exceptions/ai/ai_model_not_found_exception'
import AiModelFetchFailedException from '#exceptions/ai/ai_model_fetch_failed_exception'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import EmbeddingDimsMismatchException from '#exceptions/ai/embedding_dims_mismatch_exception'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'
import MemoryImportNotFoundException from '#exceptions/memory/memory_import_not_found_exception'
import MemoryImportClassificationException from '#exceptions/memory/memory_import_classification_exception'
import MemoryImportTooLargeException from '#exceptions/memory/memory_import_too_large_exception'
import MemoryImportEmptySelectionException from '#exceptions/memory/memory_import_empty_selection_exception'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'
import InvalidMessageException from '#exceptions/conversations/invalid_message_exception'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import SpaceNotFoundException from '#exceptions/spaces/space_not_found_exception'
import SpaceCapExceededException from '#exceptions/spaces/space_cap_exceeded_exception'
import InvalidSpaceRequestException from '#exceptions/spaces/invalid_space_request_exception'
import ErasureNotFoundException from '#exceptions/privacy/erasure_not_found_exception'
import InvalidErasureRequestException from '#exceptions/privacy/invalid_erasure_request_exception'
import InvalidEraseConfirmationException from '#exceptions/privacy/invalid_erase_confirmation_exception'
import DataExportNotFoundException from '#exceptions/privacy/data_export_not_found_exception'
import InvalidRetentionOptionsException from '#exceptions/privacy/invalid_retention_options_exception'
import InvalidRetentionChoiceException from '#exceptions/privacy/invalid_retention_choice_exception'
import DataExportUnavailableException from '#exceptions/privacy/data_export_unavailable_exception'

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
    'THEME_CHOICE_NOT_ALLOWED',
    'CUSTOM_ACCENT_CONTRAST',
    'AI_PROVIDER_NOT_FOUND',
    'AI_MODEL_NOT_FOUND',
    'AI_MODEL_FETCH_FAILED',
    'AI_UNAVAILABLE',
    'AI_REQUEST_REJECTED',
    'CONVERSATION_NOT_FOUND',
    'INVALID_WEB_CHAT_FILE',
    'INVALID_MESSAGE',
    'INVALID_CONVERSATION_REQUEST',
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

  private hasTranslation(ctx: HttpContext, key: string): boolean {
    return ctx.i18n.hasMessage(key) || ctx.i18n.hasFallbackMessage(key)
  }

  private translated(ctx: HttpContext, key: string, fallback: string): string {
    if (this.hasTranslation(ctx, key)) {
      return ctx.i18n.t(key)
    }
    return fallback
  }

  private errorCode(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = (error as { code?: unknown }).code
      return typeof code === 'string' ? code : undefined
    }
    return undefined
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
     * Authorization denials (IAM-10) render the localized 403 page for
     * Inertia/HTML requests. This runs before super.handle because the
     * bouncer exception self-handles plain-text responses, which would
     * bypass the status pages.
     */
    if (this.errorCode(error) === 'E_AUTHORIZATION_FAILURE') {
      const message = this.translated(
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
    if (this.errorCode(error) === 'E_TOO_MANY_REQUESTS') {
      const message = this.translated(
        ctx,
        'errors.E_TOO_MANY_REQUESTS',
        'Too many attempts. Please wait a moment and try again.'
      )

      const throttle = error as {
        headers?: Record<string, unknown>
        getDefaultHeaders?: () => Record<string, unknown>
      }
      const headers = throttle.headers ?? throttle.getDefaultHeaders?.()
      if (headers) {
        for (const [name, value] of Object.entries(headers)) {
          ctx.response.header(name, String(value))
        }
      }

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(429).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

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

    if (error instanceof InvalidAuthTokenException) {
      const message = this.translated(
        ctx,
        'auth.verifyEmail.invalidLink',
        'This verification link is invalid or has expired.'
      )
      ctx.session?.flash('error', message)
      return ctx.response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    if (error instanceof EmailNotVerifiedException) {
      const message = this.translated(
        ctx,
        'auth.verifyEmail.required',
        'Please verify your email address to continue.'
      )
      ctx.session?.flash('error', message)
      return ctx.response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    if (error instanceof ReauthRequiredException) {
      const message = this.translated(
        ctx,
        'auth.reauth.required',
        'Please confirm your password to continue.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(423).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof InvalidTwoFactorCodeException) {
      const message = this.translated(
        ctx,
        'auth.two_factor.invalidCode',
        'That code is invalid. Check the code and try again.'
      )

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof TwoFactorMandatoryException) {
      const message = this.translated(
        ctx,
        'settings.security.twoFactorMandatory',
        'Two-factor authentication is required for your account and cannot be turned off.'
      )

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof InvalidPasskeyException) {
      const message = this.translated(
        ctx,
        'auth.passkey.invalid',
        'That passkey response is invalid or has expired. Try again.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(400).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof TwoFactorNotEnabledException) {
      const message = this.translated(
        ctx,
        'settings.security.twoFactorNotEnabled',
        'Two-factor authentication is not enabled for this account.'
      )

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof EmailAlreadyRegisteredException) {
      const message = this.translated(
        ctx,
        'auth.signup.emailAlreadyRegistered',
        'An account with this email already exists.'
      )
      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (
      error instanceof AccountNotClosedException ||
      error instanceof AccountClosureExpiredException
    ) {
      const message =
        error instanceof AccountClosureExpiredException
          ? this.translated(
              ctx,
              'account.closed.expired',
              'This account can no longer be reopened.'
            )
          : this.translated(ctx, 'account.closed.notClosed', 'This account is not closed.')

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof MailNotConfiguredException) {
      // EML-09: mail-dependent flows do not exist without configured mail,
      // so they answer with the localized 404 page (like password reset).
      const message = this.translated(
        ctx,
        'errors.pages.not_found.message',
        'The page you are looking for does not exist.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (
      error instanceof AssistantPresetNotFoundException ||
      error instanceof InvalidAssistantPresetException ||
      error instanceof CustomDescriptionNotAllowedException ||
      error instanceof CustomDescriptionTooLongException
    ) {
      const message =
        error instanceof AssistantPresetNotFoundException
          ? this.translated(
              ctx,
              'settings.assistant.errors.presetNotFound',
              'The selected preset was not found.'
            )
          : error instanceof CustomDescriptionNotAllowedException
            ? this.translated(
                ctx,
                'settings.assistant.errors.descriptionNotAllowed',
                'Custom assistant descriptions are currently disabled by the administrator.'
              )
            : error instanceof CustomDescriptionTooLongException
              ? this.translated(
                  ctx,
                  'settings.assistant.errors.descriptionTooLong',
                  'The custom description is too long.'
                )
              : this.translated(
                  ctx,
                  'settings.assistant.errors.invalidPreset',
                  'The selected preset is not available for this choice.'
                )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof ThemeChoiceNotAllowedException) {
      const message = this.translated(
        ctx,
        'settings.appearance.errors.choiceNotAllowed',
        'That appearance choice is not available.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof EmbeddingDimsMismatchException) {
      const message = this.translated(
        ctx,
        'admin.aiProviders.errors.embeddingDims',
        'An embedding model must use exactly 1024 dimensions.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof MemoryImportNotFoundException) {
      // Existence-hiding 404 (IAM-12, K045): foreign, already-finalized,
      // and expired imports render the localized not-found page.
      const message = this.translated(
        ctx,
        'memory.import.errors.notFound',
        'This import was not found or has expired.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (
      error instanceof MemoryImportClassificationException ||
      error instanceof MemoryImportTooLargeException ||
      error instanceof MemoryImportEmptySelectionException
    ) {
      // Clean localized failure back to the paste/review step (K045);
      // nothing was persisted — the classifier/validator/guard rejected
      // before a row or a claim.
      const message = this.translated(
        ctx,
        error instanceof MemoryImportTooLargeException
          ? 'memory.import.errors.tooLarge'
          : error instanceof MemoryImportEmptySelectionException
            ? 'memory.import.errors.emptySelection'
            : 'memory.import.errors.classification',
        error instanceof MemoryImportTooLargeException
          ? 'That text is too large to import.'
          : error instanceof MemoryImportEmptySelectionException
            ? 'Choose at least one item to save.'
            : "That text could not be read. Paste the other assistant's answer and try again."
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof MemoryNotFoundException) {
      // Existence-hiding 404 (IAM-12, K043): a foreign memory id renders
      // the localized not-found page, never a permission leak.
      const message = this.translated(ctx, 'memory.errors.notFound', 'The memory was not found.')

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (error instanceof ErasureNotFoundException) {
      // Existence-hiding 404 (IAM-12, K046): a foreign erasure request
      // renders the localized not-found page, never a permission leak.
      const message = this.translated(
        ctx,
        'privacy.errors.notFound',
        'The erasure request was not found.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (error instanceof InvalidErasureRequestException) {
      const message = this.translated(
        ctx,
        'privacy.errors.invalidRequest',
        'The erasure request is invalid.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(422).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof InvalidEraseConfirmationException) {
      const message = this.translated(
        ctx,
        'settings.privacy.erase.invalidWord',
        'Type the confirmation word exactly as shown to continue.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(422).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof DataExportNotFoundException) {
      const message = this.translated(
        ctx,
        'settings.privacy.export.errors.notFound',
        'That export is not available.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (error instanceof InvalidRetentionChoiceException) {
      const message = this.translated(
        ctx,
        'settings.privacy.retention.invalidChoice',
        'That retention choice is not available.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(422).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof DataExportUnavailableException) {
      const message = this.translated(
        ctx,
        'settings.privacy.export.errors.unavailable',
        'Data export is not available on this instance right now.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(422).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof InvalidRetentionOptionsException) {
      const message = this.translated(
        ctx,
        'admin.retentionOptions.errors.invalid',
        'Those retention options are invalid.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(422).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (
      error instanceof AiProviderNotFoundException ||
      error instanceof AiModelNotFoundException ||
      error instanceof AiModelFetchFailedException ||
      error instanceof AiUnavailableException ||
      error instanceof AiRequestRejectedException
    ) {
      const message =
        error instanceof AiProviderNotFoundException
          ? this.translated(
              ctx,
              'admin.aiProviders.errors.providerNotFound',
              'The AI provider was not found.'
            )
          : error instanceof AiModelNotFoundException
            ? this.translated(
                ctx,
                'admin.aiProviders.errors.modelNotFound',
                'The AI model was not found.'
              )
            : error instanceof AiModelFetchFailedException
              ? this.translated(
                  ctx,
                  'admin.aiProviders.errors.fetchFailed',
                  'The provider model list could not be fetched. Check the provider key and try again.'
                )
              : error instanceof AiRequestRejectedException
                ? this.translated(
                    ctx,
                    'admin.aiProviders.errors.requestRejected',
                    'The provider rejected the request.'
                  )
                : this.translated(
                    ctx,
                    'admin.aiProviders.errors.unavailable',
                    'No AI model is currently available.'
                  )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof ConversationNotFoundException) {
      // Existence-hiding 404 (IAM-12, K042): a foreign or temporary
      // conversation id renders the localized not-found page, never a
      // redirect-with-data or a permission leak.
      const message = this.translated(
        ctx,
        'conversations.errors.notFound',
        'The conversation was not found.'
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (error instanceof SpaceNotFoundException) {
      // Existence-hiding 404 (IAM-12, K069): a foreign space id renders
      // the localized not-found page, never a permission leak.
      const message = this.translated(ctx, 'spaces.errors.notFound', 'The space was not found.')

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(404).send({ errors: [{ message }] })
      }

      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    if (
      error instanceof SpaceCapExceededException ||
      error instanceof InvalidSpaceRequestException
    ) {
      const message =
        error instanceof SpaceCapExceededException
          ? this.translated(
              ctx,
              'spaces.errors.capExceeded',
              'You have reached the maximum number of spaces for your plan.'
            )
          : this.translated(
              ctx,
              error.reason === 'item_not_found'
                ? 'spaces.errors.itemNotFound'
                : error.reason === 'invalid_item_type'
                  ? 'spaces.errors.invalidItemType'
                  : error.reason === 'invalid_name'
                    ? 'spaces.errors.invalidName'
                    : error.reason === 'invalid_description'
                      ? 'spaces.errors.invalidDescription'
                      : error.reason === 'empty_update'
                        ? 'spaces.errors.emptyUpdate'
                        : 'spaces.errors.invalidRequest',
              error.message
            )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (
      error instanceof InvalidMessageException ||
      error instanceof InvalidConversationRequestException
    ) {
      const message =
        error instanceof InvalidMessageException
          ? this.translated(ctx, 'conversations.errors.invalidMessage', 'The message is invalid.')
          : this.translated(
              ctx,
              'conversations.errors.invalidRequest',
              'The conversation request is invalid.'
            )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('error', message)
      return ctx.response.redirect().back()
    }

    if (error instanceof InvalidWebChatFileException) {
      const message = this.translated(
        ctx,
        error.reason === 'file_required'
          ? 'conversations.errors.fileRequired'
          : error.reason === 'too_large'
            ? 'conversations.errors.fileTooLarge'
            : error.reason === 'type_mismatch'
              ? 'conversations.errors.fileTypeMismatch'
              : 'conversations.errors.fileUnsupported',
        error.message
      )

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

      ctx.session?.flash('inputErrorsBag', { file: [message] })
      return ctx.response.redirect().back()
    }

    if (error instanceof CustomAccentContrastException) {
      const base = this.translated(
        ctx,
        'admin.appearance.errors.contrastTooLow',
        'Custom accent text contrast is too low.'
      )
      const localizedReasons = error.reasons
        .map((reason) => this.translated(ctx, `admin.appearance.errors.${reason}`, ''))
        .filter((text) => text.length > 0)
      const message = [base, ...localizedReasons].join(' ')

      if (!this.isInertiaRequest(ctx) && this.acceptsJson(ctx)) {
        return ctx.response.status(error.status).send({ errors: [{ message }] })
      }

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
