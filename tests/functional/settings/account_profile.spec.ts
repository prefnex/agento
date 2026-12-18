import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import ActivityLog from '#models/activity_log'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Account settings profile (K017)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: signed-in user updates fullName, locale and timezone, then renders Arabic RTL', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Profile User',
      email: 'profile-user@test.local',
      password: 'secret-password',
      locale: 'en',
      timezone: 'UTC',
    })

    const page = await client
      .get('/settings/account')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'account')
    assert.include(page.inertiaProps.settingsData.account.timezones, 'Africa/Cairo')
    assert.include(page.inertiaProps.settingsData.account.timezones, 'UTC')

    const response = await client
      .patch('/settings/account')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/account')
      .form({
        fullName: 'Updated Name',
        locale: 'ar',
        timezone: 'Africa/Cairo',
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/settings/account')

    await user.refresh()
    assert.equal(user.fullName, 'Updated Name')
    assert.equal(user.locale, 'ar')
    assert.equal(user.timezone, 'Africa/Cairo')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.profile_updated')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'user')
    assert.equal(logs[0].result, 'success')

    const rendered = await client.get('/settings/account').withSession(await authSessionFor(user))
    rendered.assertStatus(200)
    assert.include(rendered.text(), '<html lang="ar" dir="rtl"')
  })

  test('AC2: unauthenticated user is redirected to /login', async ({ client }) => {
    const page = await client.get('/settings/account').redirects(0)
    page.assertStatus(302)
    page.assertHeader('location', '/login')

    const update = await client
      .patch('/settings/account')
      .form({ fullName: 'Guest Name', locale: 'ar', timezone: 'Africa/Cairo' })
      .withCsrfToken()
      .redirects(0)
    update.assertStatus(302)
    update.assertHeader('location', '/login')
  })

  test('AC2: suspended user receives 403 on GET and PATCH /settings/account', async ({
    assert,
    client,
  }) => {
    const suspended = await User.create({
      fullName: 'Suspended User',
      email: 'suspended-profile@test.local',
      password: 'secret-password',
      status: 'suspended',
    })

    const page = await client
      .get('/settings/account')
      .withSession(await authSessionFor(suspended))
      .withInertia()
    page.assertStatus(403)
    page.assertInertiaComponent('errors/forbidden')

    const update = await client
      .patch('/settings/account')
      .withSession(await authSessionFor(suspended))
      .form({ fullName: 'Suspended Name', locale: 'ar', timezone: 'Africa/Cairo' })
      .withCsrfToken()
      .redirects(0)
    update.assertStatus(403)

    await suspended.refresh()
    assert.equal(suspended.fullName, 'Suspended User')
  })
})
