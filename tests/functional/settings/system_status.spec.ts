import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import SystemHealthService, { type SystemHealthDeps } from '#services/system/system_health_service'
import SettingsDataService from '#services/settings/settings_data_service'
import { DateTime } from 'luxon'

/**
 * K059 with stubbed probes: the functional layer asserts the gating
 * (instance_admin only), the deep link, the shared `systemProblems`
 * prop contract, and that no probe internals ride the page props.
 * The toast component itself is client-side; its contract is the prop.
 */
function stubDeps(overrides: Partial<SystemHealthDeps> = {}): SystemHealthDeps {
  return {
    extensionState: async () => ({
      created: ['vector', 'citext'],
      available: ['vector', 'citext'],
    }),
    pingRedis: async () => {},
    probeQueues: async () => ({ waiting: 0, oldestWaitingAt: null }),
    masterKeyConfigured: async () => true,
    countChatReadyProviders: async () => 1,
    countEmbeddingReadyProviders: async () => 1,
    telegramConfigured: async () => true,
    mailConfigured: async () => true,
    diskWarnPercent: async () => 10,
    readDiskFreePercent: async () => 50,
    countActiveStorageBackends: async () => 1,
    ...overrides,
  }
}

async function swapHealth(deps: SystemHealthDeps): Promise<() => void> {
  const original = await app.container.make(SystemHealthService)
  const stub = new SystemHealthService(deps)
  app.container.swap(SystemHealthService, () => stub)
  return () => {
    app.container.swap(SystemHealthService, () => original)
  }
}

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'System Status User',
    email,
    password: 'secret-password',
  })
}

/** Instance admins must complete 2FA setup before the funnel lets them through. */
async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'System Status Admin',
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

test.group('System status settings (K059)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('instance admin deep link renders the dashboard with the system section and check rows', async ({
    assert,
    client,
  }) => {
    const restore = await swapHealth(
      stubDeps({ extensionState: async () => ({ created: [], available: [] }) })
    )
    try {
      const admin = await createAdmin('system-admin-deep@test.local')

      const page = await client
        .get('/settings/system')
        .withSession(await authSessionFor(admin))
        .withInertia()
      page.assertStatus(200)
      page.assertInertiaComponent('dashboard')
      assert.equal(page.inertiaProps.settingsSection, 'system')

      const checks = page.inertiaProps.settingsData.system.checks as Array<{
        key: string
        status: string
      }>
      assert.isArray(checks)
      const byKey = new Map(checks.map((check) => [check.key, check]))
      assert.equal(byKey.get('postgres_vector')?.status, 'missing')
      assert.equal(byKey.get('redis')?.status, 'ok')
      assert.equal(byKey.get('ai_provider')?.status, 'ok')

      // Presence-only contract (P009): check rows carry exactly the
      // public fields — no probe internals, keys, or substrings beyond
      // the localized keys and numeric params.
      const allowed = ['actionRoute', 'detailKey', 'detailParams', 'key', 'labelKey', 'status']
      for (const check of checks) {
        // Undefined optionals drop out of the JSON payload; every key
        // that survives must be one of the public fields.
        for (const key of Object.keys(check)) {
          assert.include(allowed, key)
        }
        assert.include(Object.keys(check), 'key')
        assert.include(Object.keys(check), 'status')
      }
      const serialized = JSON.stringify(page.inertiaProps.settingsData.system)
      assert.notInclude(serialized, 'secret')
      assert.notInclude(serialized, 'token')
    } finally {
      restore()
    }
  })

  test('regular user gets 404 on the deep link, null system data, and no systemProblems prop', async ({
    assert,
    client,
  }) => {
    const restore = await swapHealth(stubDeps())
    try {
      const user = await createUser('system-regular@test.local')
      const session = await authSessionFor(user)

      const deepLink = await client.get('/settings/system').withSession(session).withInertia()
      deepLink.assertStatus(404)

      const dashboard = await client.get('/dashboard').withSession(session).withInertia()
      dashboard.assertStatus(200)
      assert.isNull(dashboard.inertiaProps.settingsData.system)
      assert.isUndefined(dashboard.inertiaProps.systemProblems)
    } finally {
      restore()
    }
  })

  test('instance admin with problems gets systemProblems {count, items} on the dashboard', async ({
    assert,
    client,
  }) => {
    const restore = await swapHealth(
      stubDeps({
        extensionState: async () => ({
          created: ['citext'],
          available: ['citext', 'vector'],
        }),
        telegramConfigured: async () => false,
      })
    )
    try {
      const admin = await createAdmin('system-admin-problems@test.local')

      const page = await client
        .get('/dashboard')
        .withSession(await authSessionFor(admin))
        .withInertia()
      page.assertStatus(200)

      const problems = page.inertiaProps.systemProblems
      assert.equal(problems.count, 2)
      assert.deepEqual(problems.items.map((item: { key: string }) => item.key).sort(), [
        'postgres_vector',
        'telegram',
      ])
      for (const item of problems.items) {
        assert.deepEqual(Object.keys(item).sort(), ['key', 'labelKey'])
        assert.equal(item.labelKey, `settings.system.checks.${item.key}.label`)
      }
    } finally {
      restore()
    }
  })

  test('K059-R3: a paused instance admin gets no system data (manageInstance requires active)', async ({
    assert,
  }) => {
    const restore = await swapHealth(stubDeps())
    try {
      const settings = await app.container.make(SettingsDataService)

      const active = await createAdmin('system-r3-active@test.local')
      await active.refresh()
      const activeData = await settings.systemData(active)
      assert.isObject(activeData)
      assert.isArray(activeData?.checks)

      const paused = await createAdmin('system-r3-paused@test.local')
      paused.merge({ status: 'paused', pausedUntil: DateTime.now().plus({ days: 1 }) })
      await paused.save()
      await paused.refresh()
      assert.isNull(await settings.systemData(paused))
    } finally {
      restore()
    }
  })

  test('instance admin with everything ok gets systemProblems count 0', async ({
    assert,
    client,
  }) => {
    const restore = await swapHealth(stubDeps())
    try {
      const admin = await createAdmin('system-admin-ok@test.local')

      const page = await client
        .get('/dashboard')
        .withSession(await authSessionFor(admin))
        .withInertia()
      page.assertStatus(200)
      assert.deepEqual(page.inertiaProps.systemProblems, { count: 0, items: [] })
      assert.isArray(page.inertiaProps.settingsData.system.checks)
    } finally {
      restore()
    }
  })
})
