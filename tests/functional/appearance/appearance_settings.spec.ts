import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import UserPreference from '#models/user_preference'
import ActivityLog from '#models/activity_log'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import ThemeService from '#services/appearance/theme_service'
import PersonalizationService from '#services/personalization/personalization_service'
import { serializeAvatarPreset } from '#theme/avatar_parts'
import { accentNames, presetNames } from '#theme/defaults'
import { TOTP } from 'otpauth'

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

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Appearance Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
    ...overrides,
  })
}

function withRawThemeCookie<
  T extends { cookiesJar: Record<string, { name: string; value: unknown }> },
>(request: T, value: string): T {
  request.cookiesJar['app_theme'] = { name: 'app_theme', value }
  return request
}

test.group('Appearance settings & admin theme (K026)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC5: guest renders the admin default with cookie mode on the SSR html', async ({
    assert,
    client,
  }) => {
    const themes = await app.container.make(ThemeService)
    const admin = await createUser('guest-admin@test.local', { role: 'instance_admin' })
    await themes.saveInstanceTheme(
      { userId: admin.id, via: 'admin' },
      {
        default: { accent: 'violet', preset: 'round', glass: 'on', mode: 'system' },
        custom: null,
        customAccent: null,
        allow: {
          userChoice: true,
          accents: [...accentNames, 'from_avatar'],
          presets: [...presetNames],
        },
      }
    )

    const plain = await client.get('/')
    plain.assertStatus(200)
    assert.include(plain.text(), 'data-accent="violet"')
    assert.include(plain.text(), 'data-mode="system"')
    assert.include(plain.text(), '--radius-density:1.5')

    const darkCookie = await withRawThemeCookie(client.get('/'), 'dark')
    const dark = await darkCookie
    dark.assertStatus(200)
    assert.include(dark.text(), 'data-mode="dark"')
    assert.include(dark.text(), 'data-accent="violet"')
  })

  test('AC4: signed-in preferences persist in user_preferences across sessions and render on SSR', async ({
    assert,
    client,
  }) => {
    const user = await createUser('persist-user@test.local')

    const page = await client
      .get('/settings/appearance')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'appearance')
    assert.equal(page.inertiaProps.settingsData.appearance.appearance.accent, null)
    assert.equal(page.inertiaProps.settingsData.appearance.allow.userChoice, true)

    const response = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(user))
      .json({
        themeMode: 'dark',
        themeAccent: 'teal',
        themePreset: 'compact',
        reduceTransparency: true,
        reduceMotion: true,
      })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const row = await UserPreference.findByOrFail('userId', user.id)
    assert.equal(row.themeMode, 'dark')
    assert.equal(row.themeAccent, 'teal')
    assert.equal(row.themePreset, 'compact')
    assert.isTrue(row.reduceTransparency)
    assert.isTrue(row.reduceMotion)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.appearance_updated')
    assert.lengthOf(logs, 1)

    // A fresh session (another device) sees the same stored choice...
    const secondDevice = await client
      .get('/settings/appearance')
      .withSession(await authSessionFor(user))
      .withInertia()
    secondDevice.assertStatus(200)
    assert.equal(secondDevice.inertiaProps.settingsData.appearance.appearance.accent, 'teal')
    assert.equal(secondDevice.inertiaProps.settingsData.appearance.appearance.preset, 'compact')
    assert.isTrue(secondDevice.inertiaProps.settingsData.appearance.appearance.reduceTransparency)

    // ...and the SSR html carries it on first paint.
    const home = await client.get('/').withSession(await authSessionFor(user))
    home.assertStatus(200)
    assert.include(home.text(), 'data-accent="teal"')
    assert.include(home.text(), 'data-mode="dark"')
    assert.include(home.text(), 'data-glass="reduced"')
    assert.include(home.text(), 'data-motion="reduced"')
  })

  test('AC2: PATCH is clamped to the live allow lists while accessibility switches still save when locked', async ({
    assert,
    client,
  }) => {
    const themes = await app.container.make(ThemeService)
    const admin = await createUser('clamp-http-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('clamp-http-user@test.local')

    await themes.saveInstanceTheme(
      { userId: admin.id, via: 'admin' },
      {
        default: { accent: 'blue', preset: 'soft', glass: 'on', mode: 'system' },
        custom: null,
        customAccent: null,
        allow: { userChoice: true, accents: ['blue', 'teal'], presets: ['soft'] },
      }
    )

    const rejected = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(user))
      .json({ themeAccent: 'pink', themePreset: 'sharp' })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)
    assert.isNull(await UserPreference.findBy('userId', user.id))

    await themes.saveInstanceTheme(
      { userId: admin.id, via: 'admin' },
      {
        default: { accent: 'blue', preset: 'soft', glass: 'on', mode: 'system' },
        custom: null,
        customAccent: null,
        allow: {
          userChoice: false,
          accents: [...accentNames, 'from_avatar'],
          presets: [...presetNames],
        },
      }
    )

    const lockedAccent = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(user))
      .json({ themeAccent: 'teal' })
      .withCsrfToken()
      .redirects(0)
    lockedAccent.assertStatus(302)
    assert.isNull(await UserPreference.findBy('userId', user.id))

    const lockedMotion = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(user))
      .json({ reduceTransparency: true, reduceMotion: true })
      .withCsrfToken()
      .redirects(0)
    lockedMotion.assertStatus(302)

    const row = await UserPreference.findByOrFail('userId', user.id)
    assert.isNull(row.themeAccent)
    assert.isTrue(row.reduceTransparency)
    assert.isTrue(row.reduceMotion)

    const resolved = await themes.resolve({ userId: user.id })
    assert.equal(resolved.attributes['data-accent'], 'blue')
    assert.equal(resolved.attributes['data-glass'], 'reduced')
    assert.equal(resolved.attributes['data-motion'], 'reduced')
  })

  test('AC4: from_avatar persists and renders the avatar brand on SSR', async ({
    assert,
    client,
  }) => {
    const user = await createUser('avatar-http-user@test.local')

    const personalization = await app.container.make(PersonalizationService)
    await personalization.updateProfile(
      { userId: user.id, via: 'dashboard' },
      {
        avatarPreset: serializeAvatarPreset({
          shape: 'blob',
          eyes: 'dots',
          mouth: 'smile',
          accessory: 'none',
          color: 'sky',
        }),
      }
    )

    const response = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(user))
      .json({ themeAccent: 'from_avatar' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const row = await UserPreference.findByOrFail('userId', user.id)
    assert.equal(row.themeAccent, 'from_avatar')

    const home = await client.get('/').withSession(await authSessionFor(user))
    home.assertStatus(200)
    assert.include(home.text(), 'data-accent="custom"')
    assert.include(home.text(), '--brand-light:')
    assert.isFalse(home.text().includes('data-accent="blue"'))
  })

  test('AC1/AC3: admin saves the instance theme over HTTP with a log; unreadable custom accents are rejected', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('admin-http@test.local', { role: 'instance_admin' })
    await enableTwoFactor(admin)

    const page = await client
      .get('/admin/appearance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/appearance')
    assert.equal(page.inertiaProps.theme.default.accent, 'blue')

    const saved = await client
      .patch('/admin/appearance')
      .withSession(await authSessionFor(admin))
      .json({
        default: { accent: 'custom', preset: 'compact', glass: 'on', mode: 'dark' },
        custom: { radius: 0.5, density: 'compact', font: 'readex' },
        customAccent: { light: '#0a66d9', dark: '#4c9bff' },
        allow: {
          userChoice: true,
          accents: ['blue', 'violet', 'from_avatar'],
          presets: ['soft', 'compact'],
        },
      })
      .withCsrfToken()
      .redirects(0)
    saved.assertStatus(302)

    const logs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.theme_updated')
    assert.lengthOf(logs, 1)

    const home = await client.get('/')
    home.assertStatus(200)
    assert.include(home.text(), 'data-accent="custom"')
    assert.include(home.text(), '--brand-light:#0a66d9')
    assert.include(home.text(), '--radius-density:0.5')

    const rejected = await client
      .patch('/admin/appearance')
      .withSession(await authSessionFor(admin))
      .json({
        default: { accent: 'custom', preset: 'soft', glass: 'on', mode: 'system' },
        custom: null,
        customAccent: { light: '#ffffff', dark: '#0b0b0c' },
        allow: {
          userChoice: true,
          accents: [...accentNames, 'from_avatar'],
          presets: [...presetNames],
        },
      })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)

    const flashError = rejected.flashMessage('error') as unknown as string
    assert.exists(flashError)
    assert.include(flashError, 'too light for light mode')
    assert.include(flashError, 'too dark for dark mode')
    assert.isFalse(flashError.includes('too_light_in_light_mode'))
    assert.isFalse(flashError.includes('too_dark_in_dark_mode'))

    const after = await client
      .get('/admin/appearance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    after.assertStatus(200)
    assert.equal(after.inertiaProps.theme.default.accent, 'custom')
    assert.equal(after.inertiaProps.theme.customAccent.light, '#0a66d9')
  })

  test('AC1: non-admin receives 403 on admin appearance; suspended user receives 403 on user appearance', async ({
    assert,
    client,
  }) => {
    const regular = await createUser('appearance-regular@test.local')
    const page = await client
      .get('/admin/appearance')
      .withSession(await authSessionFor(regular))
      .withInertia()
    page.assertStatus(403)

    const update = await client
      .patch('/admin/appearance')
      .withSession(await authSessionFor(regular))
      .json({
        default: { accent: 'pink', preset: 'soft', glass: 'on', mode: 'system' },
        custom: null,
        customAccent: null,
        allow: { userChoice: true, accents: ['pink'], presets: ['soft'] },
      })
      .withCsrfToken()
      .redirects(0)
    update.assertStatus(403)

    const suspended = await createUser('appearance-suspended@test.local', {
      status: 'suspended',
    })
    const ownPage = await client
      .get('/settings/appearance')
      .withSession(await authSessionFor(suspended))
      .withInertia()
    ownPage.assertStatus(403)

    const ownUpdate = await client
      .patch('/settings/appearance')
      .withSession(await authSessionFor(suspended))
      .json({ themeAccent: 'teal' })
      .withCsrfToken()
      .redirects(0)
    ownUpdate.assertStatus(403)
    assert.isNull(await UserPreference.findBy('userId', suspended.id))
  })

  test('AC4: unauthenticated user is redirected to /login on user appearance', async ({
    client,
  }) => {
    const page = await client.get('/settings/appearance').redirects(0)
    page.assertStatus(302)
    page.assertHeader('location', '/login')
  })

  test('K053-R7: quiet hours persist via the appearance endpoint and surface in page props', async ({
    assert,
    client,
  }) => {
    const user = await createUser('quiet-hours@test.local')
    const session = await authSessionFor(user)

    const before = await client.get('/settings/appearance').withSession(session).withInertia()
    before.assertStatus(200)
    assert.isNull(before.inertiaProps.settingsData.appearance.appearance.quietStart)
    assert.isNull(before.inertiaProps.settingsData.appearance.appearance.quietEnd)

    const response = await client
      .patch('/settings/appearance')
      .withSession(session)
      .json({ quietStart: '22:30', quietEnd: '06:45' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const row = await UserPreference.findByOrFail('userId', user.id)
    assert.equal(row.quietStart?.slice(0, 5), '22:30')
    assert.equal(row.quietEnd?.slice(0, 5), '06:45')

    const after = await client.get('/settings/appearance').withSession(session).withInertia()
    after.assertStatus(200)
    assert.equal(after.inertiaProps.settingsData.appearance.appearance.quietStart, '22:30')
    assert.equal(after.inertiaProps.settingsData.appearance.appearance.quietEnd, '06:45')
  })
})
