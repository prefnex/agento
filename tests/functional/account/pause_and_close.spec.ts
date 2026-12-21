import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import User from '#models/user'
import UserDevice from '#models/user_device'
import ActivityLog from '#models/activity_log'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import DeviceService from '#services/account/device_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import TwoFactorService from '#services/account/two_factor_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import env from '#start/env'

const PASSWORD = 'secret-password'
const PAUSED_MESSAGE = 'Assistant paused.'
const RESUMED_MESSAGE = 'Assistant resumed.'
const REAUTH_REQUIRED_MESSAGE = 'Please confirm your password to continue.'
const REOPENED_MESSAGE = 'Welcome back. Your account has been reopened.'
const REOPEN_EXPIRED_MESSAGE = 'This account can no longer be reopened.'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

async function makeUser(email: string, role: 'user' | 'instance_admin' = 'user'): Promise<User> {
  return User.create({
    fullName: 'Lifecycle User',
    email,
    password: PASSWORD,
    role,
    status: 'active',
    emailVerifiedAt: DateTime.now(),
  })
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function freshSessionFor(user: User): Promise<Record<string, string | number>> {
  return authSessionFor(user, { reauthenticatedAt: Date.now() })
}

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

async function configureMail(cleanup: (fn: () => void) => void): Promise<void> {
  const settingsService = await app.container.make(MailSettingsService)
  const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
  cleanup(restoreEnv)
  cleanup(() => settingsService.clearCache())
}

async function waitForQueuedMailJob(userId: string, messageKey: string): Promise<any> {
  const queue = (await app.container.make('queue')) as any
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const jobs = await queue
      .getQueue('outbound')
      .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
    const match = jobs.find(
      (job: any) => job.data?.data?.userId === userId && job.data?.data?.messageKey === messageKey
    )
    if (match) return match
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for queued "${messageKey}" job`)
}

test.group('Assistant pause and account closure (K023)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    const settings = await app.container.make(MailSettingsService)
    settings.clearCache()
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC1: pausing for a duration sets paused/pausedUntil, indefinite leaves it null, manual resume restores active', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('pause-http@test.local')

    const timed = await client
      .post('/settings/account/pause')
      .withSession(await freshSessionFor(user))
      .header('referer', '/settings/account')
      .form({ duration: '24h' })
      .withCsrfToken()
      .redirects(0)
    timed.assertStatus(302)
    timed.assertFlashMessage('success', PAUSED_MESSAGE)

    let fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'paused')
    assert.isNotNull(fresh.pausedUntil)
    assert.approximately(fresh.pausedUntil!.diffNow('hours').hours, 24, 0.05)

    // Paused users still reach the dashboard (ACC-13).
    const dashboard = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    dashboard.assertStatus(200)

    const resumed = await client
      .post('/settings/account/resume')
      .withSession(await freshSessionFor(user))
      .header('referer', '/settings/account')
      .withCsrfToken()
      .redirects(0)
    resumed.assertStatus(302)
    resumed.assertFlashMessage('success', RESUMED_MESSAGE)

    fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'active')
    assert.isNull(fresh.pausedUntil)

    const indefinite = await client
      .post('/settings/account/pause')
      .withSession(await freshSessionFor(user))
      .header('referer', '/settings/account')
      .form({ duration: 'indefinite' })
      .withCsrfToken()
      .redirects(0)
    indefinite.assertStatus(302)

    fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'paused')
    assert.isNull(fresh.pausedUntil)
  })

  test('AC1: an expired timed pause is persisted as resumed when the account settings load', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('pause-expired-http@test.local')
    user.merge({
      status: 'paused',
      pausedUntil: DateTime.now().minus({ minutes: 10 }),
    })
    await user.save()

    const page = await client
      .get('/settings/account')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'account')
    assert.equal(page.inertiaProps.settingsData.account.status, 'active')
    assert.isNull(page.inertiaProps.settingsData.account.pausedUntil)

    const fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'active')
    assert.isNull(fresh.pausedUntil)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.assistant_resumed')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'automatic')
  })

  test('AC1: an expired timed pause resolves in the shared user props on any page and persists once (K023-R3)', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('pause-expired-dashboard@test.local')
    user.merge({
      status: 'paused',
      pausedUntil: DateTime.now().minus({ minutes: 10 }),
    })
    await user.save()

    const page = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('chats/index')
    const sharedUser = page.inertiaProps.user as { status: string }
    assert.equal(sharedUser.status, 'active')

    const fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'active')
    assert.isNull(fresh.pausedUntil)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.assistant_resumed')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'automatic')

    // A second page load does not write a duplicate resume log.
    const again = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    again.assertStatus(200)
    const afterLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.assistant_resumed')
    assert.lengthOf(afterLogs, 1)
  })

  test('AC3: closed, not 2FA-enrolled admin under the mandate sees /account/closed and dashboard funnels there, not to 2FA setup (K023-R2)', async ({
    assert,
    client,
  }) => {
    const securitySettings = await app.container.make(SecuritySettingsService)
    const admin = await makeUser('closed-mandate-admin@test.local', 'instance_admin')

    // Precondition: this admin is in the mandatory-2FA cohort and has
    // not enrolled, so without the closed-account funnel the request
    // would land on 2FA setup instead.
    assert.isTrue(await securitySettings.isMandatoryForRole(admin.role))
    const twoFactor = await app.container.make(TwoFactorService)
    assert.isFalse(await twoFactor.isEnabled(admin.id))

    const lifecycle = await app.container.make(AccountLifecycleService)
    await lifecycle.closeAccount({ userId: admin.id, via: 'dashboard' })

    // Fresh sign-in during grace registers a new device.
    const session = await authSessionFor(admin)

    const closedPage = await client.get('/account/closed').withSession(session).withInertia()
    closedPage.assertStatus(200)
    closedPage.assertInertiaComponent('account/closed')

    const dashboard = await client.get('/dashboard').withSession(session).redirects(0)
    dashboard.assertStatus(302)
    dashboard.assertHeader('location', '/account/closed')
  }).skip(
    env.get('TWO_FACTOR_MANDATE_ENABLED', true) === false,
    'Requires the 2FA mandate env switch on (TWO_FACTOR_MANDATE_ENABLED=true); with the mandate off there is no 2FA funnel to disambiguate from the closed-account funnel (K023-R2)'
  )

  test('AC2: closure requires fresh re-auth, stamps purge_after, revokes every device including current, and logs', async ({
    assert,
    client,
    cleanup,
  }) => {
    await configureMail(cleanup)
    const user = await makeUser('close-http@test.local')
    const session = await freshSessionFor(user)
    const currentDeviceId = session.deviceId as string
    const otherSession = await authSessionFor(user)
    const otherDeviceId = otherSession.deviceId as string

    // Stale re-auth window: refused, account untouched.
    const refused = await client
      .post('/settings/account/close')
      .withSession({
        ...session,
        reauthenticatedAt: Date.now() - 16 * 60 * 1000,
      })
      .header('referer', '/settings/account')
      .withCsrfToken()
      .redirects(0)
    refused.assertStatus(302)
    refused.assertHeader('location', '/settings/account')
    refused.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    const untouched = await User.findOrFail(user.id)
    assert.equal(untouched.status, 'active')

    const before = Date.now()
    const closed = await client
      .post('/settings/account/close')
      .withSession(session)
      .header('referer', '/settings/account')
      .withCsrfToken()
      .redirects(0)
    closed.assertStatus(302)

    const fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'closed')
    assert.isNotNull(fresh.closedAt)
    assert.isNotNull(fresh.purgeAfter)
    assert.approximately(fresh.purgeAfter!.toMillis() - before, 30 * 24 * 60 * 60 * 1000, 60_000)

    for (const deviceId of [currentDeviceId, otherDeviceId]) {
      const device = await UserDevice.findOrFail(deviceId)
      assert.isNotNull(device.revokedAt)
    }

    // The closing session itself is signed out by the device check on
    // its next request (K022 AuthMiddleware).
    const next = await client.get('/dashboard').withSession(session).redirects(0)
    next.assertStatus(302)
    next.assertHeader('location', '/login')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.closed')
    assert.lengthOf(logs, 1)

    const job = await waitForQueuedMailJob(user.id, 'account_closed_notice')
    assert.deepEqual(job.data?.data?.params, {})
    assert.notInclude(JSON.stringify(job.data?.data), 'token')
  })

  test('AC3: a closed account is funnelled to /account/closed and reopening inside grace restores full access', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('reopen-http@test.local')
    const service = await app.container.make(AccountLifecycleService)
    await service.closeAccount({ userId: user.id, via: 'dashboard' })

    // Fresh sign-in during grace registers a new device.
    const session = await authSessionFor(user)

    const funnelled = await client.get('/dashboard').withSession(session).redirects(0)
    funnelled.assertStatus(302)
    funnelled.assertHeader('location', '/account/closed')

    const closedPage = await client.get('/account/closed').withSession(session).withInertia()
    closedPage.assertStatus(200)
    closedPage.assertInertiaComponent('account/closed')
    assert.isString(closedPage.inertiaProps.purgeAfter)
    // The closed screen speaks the account namespace (ar/en keys exist).
    const messages = closedPage.inertiaProps.pageMessages as Record<string, string>
    assert.equal(messages['account.closed.reopen'], 'Reopen my account')

    const reopened = await client
      .post('/account/reopen')
      .withSession(session)
      .header('referer', '/account/closed')
      .withCsrfToken()
      .redirects(0)
    reopened.assertStatus(302)
    reopened.assertHeader('location', '/dashboard')
    reopened.assertFlashMessage('success', REOPENED_MESSAGE)

    const fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'active')
    assert.isNull(fresh.closedAt)
    assert.isNull(fresh.purgeAfter)

    const dashboard = await client.get('/dashboard').withSession(session).withInertia()
    dashboard.assertStatus(200)
    dashboard.assertInertiaComponent('chats/index')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.reopened')
    assert.lengthOf(logs, 1)
  })

  test('AC3: reopening after purge_after is rejected and the account stays closed', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('reopen-late-http@test.local')
    user.merge({
      status: 'closed',
      closedAt: DateTime.now().minus({ days: 40 }),
      purgeAfter: DateTime.now().minus({ days: 10 }),
    })
    await user.save()
    const session = await authSessionFor(user)

    const response = await client
      .post('/account/reopen')
      .withSession(session)
      .header('referer', '/account/closed')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/account/closed')
    response.assertFlashMessage('error', REOPEN_EXPIRED_MESSAGE)

    const stillClosed = await User.findOrFail(user.id)
    assert.equal(stillClosed.status, 'closed')
  })

  test('AC2: admin configures closureGraceDays, bounds are validated, non-admins are forbidden', async ({
    assert,
    client,
  }) => {
    const admin = await makeUser('lifecycle-admin-http@test.local', 'instance_admin')
    await enableTwoFactor(admin)
    const regular = await makeUser('lifecycle-regular-http@test.local')

    const forbidden = await client
      .patch('/admin/instance/lifecycle')
      .withSession(await authSessionFor(regular))
      .form({ closureGraceDays: 10 })
      .withCsrfToken()
      .redirects(0)
    forbidden.assertStatus(403)

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    assert.deepEqual(page.inertiaProps.lifecycle, { closureGraceDays: 30 })

    const invalid = await client
      .patch('/admin/instance/lifecycle')
      .withSession(await authSessionFor(admin))
      .header('referer', '/admin/instance')
      .form({ closureGraceDays: 0 })
      .withCsrfToken()
      .redirects(0)
    invalid.assertStatus(302)
    invalid.assertHeader('location', '/admin/instance')
    const lifecycleSettings = await app.container.make(LifecycleSettingsService)
    assert.equal(await lifecycleSettings.getClosureGraceDays(), 30)

    const saved = await client
      .patch('/admin/instance/lifecycle')
      .withSession(await authSessionFor(admin))
      .header('referer', '/admin/instance')
      .form({ closureGraceDays: 14 })
      .withCsrfToken()
      .redirects(0)
    saved.assertStatus(302)
    assert.equal(await lifecycleSettings.getClosureGraceDays(), 14)

    const logs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.lifecycle_updated')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { closureGraceDays: 14 })
  })
})
