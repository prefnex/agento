import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Overlay Tester',
    email,
    password: 'secret-password',
  })
}

/**
 * K020 (ACC-08): instance admins must complete 2FA setup before the
 * funnel lets them through, so admin fixtures enable it here.
 */
async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'Overlay Admin',
    email,
    password: 'secret-password',
    role: 'instance_admin',
  })
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: admin.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
  return admin
}

test.group('Global settings overlay (K031)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC2: deep link to /settings/security renders the dashboard with the overlay open at security', async ({
    assert,
    client,
  }) => {
    const user = await createUser('overlay-deep-link@test.local')

    const page = await client
      .get('/settings/security')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'security')
    assert.isFalse(page.inertiaProps.settingsData.security.twoFactorEnabled)
    assert.isArray(page.inertiaProps.settingsData.security.devices)
  })

  test('AC1: the plain dashboard carries no settings section', async ({ assert, client }) => {
    const user = await createUser('overlay-plain-dashboard@test.local')

    const page = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('chats/index')
    assert.isUndefined(page.inertiaProps.settingsSection)
    // K033: the plain dashboard carries every section's data in shared
    // props so the overlay can open in place with no visit.
    assert.include(page.inertiaProps.settingsData.account.timezones, 'UTC')
    assert.isArray(page.inertiaProps.settingsData.security.devices)
    assert.equal(page.inertiaProps.settingsData.assistant.profile.assistantName, 'Assistant')
    assert.property(page.inertiaProps.settingsData.appearance, 'appearance')
    // K033-R3 (live i18n defect): the shared `messages` prop must carry the
    // settings + auth namespaces so panels opened in place localize on
    // pages whose controller only merges its own namespace. Pre-fix this
    // failed: share sent `common` only, so `settings.title` was absent.
    assert.equal(page.inertiaProps.messages['settings.title'], 'Settings')
    assert.equal(page.inertiaProps.messages['settings.nav.account'], 'Account')
    assert.equal(page.inertiaProps.messages['auth.reauth.title'], 'Confirm your password')
  })

  test('K033 AC1/AC5: GET /admin/instance carries full settingsData in shared props', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('overlay-admin-data@test.local')

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/instance')
    assert.isUndefined(page.inertiaProps.settingsSection)
    assert.include(page.inertiaProps.settingsData.account.timezones, 'Africa/Cairo')
    assert.isArray(page.inertiaProps.settingsData.security.passkeys)
    assert.isArray(page.inertiaProps.settingsData.assistant.personalityPresets)
    assert.property(page.inertiaProps.settingsData.appearance, 'allow')
    // K033-R3: same namespaces on admin pages, whose controller merges
    // only `admin` into pageMessages.
    assert.equal(page.inertiaProps.messages['settings.title'], 'Settings')
    assert.equal(page.inertiaProps.messages['settings.nav.account'], 'Account')
    assert.equal(page.inertiaProps.messages['auth.reauth.title'], 'Confirm your password')
  })

  test('K033 AC3: appearance PATCH opened from the admin host page redirects back to that host page with refreshed settingsData', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('overlay-admin-appearance@test.local')
    const session = await authSessionFor(admin)

    // K033-R1: the overlay never rewrites the URL, so the document URL
    // (and thus the form's Referer) is still the host page the user was
    // on — `/admin/instance` here — and `redirect().back()` lands there.
    const response = await client
      .patch('/settings/appearance')
      .withSession(session)
      .header('referer', '/admin/instance')
      .json({ themeMode: 'dark', themeAccent: 'teal' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/admin/instance')

    const page = await client.get('/admin/instance').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/instance')
    assert.equal(page.inertiaProps.settingsData.appearance.appearance.accent, 'teal')
    assert.equal(page.inertiaProps.settingsData.appearance.appearance.mode, 'dark')
  })

  test('AC4: saving appearance redirects back to the settings route and reopens the overlay at appearance', async ({
    assert,
    client,
  }) => {
    const user = await createUser('overlay-appearance-save@test.local')
    const session = await authSessionFor(user)

    const response = await client
      .patch('/settings/appearance')
      .withSession(session)
      .header('referer', '/settings/appearance')
      .json({ themeMode: 'dark', themeAccent: 'teal' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/settings/appearance')

    const page = await client.get('/settings/appearance').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'appearance')
    assert.equal(page.inertiaProps.settingsData.appearance.appearance.accent, 'teal')
    assert.equal(page.inertiaProps.settingsData.appearance.appearance.mode, 'dark')
  })

  test('AC3: logout POST lands on /login', async ({ client }) => {
    const user = await createUser('overlay-logout@test.local')
    const session = await authSessionFor(user)

    const logout = await client.post('/logout').withSession(session).withCsrfToken().redirects(0)
    logout.assertStatus(302)
    logout.assertHeader('location', '/login')
  })
})
