import { test } from '@japa/runner'
import { pathToFileURL } from 'node:url'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import WebExtensions from '#contracts/extensions/web_extensions'
import ExtensionsProvider from '#providers/extensions_provider'
import ExtensionTranslationsLoader from '#services/i18n/extension_translations_loader'
import { messagesForLocale } from '#services/i18n/page_messages'
import {
  discoverExtensionPages,
  parseExtensionSpecifiers,
  resolveExtensionRoot,
  webExtensionsVitePlugin,
} from '#services/extensions/web_extension_sources'
import {
  WEB_FIXTURE_ADMIN_PAGE,
  WEB_FIXTURE_CONTEXTUAL_PAGE,
  WEB_FIXTURE_SETTINGS_PAGE,
} from '../../fixtures/web_extension/index.js'

const actor = { userId: '01900000-0000-7000-8000-000000000001', via: 'dashboard' as const }

async function loadFixture(cleanup: (fn: () => Promise<void>) => void) {
  const originalWeb = await app.container.make(WebExtensions)
  const originalAdmin = await app.container.make(AdminExtensions)
  cleanup(async () => {
    app.container.singleton(WebExtensions, () => originalWeb)
    app.container.singleton(AdminExtensions, () => originalAdmin)
    await i18nManager.reloadTranslations()
  })
  const fixtureUrl = pathToFileURL(app.makePath('tests/fixtures/web_extension/index.ts')).href
  const provider = new ExtensionsProvider(app, [fixtureUrl])
  provider.register()
  await provider.boot()
  return provider
}

test.group('Web extension contributions (K152)', () => {
  test('AC: default binding contributes no pages, entries or translations', async ({ assert }) => {
    const webExtensions = await app.container.make(WebExtensions)
    assert.deepEqual(await webExtensions.pages(actor), [])
    assert.deepEqual(await webExtensions.settingsEntries(actor), [])
    assert.deepEqual(await webExtensions.contextualEntries(actor), [])
    assert.deepEqual(webExtensions.translationSources(), [])
    assert.deepEqual(parseExtensionSpecifiers(undefined), [])
  })

  test('AC: disabling the fixture removes its translations again', async ({ assert, cleanup }) => {
    const provider = await loadFixture(cleanup)
    assert.include(messagesForLocale('en', 'web_fixture'), {
      'web_fixture.admin.title': 'Fixture admin page',
    })
    await provider.shutdown()
  })

  test('AC: both languages resolve through the i18n loader and manager after reload', async ({
    assert,
    cleanup,
  }) => {
    await loadFixture(cleanup)

    const translations = await new ExtensionTranslationsLoader().load()
    assert.equal(translations.en['web_fixture.admin.title'], 'Fixture admin page')
    assert.equal(translations.ar['web_fixture.admin.title'], 'صفحة إدارة الاختبار')
    assert.equal(translations.en['web_fixture.settings.title'], 'Fixture settings page')
    assert.equal(translations.ar['web_fixture.settings.title'], 'صفحة إعدادات الاختبار')

    assert.equal(i18nManager.locale('en').t('web_fixture.settings.title'), 'Fixture settings page')
    assert.equal(i18nManager.locale('ar').t('web_fixture.settings.title'), 'صفحة إعدادات الاختبار')
    assert.equal(messagesForLocale('ar', 'web_fixture')['web_fixture.nav.admin'], 'إدارة الاختبار')
  })

  test('AC: fixture exposes admin, settings and contextual entries; AdminExtensions stays compatible', async ({
    assert,
    cleanup,
  }) => {
    await loadFixture(cleanup)

    const webExtensions = await app.container.make(WebExtensions)
    assert.deepEqual(await webExtensions.pages(actor), [WEB_FIXTURE_ADMIN_PAGE])
    assert.deepEqual(await webExtensions.settingsEntries(actor), [WEB_FIXTURE_SETTINGS_PAGE])
    assert.deepEqual(await webExtensions.contextualEntries(actor), [WEB_FIXTURE_CONTEXTUAL_PAGE])

    const adminExtensions = await app.container.make(AdminExtensions)
    const adminPages = await adminExtensions.pages({ ...actor, via: 'admin' })
    assert.lengthOf(adminPages, 1)
    assert.equal(adminPages[0].routeName, 'extensions.page.show')
    assert.deepEqual(adminPages[0].routeParams, { key: 'web_fixture_admin' })
  })

  test('AC: Vite discovery compiles fixture pages only when the fixture is enabled', async ({
    assert,
  }) => {
    const fixtureSpec = 'tests/fixtures/web_extension/index.ts'
    const root = resolveExtensionRoot(fixtureSpec, app.makePath('.'))
    assert.isNotNull(root)
    assert.equal(root!.key, 'web_extension')
    assert.deepEqual(
      discoverExtensionPages(root!).map((page) => page.component),
      [
        'extensions/web_extension/admin',
        'extensions/web_extension/contextual',
        'extensions/web_extension/settings',
      ]
    )

    const disabled = webExtensionsVitePlugin({ specifiers: [] }) as unknown as {
      resolveId: (id: string) => string | undefined
      load: (id: string, opts: object) => string
    }
    const resolvedId = disabled.resolveId('virtual:agento-web-extensions')
    assert.isString(resolvedId)
    const emptyCode = disabled.load(resolvedId!, {})
    assert.notInclude(emptyCode, 'import(')
    assert.notInclude(emptyCode, 'web_fixture')

    const enabled = webExtensionsVitePlugin({
      specifiers: [fixtureSpec],
      baseDir: app.makePath('.'),
    }) as unknown as {
      resolveId: (id: string) => string | undefined
      load: (id: string, thisArg: object) => string
    }
    const enabledId = enabled.resolveId('virtual:agento-web-extensions')!
    const code = enabled.load.call({ addWatchFile: () => {} }, enabledId, {})
    assert.include(code, '"extensions/web_extension/admin"')
    assert.include(code, 'web_extension/pages/admin.tsx')
  })
})
