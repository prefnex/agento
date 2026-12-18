import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import DeviceService from '#services/account/device_service'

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
    assert.isFalse(page.inertiaProps.twoFactorEnabled)
    assert.isArray(page.inertiaProps.devices)
  })

  test('AC1: the plain dashboard carries no settings section', async ({ assert, client }) => {
    const user = await createUser('overlay-plain-dashboard@test.local')

    const page = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.isUndefined(page.inertiaProps.settingsSection)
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
    assert.equal(page.inertiaProps.appearance.accent, 'teal')
    assert.equal(page.inertiaProps.appearance.mode, 'dark')
  })

  test('AC3: logout POST lands on /login', async ({ client }) => {
    const user = await createUser('overlay-logout@test.local')
    const session = await authSessionFor(user)

    const logout = await client.post('/logout').withSession(session).withCsrfToken().redirects(0)
    logout.assertStatus(302)
    logout.assertHeader('location', '/login')
  })
})
