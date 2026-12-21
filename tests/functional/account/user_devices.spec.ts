import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import UserDevice from '#models/user_device'
import DeviceService from '#services/account/device_service'

const PASSWORD = 'secret-password'
const PASSWORD_CHANGED_MESSAGE = 'Your password has been changed.'
const REAUTH_REQUIRED_MESSAGE = 'Please confirm your password to continue.'
const CHROME_WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Devices User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

async function revokedAtOf(deviceId: string): Promise<DateTime | null> {
  const device = await UserDevice.findOrFail(deviceId)
  return device.revokedAt
}

async function registerDevice(user: User): Promise<string> {
  const devices = await app.container.make(DeviceService)
  return devices.registerSignIn(user.id, { userAgent: CHROME_WINDOWS_UA, ip: null })
}

test.group('User devices over HTTP (K022)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: password sign-in creates a device row and stores deviceId in the session', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('login-device@test.local')

    const response = await client
      .post('/login')
      .header('user-agent', CHROME_WINDOWS_UA)
      .form({ email: user.email, password: PASSWORD })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/dashboard')

    const deviceId = response.session('deviceId') as string
    assert.isString(deviceId)
    const device = await UserDevice.findOrFail(deviceId)
    assert.equal(device.userId, user.id)
    assert.equal(device.deviceLabel, 'Chrome · Windows')
    assert.isNull(device.revokedAt)

    const dashboard = await client
      .get('/dashboard')
      .withSession({ auth_web: user.id, deviceId })
      .withInertia()
    dashboard.assertStatus(200)
    dashboard.assertInertiaComponent('chats/index')
  })

  test('AC5: the security page lists devices with isCurrent and the DB-IP attribution', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('security-devices@test.local')
    const currentId = await registerDevice(user)
    const otherId = await registerDevice(user)

    const page = await client
      .get('/settings/security')
      .withSession({
        auth_web: user.id,
        deviceId: currentId,
        reauthenticatedAt: Date.now(),
      })
      .withInertia()

    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'security')

    const devices = page.inertiaProps.settingsData.security.devices as Array<{
      id: string
      isCurrent: boolean
    }>
    assert.lengthOf(devices, 2)
    const current = devices.find((device) => device.id === currentId)
    assert.exists(current)
    assert.isTrue(current!.isCurrent)
    assert.isFalse(devices.find((device) => device.id === otherId)!.isCurrent)

    const messages = page.inertiaProps.pageMessages as Record<string, string>
    assert.equal(messages['settings.security.devices.attribution'], 'IP Geolocation by DB-IP')
  })

  test("AC2: deleting another user's device returns 404", async ({ assert, client }) => {
    const owner = await makeUser('device-owner-http@test.local')
    const attacker = await makeUser('device-attacker@test.local')
    const victimDeviceId = await registerDevice(owner)
    const attackerDeviceId = await registerDevice(attacker)

    const response = await client
      .delete(`/settings/security/devices/${victimDeviceId}`)
      .withSession({
        auth_web: attacker.id,
        deviceId: attackerDeviceId,
        reauthenticatedAt: Date.now(),
      })
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(404)
    assert.isNull(await revokedAtOf(victimDeviceId))
  })

  test('AC2: revoke-others keeps the current device signed in', async ({ assert, client }) => {
    const user = await makeUser('revoke-others@test.local')
    const currentId = await registerDevice(user)
    const otherId = await registerDevice(user)
    const thirdId = await registerDevice(user)

    const response = await client
      .post('/settings/security/devices/revoke-others')
      .withSession({
        auth_web: user.id,
        deviceId: currentId,
        reauthenticatedAt: Date.now(),
      })
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    assert.isNotNull(await revokedAtOf(otherId))
    assert.isNotNull(await revokedAtOf(thirdId))
    assert.isNull(await revokedAtOf(currentId))

    const dashboard = await client
      .get('/dashboard')
      .withSession({ auth_web: user.id, deviceId: currentId })
      .withInertia()
    dashboard.assertStatus(200)
  })

  test('AC2: a revoked device is sent back to sign in on its next request', async ({ client }) => {
    const user = await makeUser('revoked-next-request@test.local')
    const currentId = await registerDevice(user)
    const otherId = await registerDevice(user)

    const signOut = await client
      .delete(`/settings/security/devices/${otherId}`)
      .withSession({
        auth_web: user.id,
        deviceId: currentId,
        reauthenticatedAt: Date.now(),
      })
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    signOut.assertStatus(302)

    const next = await client
      .get('/dashboard')
      .withSession({ auth_web: user.id, deviceId: otherId })
      .redirects(0)
    next.assertStatus(302)
    next.assertHeader('location', '/login')
  })

  test('AC2: a legacy session without a deviceId is sent back to sign in', async ({ client }) => {
    const user = await makeUser('legacy-session@test.local')

    const response = await client.get('/dashboard').withSession({ auth_web: user.id }).redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/login')
  })

  test('AC3: password change revokes other devices and keeps the current session alive', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('pw-change-http@test.local')
    const currentId = await registerDevice(user)
    const otherId = await registerDevice(user)

    const response = await client
      .post('/settings/security/password')
      .withSession({
        auth_web: user.id,
        deviceId: currentId,
        reauthenticatedAt: Date.now(),
      })
      .header('referer', '/settings/security')
      .form({
        currentPassword: PASSWORD,
        password: 'new-secret-password',
        passwordConfirmation: 'new-secret-password',
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertFlashMessage('success', PASSWORD_CHANGED_MESSAGE)
    assert.isNotNull(await revokedAtOf(otherId))
    assert.isNull(await revokedAtOf(currentId))

    const dashboard = await client
      .get('/dashboard')
      .withSession({ auth_web: user.id, deviceId: currentId })
      .withInertia()
    dashboard.assertStatus(200)
    dashboard.assertInertiaComponent('chats/index')
  })

  test('AC2: device sign-out requires a fresh re-authentication window', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('stale-device-reauth@test.local')
    const currentId = await registerDevice(user)
    const otherId = await registerDevice(user)
    const staleSession = {
      auth_web: user.id,
      deviceId: currentId,
      reauthenticatedAt: Date.now() - 16 * 60 * 1000,
    }

    const refused = await client
      .delete(`/settings/security/devices/${otherId}`)
      .withSession(staleSession)
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    refused.assertStatus(302)
    refused.assertHeader('location', '/settings/security')
    refused.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    assert.isNull(await revokedAtOf(otherId))

    const refusedOthers = await client
      .post('/settings/security/devices/revoke-others')
      .withSession(staleSession)
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    refusedOthers.assertStatus(302)
    refusedOthers.assertHeader('location', '/settings/security')
    refusedOthers.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    assert.isNull(await revokedAtOf(otherId))
    assert.isNull(await revokedAtOf(currentId))
  })

  test('AC4: logout revokes the current device and the old session is sent to sign in', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('logout-http@test.local')

    const login = await client
      .post('/login')
      .form({ email: user.email, password: PASSWORD })
      .withCsrfToken()
      .redirects(0)
    login.assertStatus(302)

    const deviceId = login.session('deviceId') as string
    assert.isString(deviceId)
    const session = { auth_web: user.id, deviceId }

    const logout = await client.post('/logout').withSession(session).withCsrfToken().redirects(0)
    logout.assertStatus(302)
    assert.isNotNull(await revokedAtOf(deviceId))

    const next = await client.get('/dashboard').withSession(session).redirects(0)
    next.assertStatus(302)
    next.assertHeader('location', '/login')
  })
})
