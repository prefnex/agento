import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import UserDevice from '#models/user_device'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import AccountService from '#services/account/account_service'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import InstanceAccountsService from '#services/account/instance_accounts_service'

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

async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'Host Owner',
    email,
    password: 'secret-password',
    role: 'instance_admin',
    status: 'active',
    locale: 'en',
  })
  await enableTwoFactor(admin)
  return admin
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

const fresh = () => ({ reauthenticatedAt: Date.now() })

test.group('Instance accounts admin (K183)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: owner adds family accounts with no seat limit; regular user gets 403', async ({
    client,
    assert,
  }) => {
    const admin = await createAdmin('k183-owner@test.local')
    const session = await authSessionFor(admin, fresh())

    const page = await client.get('/admin/accounts').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/accounts')

    for (const email of ['k183-family1@test.local', 'k183-family2@test.local']) {
      const response = await client
        .post('/admin/accounts')
        .withSession(session)
        .form({
          fullName: 'Family Member',
          email,
          password: 'secret-password',
          passwordConfirmation: 'secret-password',
          locale: 'en',
        })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      const created = await User.findByOrFail('email', email)
      assert.equal(created.role, 'user')
      assert.equal(created.status, 'active')
    }
    const logged = await ActivityLog.query().where('action', 'admin.account_added').first()
    assert.equal(logged?.userId, admin.id)

    const regular = await User.create({
      fullName: 'Regular',
      email: 'k183-regular@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const denied = await client
      .get('/admin/accounts')
      .withSession(await authSessionFor(regular, fresh()))
      .withInertia()
    denied.assertStatus(403)
  })

  test('AC2: suspended account cannot sign in or keep devices; restore re-enables sign-in', async ({
    assert,
  }) => {
    const admin = await createAdmin('k183-suspend-owner@test.local')
    const target = await User.create({
      fullName: 'Teen',
      email: 'k183-teen@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const devices = await app.container.make(DeviceService)
    const deviceId = await devices.registerSignIn(target.id, { userAgent: null, ip: null })

    const service = await app.container.make(InstanceAccountsService)
    const actor = { userId: admin.id, via: 'admin' as const }
    await service.setSuspended(actor, target.id, true)

    await target.refresh()
    assert.equal(target.status, 'suspended')
    const device = await UserDevice.findByOrFail('id', deviceId)
    assert.isNotNull(device.revokedAt)
    await assert.rejects(
      () =>
        app.container
          .make(AccountService)
          .then((s) => s.authenticate(target.email, 'secret-password')),
      AccountSuspendedException
    )

    await service.setSuspended(actor, target.id, false)
    await target.refresh()
    assert.equal(target.status, 'active')
    const authed = await app.container
      .make(AccountService)
      .then((s) => s.authenticate(target.email, 'secret-password'))
    assert.equal(authed.id, target.id)
  })

  test('AC2/IAM-14: suspend without fresh re-authentication changes nothing', async ({
    client,
    assert,
  }) => {
    const admin = await createAdmin('k183-reauth-owner@test.local')
    const target = await User.create({
      fullName: 'Target',
      email: 'k183-reauth-target@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const stale = await authSessionFor(admin, { reauthenticatedAt: Date.now() - 60 * 60 * 1000 })
    await client
      .post(`/admin/accounts/${target.id}/suspend`)
      .withSession(stale)
      .form({})
      .withCsrfToken()
      .redirects(0)
    await target.refresh()
    assert.equal(target.status, 'active')
    assert.isNull(await ActivityLog.query().where('action', 'admin.account_suspended').first())
  })

  test('AC5: owner can inspect local system health; regular user cannot', async ({ client }) => {
    const admin = await createAdmin('k183-health-owner@test.local')
    const ok = await client
      .get('/settings/system')
      .withSession(await authSessionFor(admin, fresh()))
      .withInertia()
    ok.assertStatus(200)

    const regular = await User.create({
      fullName: 'Regular',
      email: 'k183-health-regular@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const denied = await client
      .get('/settings/system')
      .withSession(await authSessionFor(regular, fresh()))
      .withInertia()
    denied.assertStatus(404)
  })
})
