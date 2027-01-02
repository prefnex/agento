import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import UserTransformer from '#transformers/user_transformer'
import AssistantSummaryTransformer, {
  type AssistantSummaryData,
} from '#transformers/personalization/assistant_summary_transformer'
import PersonalizationService, {
  type AssistantProfileRecord,
} from '#services/personalization/personalization_service'
import PasskeyService from '#services/account/passkey_service'
import AssistantStatusService from '#services/personalization/assistant_status_service'
import { messagesForLocale } from '#services/i18n/page_messages'
import BaseInertiaMiddleware from '@adonisjs/inertia/inertia_middleware'
import { resolveTheme } from '#theme/resolve_theme'
import { themeDefaults } from '#theme/defaults'
import GeneralSettingsService from '#services/settings/general_settings_service'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AdminPolicy from '#policies/admin_policy'
import ThemeService from '#services/appearance/theme_service'
import SettingsDataService, { type SettingsData } from '#services/settings/settings_data_service'
import SystemHealthService, { type SystemCheckResult } from '#services/system/system_health_service'
import UpdateCheckService, {
  type AvailableUpdateSummary,
} from '#services/system/update_check_service'
import { stashThemeResolution } from '#theme/request_theme'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import WebExtensions, { type WebExtensionPage } from '#contracts/extensions/web_extensions'

export type SystemProblemsData = {
  count: number
  items: Array<Pick<SystemCheckResult, 'key' | 'labelKey'>>
}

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
    const { auth, request, session } = ctx as Partial<HttpContext>

    const cookieMode = request?.plainCookie('app_theme', {
      defaultValue: themeDefaults.mode,
      encoded: false,
    })

    const locale = localeFromContext(ctx as Partial<HttpContext>)
    const direction: 'rtl' | 'ltr' = locale === 'ar' ? 'rtl' : 'ltr'

    /**
     * `share()` does not know the page being rendered, so only the
     * `common` messages are shared by default. A controller adds its own
     * namespace with `pageMessages(ctx.i18n, namespace)` when it renders
     * a page. Authenticated responses additionally carry the `settings`
     * and `auth` namespaces here (below, with `settingsData`): the
     * Settings overlay panels and the reauth dialog can open over any
     * host page whose controller never merges those namespaces, and
     * `t()` falls back to this shared `messages` prop when the page's
     * own `pageMessages` lacks a key.
     */
    let messages = messagesForLocale(locale, 'common')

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
    let assistantAvatarPreset: string | null = null
    let assistantProfile: AssistantProfileRecord | undefined
    if (sharedUser) {
      try {
        const personalization = await ctx.containerResolver.make(PersonalizationService)
        const statuses = await ctx.containerResolver.make(AssistantStatusService)
        const profile = await personalization.getOrProvisionProfile(sharedUser.id)
        assistantProfile = profile
        assistantAvatarPreset = profile.avatarPreset
        assistantSummary = new AssistantSummaryTransformer({
          name: profile.assistantName,
          avatarPreset: profile.avatarPreset,
          status: statuses.forUser(sharedUser),
        }).toObject()
      } catch {
        assistantSummary = undefined
      }
    }

    /**
     * K033: every settings panel's data rides on every authenticated
     * page (built for the resolved shared user only, same
     * try/catch-to-undefined posture as `assistantSummary` above) so the
     * Settings overlay opens and switches sections in place on any host
     * page with no Inertia visit. Guests get none of it.
     */
    let settingsData: SettingsData | undefined
    if (sharedUser) {
      try {
        const settings = await ctx.containerResolver.make(SettingsDataService)
        // K033-R2: fetch the rows two builders share once per request —
        // the passkey list (account + security) here, and the profile
        // above (assistantSummary + assistantData) — instead of letting
        // each builder re-run the same read.
        const passkeys = await ctx.containerResolver.make(PasskeyService)
        const passkeyRows = await passkeys.listForUser(sharedUser.id)
        settingsData = {
          account: await settings.accountData(sharedUser, session, passkeyRows),
          security: await settings.securityData(sharedUser, session, passkeyRows),
          assistant: await settings.assistantData(sharedUser, locale, assistantProfile),
          appearance: await settings.appearanceData(sharedUser),
          approvals: await settings.approvalsData(sharedUser),
          secrets: await settings.secretsData(sharedUser),
          channels: await settings.channelsData(sharedUser, session),
          system: await settings.systemData(sharedUser),
          privacy: await settings.privacyData(sharedUser),
        }
        messages = {
          ...messages,
          ...messagesForLocale(locale, 'settings'),
          ...messagesForLocale(locale, 'auth'),
        }
      } catch {
        settingsData = undefined
      }
    }

    /**
     * Three-layer theme (THM-03..06, UI-12/13): resolved fresh from the
     * database per request through `ThemeService` (admin instance layer
     * + signed-in user layer, or the guest cookie mode). A database
     * failure on early errors falls back to the code defaults + cookie.
     */
    let resolution = resolveTheme(cookieMode)
    try {
      const themeService = await ctx.containerResolver.make(ThemeService)
      resolution = await themeService.resolve({
        userId: sharedUser?.id ?? null,
        guestMode: cookieMode,
        avatarPreset: assistantAvatarPreset,
      })
    } catch {
      resolution = resolveTheme(cookieMode)
    }
    const resolved = resolution.theme
    // The Edge layout helper is synchronous but receives the same
    // request object, so stash this request's resolution for it.
    if (request) {
      stashThemeResolution(request, resolution)
    }

    /**
     * K152: enabled packages' settings/contextual entries (EXT-17) ride
     * shared props so the settings shell and host pages render them
     * without importing package code. Empty by default; a failure never
     * breaks the page.
     */
    let extensionSettingsEntries: WebExtensionPage[] = []
    let extensionContextualEntries: WebExtensionPage[] = []
    if (sharedUser) {
      try {
        const webExtensions = await ctx.containerResolver.make(WebExtensions)
        const actor = { userId: sharedUser.id, via: 'dashboard' as const }
        const rawSettingsEntries = await webExtensions.settingsEntries(actor)
        extensionSettingsEntries = rawSettingsEntries.map((e) => ({
          ...e,
        }))
        const rawContextualEntries = await webExtensions.contextualEntries(actor)
        extensionContextualEntries = rawContextualEntries.map((e) => ({
          ...e,
        }))
        const namespaces = new Set<string>()
        for (const entry of [...extensionSettingsEntries, ...extensionContextualEntries]) {
          namespaces.add(entry.labelKey.split('.')[0])
          for (const namespace of entry.translationNamespaces ?? []) namespaces.add(namespace)
        }
        for (const namespace of namespaces) {
          Object.assign(messages, messagesForLocale(locale, namespace))
        }
      } catch {
        extensionSettingsEntries = []
        extensionContextualEntries = []
      }
    }

    /**
     * K054: the open-ideas count rides on every authenticated page so
     * the rail item shows its badge (pull, not interruptive). Guests
     * get no count; a database failure falls back to undefined.
     */
    let ideasCount: number | undefined
    if (sharedUser) {
      try {
        const ideas = await ctx.containerResolver.make(AssistantIdeasService)
        ideasCount = await ideas.countOpenForUser(sharedUser.id)
      } catch {
        ideasCount = undefined
      }
    }

    const { bouncer } = ctx as Partial<HttpContext>
    const manageInstance = bouncer
      ? await bouncer.with(AdminPolicy).allows('manageInstance')
      : false

    /**
     * K059: the dashboard-problems toast payload — instance admins
     * only, computed from the health service's 30s-cached checks
     * (problems = missing | misconfigured). Everyone else gets no
     * prop at all. A failure here never breaks the page: the toast
     * simply does not appear.
     */
    let systemProblems: SystemProblemsData | undefined
    let availableUpdate: AvailableUpdateSummary | undefined
    if (manageInstance) {
      try {
        const health = await ctx.containerResolver.make(SystemHealthService)
        const checks = await health.runChecks()
        const items = checks
          .filter((check) => check.status === 'missing' || check.status === 'misconfigured')
          .map((check) => ({ key: check.key, labelKey: check.labelKey }))
        systemProblems = { count: items.length, items }
      } catch {
        systemProblems = undefined
      }
      try {
        const updates = await ctx.containerResolver.make(UpdateCheckService)
        availableUpdate = (await updates.getAvailableUpdateSummary()) ?? undefined
      } catch {
        availableUpdate = undefined
      }
    }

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
        motion: resolved.motion,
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
      ideasCount: ctx.inertia.always(ideasCount),
      settingsData: ctx.inertia.always(settingsData),
      extensionSettingsEntries: ctx.inertia.always(extensionSettingsEntries),
      extensionContextualEntries: ctx.inertia.always(extensionContextualEntries),
      systemProblems: ctx.inertia.always(systemProblems),
      availableUpdate: ctx.inertia.always(availableUpdate),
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
