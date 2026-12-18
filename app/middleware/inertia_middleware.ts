import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import UserTransformer from '#transformers/user_transformer'
import AssistantSummaryTransformer, {
  type AssistantSummaryData,
} from '#transformers/personalization/assistant_summary_transformer'
import PersonalizationService from '#services/personalization/personalization_service'
import AssistantStatusService from '#services/personalization/assistant_status_service'
import { messagesForLocale } from '#services/i18n/page_messages'
import BaseInertiaMiddleware from '@adonisjs/inertia/inertia_middleware'
import { resolveTheme } from '#theme/resolve_theme'
import { themeDefaults } from '#theme/defaults'
import GeneralSettingsService from '#services/settings/general_settings_service'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AdminPolicy from '#policies/admin_policy'

function localeFromContext(ctx: Partial<HttpContext>): string {
  const { i18n } = ctx
  return i18n?.locale && i18nManager.supportedLocales().includes(i18n.locale)
    ? i18n.locale
    : i18nManager.defaultLocale
}

export default class InertiaMiddleware extends BaseInertiaMiddleware {
  async share(ctx: HttpContext) {
    /**
     * The share method is called everytime an Inertia page is rendered. In
     * certain cases, a page may get rendered before the session middleware
     * or the auth middleware are executed. For example: During a 404 request.
     *
     * In that case, we must always assume that HttpContext is not fully hydrated
     * with all the properties
     */
    const { auth, request } = ctx as Partial<HttpContext>

    const cookieMode = request?.plainCookie('app_theme', {
      defaultValue: themeDefaults.mode,
      encoded: false,
    })
    const resolved = resolveTheme(cookieMode).theme

    const locale = localeFromContext(ctx as Partial<HttpContext>)
    const direction: 'rtl' | 'ltr' = locale === 'ar' ? 'rtl' : 'ltr'

    /**
     * `share()` does not know the page being rendered, so only the
     * `common` messages are shared. A controller adds its own namespace
     * with `pageMessages(ctx.i18n, namespace)` when it renders a page.
     */
    const messages = messagesForLocale(locale, 'common')

    /**
     * The instance product name (OVR-04) is read through the cached
     * `GeneralSettingsService`; when the database is unavailable (early
     * errors) it falls back to the default product name.
     */
    let productName = 'Agento'
    try {
      const generalSettings = await ctx.containerResolver.make(GeneralSettingsService)
      productName = await generalSettings.getProductName()
    } catch {
      productName = 'Agento'
    }

    /**
     * ACC-13 lazy expiry: shared props are how every page loads actor
     * state, so an expired timed pause is persisted as resumed here
     * (once — `resumeExpiredPause` re-checks inside its transaction)
     * instead of waiting for the maintenance sweep or a specific page.
     * Guarded on the in-memory user so non-paused requests pay nothing,
     * and failures (database unavailable on early errors) fall back to
     * the user as loaded by auth.
     */
    let sharedUser = auth?.user
    if (
      sharedUser &&
      sharedUser.status === 'paused' &&
      sharedUser.pausedUntil &&
      sharedUser.pausedUntil <= DateTime.now()
    ) {
      try {
        const lifecycle = await ctx.containerResolver.make(AccountLifecycleService)
        sharedUser = (await lifecycle.loadUserWithExpiredPauseResolved(sharedUser.id)) ?? sharedUser
      } catch {
        sharedUser = auth?.user
      }
    }

    /**
     * ACC-28: the assistant avatar + live status ride on every
     * authenticated page so the rail/mobile bar update immediately after
     * a save (props are read from the DB per request). Guests get no
     * summary; a database failure on early errors falls back undefined.
     */
    let assistantSummary: AssistantSummaryData | undefined
    if (sharedUser) {
      try {
        const personalization = await ctx.containerResolver.make(PersonalizationService)
        const statuses = await ctx.containerResolver.make(AssistantStatusService)
        const profile = await personalization.getOrProvisionProfile(sharedUser.id)
        assistantSummary = new AssistantSummaryTransformer({
          name: profile.assistantName,
          avatarPreset: profile.avatarPreset,
          status: statuses.forUser(sharedUser),
        }).toObject()
      } catch {
        assistantSummary = undefined
      }
    }

    const { bouncer } = ctx as Partial<HttpContext>
    const manageInstance = bouncer
      ? await bouncer.with(AdminPolicy).allows('manageInstance')
      : false

    /**
     * Data shared with all Inertia pages. Make sure you are using
     * transformers for rich data-types like Models.
     */
    return {
      errors: ctx.inertia.always(this.getValidationErrors(ctx)),
      user: ctx.inertia.always(sharedUser ? UserTransformer.transform(sharedUser) : undefined),
      preferences: ctx.inertia.always({
        mode: resolved.mode,
        scheme: resolved.scheme,
        accent: resolved.accent,
        preset: resolved.preset,
        glass: resolved.glass,
        radius: resolved.radius,
        density: resolved.density,
        spacingDensity: resolved.spacingDensity,
        font: resolved.font,
        appFont: resolved.appFont,
      }),
      locale: ctx.inertia.always(locale),
      direction: ctx.inertia.always(direction),
      messages: ctx.inertia.always(messages),
      can: ctx.inertia.always({
        manageInstance,
      }),
      productName: ctx.inertia.always(productName),
      assistantSummary: ctx.inertia.always(assistantSummary),
    }
  }

  flash(ctx: HttpContext) {
    /**
     * Flash messages travel in the dedicated `flash` field of the page
     * object instead of props, and the client strips them from history
     * state so they never reappear when navigating back.
     */
    const { session } = ctx as Partial<HttpContext>

    const success: string | undefined = session?.flashMessages.get('success')
    const error: string | undefined = session?.flashMessages.get('error')

    return { success, error }
  }

  async handle(ctx: HttpContext, next: NextFn) {
    /**
     * Share the configured product name with Edge views so the document
     * title uses it instead of a hardcoded name (OVR-04). The cached
     * service read keeps this cheap; failures fall back to the default.
     */
    let sharedProductName = 'Agento'
    try {
      const generalSettings = await ctx.containerResolver.make(GeneralSettingsService)
      sharedProductName = await generalSettings.getProductName()
    } catch {
      sharedProductName = 'Agento'
    }
    const view = (
      ctx as Partial<HttpContext> & { view?: { share: (values: Record<string, unknown>) => void } }
    ).view
    view?.share({ productName: sharedProductName })

    await this.init(ctx)

    const output = await next()
    this.dispose(ctx)

    return output
  }
}

declare module '@adonisjs/inertia/types' {
  type MiddlewareSharedProps = InferSharedProps<InertiaMiddleware>
  export interface SharedProps extends MiddlewareSharedProps {}
}
