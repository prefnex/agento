import { fileURLToPath } from 'node:url'
import type { ApplicationService } from '@adonisjs/core/types'
import type { Actor } from '#services/actor'
import AdminExtensions, { type AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import WebExtensions, {
  type WebExtensionPage,
  type WebExtensionTranslationSource,
} from '#contracts/extensions/web_extensions'

export const WEB_FIXTURE_LANG_DIRECTORY = fileURLToPath(new URL('./lang', import.meta.url))

export const WEB_FIXTURE_ADMIN_PAGE: WebExtensionPage = {
  key: 'web_fixture_admin',
  component: 'extensions/web_extension/admin',
  routeName: 'extensions.page.show',
  routeParams: { key: 'web_fixture_admin' },
  labelKey: 'web_fixture.nav.admin',
  section: 'admin',
  access: 'admin',
  icon: 'settings',
  translationNamespaces: ['web_fixture'],
}

export const WEB_FIXTURE_SETTINGS_PAGE: WebExtensionPage = {
  key: 'web_fixture_settings',
  component: 'extensions/web_extension/settings',
  routeName: 'extensions.page.show',
  routeParams: { key: 'web_fixture_settings' },
  labelKey: 'web_fixture.nav.settings',
  section: 'settings',
  access: 'authenticated',
  translationNamespaces: ['web_fixture'],
}

export const WEB_FIXTURE_CONTEXTUAL_PAGE: WebExtensionPage = {
  key: 'web_fixture_contextual',
  component: 'extensions/web_extension/contextual',
  routeName: 'extensions.page.show',
  routeParams: { key: 'web_fixture_contextual' },
  labelKey: 'web_fixture.nav.contextual',
  section: 'contextual',
  access: 'authenticated',
  translationNamespaces: ['web_fixture'],
}

/** Neutral fixture contributions (K152): proves the public contract, carries no product logic. */
class FixtureWebExtensions extends WebExtensions {
  async pages(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return [WEB_FIXTURE_ADMIN_PAGE]
  }

  async settingsEntries(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return [WEB_FIXTURE_SETTINGS_PAGE]
  }

  async contextualEntries(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return [WEB_FIXTURE_CONTEXTUAL_PAGE]
  }

  translationSources(): readonly WebExtensionTranslationSource[] {
    return [
      { locale: 'ar', namespace: 'web_fixture', directory: WEB_FIXTURE_LANG_DIRECTORY },
      { locale: 'en', namespace: 'web_fixture', directory: WEB_FIXTURE_LANG_DIRECTORY },
    ]
  }
}

class FixtureAdminExtensions extends AdminExtensions {
  async pages(_actor: Actor): Promise<readonly AdminExtensionPage[]> {
    return [
      {
        key: WEB_FIXTURE_ADMIN_PAGE.key,
        labelKey: WEB_FIXTURE_ADMIN_PAGE.labelKey,
        routeName: WEB_FIXTURE_ADMIN_PAGE.routeName,
        routeParams: WEB_FIXTURE_ADMIN_PAGE.routeParams,
        icon: WEB_FIXTURE_ADMIN_PAGE.icon ?? 'settings',
      },
    ]
  }
}

/** Loaded only by the K152 tests, through `EXTENSIONS`. */
export default class WebFixtureExtensionProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(WebExtensions, () => new FixtureWebExtensions())
    this.app.container.singleton(AdminExtensions, () => new FixtureAdminExtensions())
  }
}
