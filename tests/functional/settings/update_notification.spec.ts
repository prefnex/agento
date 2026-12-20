import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import UpdateCheckService, { type UpdateCheckResult } from '#services/system/update_check_service'

function swapUpdateService(cached: UpdateCheckResult | null): Promise<() => void> {
  return app.container.make(UpdateCheckService).then((original) => {
    const stub = new UpdateCheckService({
      readCurrentVersion: async () => cached?.currentVersion ?? '0.1.0-beta.1',
      fetchReleases: async () => [],
      readCache: async () => cached,
      writeCache: async () => {},
      isEnabled: () => true,
      getChannel: () => 'auto',
      now: () => new Date('2026-12-20T12:00:00Z'),
    })
    app.container.swap(UpdateCheckService, () => stub)
    return () => {
      app.container.swap(UpdateCheckService, () => original)
    }
  })
}

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'Update Admin',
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

test.group('Update notification shared prop (K075, OSS-10)', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('shares availableUpdate for active instance_admin when a newer version is cached', async ({
    client,
    assert,
  }) => {
    const restore = await swapUpdateService({
      currentVersion: '0.1.0-beta.1',
      latestVersion: '0.1.0-beta.2',
      releaseUrl: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
      publishedAt: '2026-12-20T10:00:00Z',
      isPrerelease: true,
      updateAvailable: true,
      checkedAt: '2026-12-20T12:00:00Z',
    })
    try {
      const admin = await createAdmin('update-admin@example.com')
      const response = await client
        .get('/dashboard')
        .withSession(await authSessionFor(admin))
        .withInertia()

      response.assertStatus(200)
      assert.deepEqual(response.inertiaProps.availableUpdate, {
        currentVersion: '0.1.0-beta.1',
        latestVersion: '0.1.0-beta.2',
        releaseUrl: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
        isPrerelease: true,
      })
    } finally {
      restore()
    }
  })

  test('omits availableUpdate for regular users', async ({ client, assert }) => {
    const restore = await swapUpdateService({
      currentVersion: '0.1.0-beta.1',
      latestVersion: '0.1.0-beta.2',
      releaseUrl: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
      publishedAt: '2026-12-20T10:00:00Z',
      isPrerelease: true,
      updateAvailable: true,
      checkedAt: '2026-12-20T12:00:00Z',
    })
    try {
      const user = await User.create({
        fullName: 'Regular User',
        email: 'update-user@example.com',
        password: 'secret-password',
      })
      const response = await client
        .get('/dashboard')
        .withSession(await authSessionFor(user))
        .withInertia()

      response.assertStatus(200)
      assert.isUndefined(response.inertiaProps.availableUpdate)
    } finally {
      restore()
    }
  })
})
