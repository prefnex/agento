import { test } from '@japa/runner'
import { pathToFileURL } from 'node:url'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import WebExtensions from '#contracts/extensions/web_extensions'
import ExtensionsProvider from '#providers/extensions_provider'

async function enableTwoFactor(user: User): Promise<void> {
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

async function authSessionFor(user: User) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

test.group('Extension pages deep links (K152)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  async function bindFixture() {
    const originalWeb = await app.container.make(WebExtensions)
    const originalAdmin = await app.container.make(AdminExtensions)
    const restore = async () => {
      app.container.singleton(WebExtensions, () => originalWeb)
      app.container.singleton(AdminExtensions, () => originalAdmin)
      await i18nManager.reloadTranslations()
    }
    const fixtureUrl = pathToFileURL(app.makePath('tests/fixtures/web_extension/index.ts')).href
    const provider = new ExtensionsProvider(app, [fixtureUrl])
    provider.register()
    await provider.boot()
    return {
      shutdown: async () => {
        await provider.shutdown()
        await restore()
      },
    }
  }

  test('AC: unauthorized deep link to an admin extension page is refused server-side', async ({
    client,
  }) => {
    const provider = await bindFixture()
    try {
      const regular = await User.create({
        fullName: 'Regular Extension User',
        email: 'ext-regular@test.local',
        password: 'secret-password',
        role: 'user',
        emailVerifiedAt: DateTime.now(),
        status: 'active',
      })
      await enableTwoFactor(regular)

      const refused = await client
        .get('/extensions/web_fixture_admin')
        .withSession(await authSessionFor(regular))
        .withInertia()
      refused.assertStatus(404)

      const settings = await client
        .get('/extensions/web_fixture_settings')
        .withSession(await authSessionFor(regular))
        .withInertia()
      settings.assertStatus(200)
      settings.assertInertiaComponent('extensions/web_extension/settings')
      settings.assertInertiaProps({
        pageMessages: { 'web_fixture.settings.title': 'Fixture settings page' },
      })
    } finally {
      await provider.shutdown()
    }
  })

  test('AC: instance admin deep link renders the admin page with localized messages in both languages', async ({
    assert,
    client,
  }) => {
    const provider = await bindFixture()
    try {
      for (const [locale, title] of [
        ['en', 'Fixture admin page'],
        ['ar', 'صفحة إدارة الاختبار'],
      ] as const) {
        const admin = await User.create({
          fullName: 'Extension Admin',
          email: `ext-admin-${locale}@test.local`,
          password: 'secret-password',
          role: 'instance_admin',
          emailVerifiedAt: DateTime.now(),
          status: 'active',
          locale,
        })
        await enableTwoFactor(admin)

        const page = await client
          .get('/extensions/web_fixture_admin')
          .withSession(await authSessionFor(admin))
          .withInertia()
        page.assertStatus(200)
        page.assertInertiaComponent('extensions/web_extension/admin')
        const props = page.inertiaProps as { pageMessages: Record<string, string> }
        assert.equal(props.pageMessages['web_fixture.admin.title'], title)
      }
    } finally {
      await provider.shutdown()
    }
  })

  test('AC: without the fixture the deep link does not exist', async ({ client }) => {
    const admin = await User.create({
      fullName: 'No Fixture Admin',
      email: 'ext-admin-none@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const page = await client
      .get('/extensions/web_fixture_admin')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(404)
  })
})
