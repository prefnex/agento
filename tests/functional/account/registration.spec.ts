import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import Conversation from '#models/conversation'
import DeviceService from '#services/account/device_service'
import ActivityLog from '#models/activity_log'
import RegistrationSettingsService from '#services/settings/registration_settings_service'

/**
 * The `locale` cookie is a plain, unencoded cookie, so it is written to the
 * request cookie jar directly (the test client's `cookie()` helper signs
 * values, which the server would rightly ignore).
 */
function withRawLocaleCookie<
  T extends { cookiesJar: Record<string, { name: string; value: unknown }> },
>(request: T, value: string): T {
  request.cookiesJar['locale'] = { name: 'locale', value }
  return request
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Registration availability (K014)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('empty instance: sign-up renders and pages report registrationOpen true', async ({
    assert,
    client,
  }) => {
    const signup = await client.get('/signup').withInertia()
    signup.assertStatus(200)
    signup.assertInertiaComponent('auth/signup')

    const login = await client.get('/login').withInertia()
    login.assertStatus(200)
    assert.isTrue(login.inertiaProps.registrationOpen)

    const home = await client.get('/').withInertia()
    home.assertStatus(200)
    assert.isTrue(home.inertiaProps.registrationOpen)
  })

  test('AC3: after the first user, GET /signup redirects to login and POST /signup is rejected', async ({
    assert,
    client,
  }) => {
    await User.create({
      fullName: 'Instance Admin',
      email: 'admin-closed@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })

    const getSignup = await client.get('/signup').redirects(0)
    getSignup.assertStatus(302)
    getSignup.assertHeader('location', '/login')
    getSignup.assertFlashMessage('error', 'Registration is currently closed.')

    const postSignup = await client
      .post('/signup')
      .form({
        fullName: 'Blocked User',
        email: 'blocked@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)
    postSignup.assertStatus(302)
    postSignup.assertHeader('location', '/login')
    postSignup.assertFlashMessage('error', 'Registration is currently closed.')
    assert.isNull(await User.query().where('email', 'blocked@test.local').first())

    const login = await client.get('/login').withInertia()
    login.assertStatus(200)
    assert.isFalse(login.inertiaProps.registrationOpen)

    const home = await client.get('/').withInertia()
    home.assertStatus(200)
    assert.isFalse(home.inertiaProps.registrationOpen)
  })

  test('K092: a signed-in visitor gets their session on the landing page, and a guest page sends them to chats', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Signed In Visitor',
      email: 'visitor@test.local',
      password: 'secret-password',
      role: 'user',
    })

    const home = await client
      .get('/')
      .withSession(await authSessionFor(user))
      .withInertia()
    home.assertStatus(200)
    home.assertInertiaComponent('home')
    const shared = home.inertiaProps.user as { email: string } | undefined
    assert.equal(shared?.email, 'visitor@test.local')

    const login = await client
      .get('/login')
      .withSession(await authSessionFor(user))
      .redirects(0)
    login.assertStatus(302)
    login.assertHeader('location', '/chats')
  })

  test('AC4: opening registration lets a second user register as user and logs the setting change', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'admin-open@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })

    const settings = await app.container.make(RegistrationSettingsService)
    await settings.setOpen({ userId: admin.id, via: 'admin' }, true)

    const settingLogs = await ActivityLog.query().where('user_id', admin.id)
    assert.lengthOf(settingLogs, 1)
    assert.equal(settingLogs[0].action, 'settings.registration_updated')
    assert.deepEqual(settingLogs[0].params, { open: true })

    const response = await client
      .post('/signup')
      .form({
        fullName: 'Second User',
        email: 'second-open@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/dashboard')

    const second = await User.findByOrFail('email', 'second-open@test.local')
    assert.equal(second.role, 'user')
    response.assertSession('auth_web', second.id)

    const registerLogs = await ActivityLog.query().where('user_id', second.id)
    assert.isTrue(registerLogs.some((row) => row.action === 'account.registered'))
  })

  test('K038: registration provisions exactly one main conversation for the new user', async ({
    assert,
    client,
  }) => {
    const response = await client
      .post('/signup')
      .form({
        fullName: 'First User',
        email: 'first-main@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const user = await User.findByOrFail('email', 'first-main@test.local')
    const conversations = await Conversation.query().where('user_id', user.id)
    assert.lengthOf(conversations, 1)
    assert.equal(conversations[0].kind, 'main')
    assert.isNull(conversations[0].channelIdentityId)
    assert.isNull(conversations[0].lastMessageAt)
  })

  test('AC4: closing registration again blocks a third sign-up', async ({ assert, client }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'admin-reclose@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    await User.create({
      fullName: 'Second User',
      email: 'second-reclose@test.local',
      password: 'secret-password',
    })

    const settings = await app.container.make(RegistrationSettingsService)
    await settings.setOpen({ userId: admin.id, via: 'admin' }, true)
    await settings.setOpen({ userId: admin.id, via: 'admin' }, false)

    const response = await client
      .post('/signup')
      .form({
        fullName: 'Third User',
        email: 'third-blocked@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/login')
    response.assertFlashMessage('error', 'Registration is currently closed.')
    assert.isNull(await User.query().where('email', 'third-blocked@test.local').first())
  })

  test('AC5: user.locale wins over the locale cookie and Accept-Language', async ({
    assert,
    client,
  }) => {
    const arabicUser = await User.create({
      fullName: 'Arabic Account',
      email: 'arabic-account@test.local',
      password: 'secret-password',
      locale: 'ar',
    })

    for (const url of ['/', '/dashboard']) {
      const page = await withRawLocaleCookie(
        client
          .get(url)
          .header('Accept-Language', 'en-US')
          .withSession(await authSessionFor(arabicUser)),
        'en'
      )
      page.assertStatus(200)
      assert.include(page.text(), '<html lang="ar" dir="rtl"', url)
    }

    const englishUser = await User.create({
      fullName: 'English Account',
      email: 'english-account@test.local',
      password: 'secret-password',
      locale: 'en',
    })

    const englishPage = await withRawLocaleCookie(
      client
        .get('/')
        .header('Accept-Language', 'ar')
        .withSession(await authSessionFor(englishUser)),
      'ar'
    )
    englishPage.assertStatus(200)
    assert.include(englishPage.text(), '<html lang="en" dir="ltr"')
  })

  test('AC6: a suspended user cannot sign in', async ({ client, assert }) => {
    const user = await User.create({
      fullName: 'Suspended User',
      email: 'suspended-login@test.local',
      password: 'secret-password',
      status: 'suspended',
    })

    const response = await client
      .post('/login')
      .form({ email: 'suspended-login@test.local', password: 'secret-password' })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/login')
    response.assertFlashMessage('error', 'This account has been suspended.')
    response.assertSessionMissing('auth_web')
    const saved = await User.findByOrFail('email', 'suspended-login@test.local')
    assert.equal(saved.id, user.id)
  })
})
