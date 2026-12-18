import { test } from '@japa/runner'
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import redis from '@adonisjs/redis/services/main'
import { DateTime } from 'luxon'
import User from '#models/user'
import UserDevice from '#models/user_device'
import ActivityLog from '#models/activity_log'
import GeoipLocator from '#contracts/geoip_locator'
import DeviceService from '#services/account/device_service'
import CredentialChangeService from '#services/account/credential_change_service'
import PasswordResetService from '#services/account/password_reset_service'
import UserRepository from '#repositories/account/user_repository'
import UserDeviceRepository from '#repositories/account/user_device_repository'
import { cleanupStaleDevicesJob } from '#jobs/maintenance/cleanup_stale_devices_job'
import { refreshDbipJob } from '#jobs/maintenance/refresh_dbip_job'
import DeviceNotFoundException from '#exceptions/account/device_not_found_exception'

const OLD_PASSWORD = 'secret-password'
const NEW_PASSWORD = 'new-secret-password'

const CHROME_WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Device User',
    email,
    password: OLD_PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

async function revokedAtOf(deviceId: string): Promise<DateTime | null> {
  const device = await UserDevice.findOrFail(deviceId)
  return device.revokedAt
}

async function activeKey(deviceId: string): Promise<string | null> {
  return redis.connection().ioConnection.get(`device:active:${deviceId}`)
}

/**
 * Builds a minimal but real MMDB database: one tree node whose left record
 * (first IP bit 0) resolves to the first location and whose right record
 * (first bit 1) resolves to the second. Only the encodings the locator
 * reads are produced (maps, utf8 strings, uint16/uint32, array, uint64).
 */
function mmdbUtf8(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8')
  return Buffer.concat([Buffer.from([0x40 | bytes.length]), bytes])
}

function mmdbUint(typeByte: number, value: number): Buffer {
  if (value === 0) {
    return Buffer.from([typeByte])
  }
  const bytes: number[] = []
  for (let remaining = value; remaining > 0; remaining = Math.floor(remaining / 256)) {
    bytes.unshift(remaining % 256)
  }
  return Buffer.concat([Buffer.from([typeByte | bytes.length]), Buffer.from(bytes)])
}

function mmdbMap(entries: Array<[string, Buffer]>): Buffer {
  return Buffer.concat([
    Buffer.from([0xe0 | entries.length]),
    ...entries.flatMap(([key, value]) => [mmdbUtf8(key), value]),
  ])
}

function mmdbLocation(city: string, country: string): Buffer {
  const names = (en: string) => mmdbMap([['en', mmdbUtf8(en)]])
  return mmdbMap([
    ['city', mmdbMap([['names', names(city)]])],
    ['country', mmdbMap([['names', names(country)]])],
  ])
}

function mmdbDatabase(
  leftCity: string,
  leftCountry: string,
  rightCity: string,
  rightCountry: string
): Buffer {
  const left = mmdbLocation(leftCity, leftCountry)
  const right = mmdbLocation(rightCity, rightCountry)
  const nodeCount = 1
  const leftRecord = nodeCount + 16
  const rightRecord = leftRecord + left.length
  const record = (value: number) =>
    Buffer.from([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff])
  const metadata = mmdbMap([
    ['binary_format_major_version', mmdbUint(0xa0, 2)],
    ['binary_format_minor_version', mmdbUint(0xa0, 0)],
    ['build_epoch', Buffer.from([0x00, 0x02])],
    ['database_type', mmdbUtf8('GeoIP2-City-Test')],
    ['description', mmdbMap([['en', mmdbUtf8('Test database')]])],
    ['ip_version', mmdbUint(0xa0, 4)],
    ['languages', Buffer.concat([Buffer.from([0x01, 0x04]), mmdbUtf8('en')])],
    ['node_count', mmdbUint(0xc0, nodeCount)],
    ['record_size', mmdbUint(0xa0, 24)],
  ])
  return Buffer.concat([
    record(leftRecord),
    record(rightRecord),
    Buffer.alloc(16),
    left,
    right,
    Buffer.from('ABCDEF4D61784D696E642E636F6D', 'hex'),
    metadata,
  ])
}

test.group('User devices and DB-IP geolocation (K022)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: registerSignIn labels devices from browser and OS in the UA', async ({ assert }) => {
    const devices = await app.container.make(DeviceService)
    const user = await makeUser('labels@test.local')

    const cases: Array<{ userAgent: string | null; label: string }> = [
      { userAgent: CHROME_WINDOWS_UA, label: 'Chrome · Windows' },
      { userAgent: `${CHROME_WINDOWS_UA} Edg/120.0.0.0`, label: 'Edge · Windows' },
      {
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
        label: 'Safari · macOS',
      },
      {
        userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
        label: 'Firefox · Android',
      },
      {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        label: 'Safari · iOS',
      },
      { userAgent: `${CHROME_WINDOWS_UA} OPR/106.0.0.0`, label: 'Opera · Windows' },
      { userAgent: 'node-superagent/3.8.3', label: 'Unknown device' },
      { userAgent: null, label: 'Unknown device' },
    ]

    for (const { userAgent, label } of cases) {
      const deviceId = await devices.registerSignIn(user.id, { userAgent, ip: null })
      const device = await UserDevice.findOrFail(deviceId)
      assert.equal(device.deviceLabel, label, `UA: ${userAgent}`)
      assert.equal(device.userId, user.id)
      assert.isNull(device.revokedAt)
    }
  })

  test('AC1: sign-in succeeds with Unknown location when the MMDB file is absent', async ({
    assert,
    cleanup,
  }) => {
    const locator = await app.container.make(GeoipLocator)
    const restorePath = locator.setPathForTesting(join(tmpdir(), 'agento-no-such-dbip.mmdb'))
    cleanup(restorePath)

    const devices = await app.container.make(DeviceService)
    const user = await makeUser('no-mmdb@test.local')

    assert.isNull(await locator.lookup('8.8.8.8'))

    const deviceId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: '8.8.8.8',
    })
    const device = await UserDevice.findOrFail(deviceId)
    assert.isNull(device.approxLocation)
    assert.equal(device.lastIp, '8.8.8.8')
  })

  test('AC1: DbipLocator.lookup formats city and country from the reader result', async ({
    assert,
    cleanup,
  }) => {
    const locator = await app.container.make(GeoipLocator)

    let restore = locator.setReaderForTesting({
      get: () => ({
        city: { names: { en: 'Cairo' } },
        country: { names: { en: 'Egypt' } },
      }),
    })
    cleanup(() => restore())
    assert.equal(await locator.lookup('1.2.3.4'), 'Cairo, Egypt')

    restore()
    restore = locator.setReaderForTesting({
      get: () => ({ city: { names: { en: 'Cairo' } } }),
    })
    assert.equal(await locator.lookup('1.2.3.4'), 'Cairo')

    restore()
    restore = locator.setReaderForTesting({
      get: () => ({ country: { names: { en: 'Egypt' } } }),
    })
    assert.equal(await locator.lookup('1.2.3.4'), 'Egypt')

    restore()
    restore = locator.setReaderForTesting({ get: () => ({}) })
    assert.isNull(await locator.lookup('1.2.3.4'))

    restore()
    restore = locator.setReaderForTesting({ get: () => null })
    assert.isNull(await locator.lookup('1.2.3.4'))

    restore()
    restore = locator.setReaderForTesting({
      get: () => {
        throw new Error('reader exploded')
      },
    })
    assert.isNull(await locator.lookup('1.2.3.4'))
    restore()
  })

  test('AC4: verifyAndTouchSessionDevice throttles last_seen_at writes to once per 5 minutes', async ({
    assert,
  }) => {
    const devices = await app.container.make(DeviceService)
    const user = await makeUser('throttle@test.local')
    const t0 = DateTime.now().startOf('second')

    const deviceId = await devices.registerSignIn(
      user.id,
      { userAgent: CHROME_WINDOWS_UA, ip: null },
      t0
    )

    assert.isTrue(
      await devices.verifyAndTouchSessionDevice(user.id, deviceId, t0.plus({ minutes: 1 }))
    )
    let device = await UserDevice.findOrFail(deviceId)
    assert.equal(device.lastSeenAt.toMillis(), t0.plus({ minutes: 1 }).toMillis())

    assert.isTrue(
      await devices.verifyAndTouchSessionDevice(user.id, deviceId, t0.plus({ minutes: 2 }))
    )
    device = await UserDevice.findOrFail(deviceId)
    assert.equal(
      device.lastSeenAt.toMillis(),
      t0.plus({ minutes: 1 }).toMillis(),
      'second verify inside the throttle window must not move last_seen_at'
    )

    const other = await makeUser('throttle-other@test.local')
    assert.isFalse(await devices.verifyAndTouchSessionDevice(other.id, deviceId))
    assert.isFalse(await devices.verifyAndTouchSessionDevice(user.id, 'no-such-device'))
  })

  test('AC2/AC3: revokeDevice and revokeOtherDevices revoke, log activity, and clear the cache', async ({
    assert,
  }) => {
    const devices = await app.container.make(DeviceService)
    const user = await makeUser('revoke@test.local')
    const actor = { userId: user.id, via: 'dashboard' as const }

    const currentId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    const otherId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    const thirdId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    assert.equal(await activeKey(otherId), user.id)

    await devices.revokeDevice(actor, otherId, currentId)
    const revoked = await UserDevice.findOrFail(otherId)
    assert.isNotNull(revoked.revokedAt)
    assert.isNull(await activeKey(otherId), 'revoked device cache entry must be deleted')

    const deviceLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.device_revoked')
    assert.lengthOf(deviceLogs, 1)
    assert.deepEqual(deviceLogs[0].params, { deviceId: otherId, isCurrent: false })

    const revokedIds = await devices.revokeOtherDevices(actor, currentId)
    assert.deepEqual(revokedIds, [thirdId])
    assert.isNotNull(await revokedAtOf(thirdId))
    assert.isNull(await revokedAtOf(currentId))
    assert.isNull(await activeKey(thirdId))
    assert.equal(await activeKey(currentId), user.id)

    const otherLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.other_devices_revoked')
    assert.lengthOf(otherLogs, 1)
    assert.deepEqual(otherLogs[0].params, { count: 1 })
  })

  test('AC4: normal logout revokes the current device and logs it exactly once', async ({
    assert,
  }) => {
    const devices = await app.container.make(DeviceService)
    const user = await makeUser('logout-revoke@test.local')

    const deviceId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    assert.equal(await activeKey(deviceId), user.id)

    await devices.revokeCurrentOnLogout(user.id, deviceId)
    assert.isNotNull(await revokedAtOf(deviceId))
    assert.isNull(await activeKey(deviceId))

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.device_revoked')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { deviceId, isCurrent: true })

    // Already revoked: a second logout revoke is a no-op, no duplicate log.
    await devices.revokeCurrentOnLogout(user.id, deviceId)
    assert.lengthOf(
      await ActivityLog.query().where('user_id', user.id).where('action', 'account.device_revoked'),
      1
    )
  })

  test('AC2: revoking a device owned by another user is a 404', async ({ assert }) => {
    const devices = await app.container.make(DeviceService)
    const owner = await makeUser('device-owner@test.local')
    const stranger = await makeUser('device-stranger@test.local')

    const deviceId = await devices.registerSignIn(owner.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })

    let caught: unknown = null
    try {
      await devices.revokeDevice({ userId: stranger.id, via: 'dashboard' }, deviceId, null)
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, DeviceNotFoundException)
    assert.equal((caught as DeviceNotFoundException).status, 404)
    assert.isNull(await revokedAtOf(deviceId))
  })

  test('AC3: password change revokes other devices but keeps the current device', async ({
    assert,
  }) => {
    const devices = await app.container.make(DeviceService)
    const credentialChange = await app.container.make(CredentialChangeService)
    const user = await makeUser('pw-change-devices@test.local')

    const currentId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    const otherId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })

    await credentialChange.changePassword(
      { userId: user.id, via: 'dashboard' },
      OLD_PASSWORD,
      NEW_PASSWORD,
      currentId
    )

    assert.isNotNull(await revokedAtOf(otherId))
    assert.isNull(await revokedAtOf(currentId))
    assert.isTrue(await devices.verifyAndTouchSessionDevice(user.id, currentId))
    assert.isFalse(await devices.verifyAndTouchSessionDevice(user.id, otherId))

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.other_devices_revoked')
    assert.lengthOf(logs, 1)
  })

  test('AC3: password reset revokes every active device while the reset completes', async ({
    assert,
  }) => {
    const devices = await app.container.make(DeviceService)
    const passwordReset = await app.container.make(PasswordResetService)
    const user = await makeUser('pw-reset-devices@test.local')

    const firstId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    const secondId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })

    const actionUrl = await passwordReset.issueFreshResetLink(user.id)
    const match = actionUrl.match(/\/reset-password\/([^/?]+)/)
    assert.exists(match)
    const resetUserId = await passwordReset.resetPassword(match![1], NEW_PASSWORD)
    assert.equal(resetUserId, user.id)

    const users = await app.container.make(UserRepository)
    const verified = await users.verifyCredentials(user.email, NEW_PASSWORD)
    assert.equal(verified.id, user.id)

    assert.isNotNull(await revokedAtOf(firstId))
    assert.isNotNull(await revokedAtOf(secondId))

    const resetLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_reset')
    assert.lengthOf(resetLogs, 1)

    const revokeLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.other_devices_revoked')
    assert.lengthOf(revokeLogs, 1)
    assert.deepEqual(revokeLogs[0].params, { count: 2 })
  })

  test('AC4: the cleanup job deletes only stale or long-revoked devices', async ({ assert }) => {
    const repository = await app.container.make(UserDeviceRepository)
    const user = await makeUser('cleanup@test.local')
    const now = DateTime.now()

    const create = (lastSeenAt: DateTime) =>
      repository.create({
        userId: user.id,
        deviceLabel: 'Chrome · Windows',
        userAgent: null,
        approxLocation: null,
        lastIp: null,
        signedInAt: lastSeenAt,
        lastSeenAt,
      })

    const fresh = await create(now)
    const staleSeen = await create(now.minus({ days: 91 }))
    const longRevoked = await create(now)
    await repository.revokeOneForUser(user.id, longRevoked.id, now.minus({ days: 91 }))
    const recentlyRevoked = await create(now)
    await repository.revokeOneForUser(user.id, recentlyRevoked.id, now.minus({ days: 10 }))

    await cleanupStaleDevicesJob.handle({}, { version: 1 })

    assert.isNotNull(await UserDevice.find(fresh.id))
    assert.isNull(await UserDevice.find(staleSeen.id))
    assert.isNull(await UserDevice.find(longRevoked.id))
    assert.isNotNull(await UserDevice.find(recentlyRevoked.id))
  })

  test('AC1/AC5: a failed DB-IP refresh leaves the existing database untouched', async ({
    assert,
    cleanup,
  }) => {
    const dir = await mkdtemp(join(tmpdir(), 'agento-dbip-'))
    cleanup(() => rm(dir, { recursive: true, force: true }))
    const targetPath = join(dir, 'dbip-city-lite.mmdb')
    await writeFile(targetPath, 'ORIGINAL DATABASE')

    const locator = await app.container.make(GeoipLocator)
    cleanup(locator.setPathForTesting(targetPath))

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      throw new Error('network unavailable')
    }) as typeof fetch
    cleanup(() => {
      globalThis.fetch = originalFetch
    })

    await refreshDbipJob.handle({}, { version: 1 })

    assert.equal(await readFile(targetPath, 'utf8'), 'ORIGINAL DATABASE')
    assert.deepEqual(await readdir(dir), ['dbip-city-lite.mmdb'])
  })

  test('AC1/R5: a long-lived locator picks up a replaced database without recreation and falls back on a corrupt one', async ({
    assert,
    cleanup,
  }) => {
    const dir = await mkdtemp(join(tmpdir(), 'agento-dbip-r5-'))
    cleanup(() => rm(dir, { recursive: true, force: true }))
    const targetPath = join(dir, 'dbip-city-lite.mmdb')
    const stagingPath = `${targetPath}.staging`

    const locator = await app.container.make(GeoipLocator)
    cleanup(locator.setPathForTesting(targetPath))

    // No file yet: null, and no latch — a database installed later is picked up.
    assert.isNull(await locator.lookup('1.2.3.4'))

    await writeFile(targetPath, mmdbDatabase('Cairo', 'Egypt', 'Giza', 'Egypt'))
    assert.equal(await locator.lookup('1.2.3.4'), 'Cairo, Egypt')
    assert.equal(await locator.lookup('200.1.1.1'), 'Giza, Egypt')

    // Simulate the worker refresh: stage the new database and atomically
    // rename it over the target. The same locator instance (the "web
    // process") sees it on the next lookup, with no reload() call.
    await writeFile(stagingPath, mmdbDatabase('Alexandria', 'Egypt', 'Luxor', 'Egypt'))
    await rename(stagingPath, targetPath)
    assert.equal(await locator.lookup('1.2.3.4'), 'Alexandria, Egypt')
    assert.equal(await locator.lookup('200.1.1.1'), 'Luxor, Egypt')

    // A corrupt replacement never displaces the working database.
    await writeFile(stagingPath, 'this is not an MMDB database at all')
    await rename(stagingPath, targetPath)
    assert.equal(await locator.lookup('1.2.3.4'), 'Alexandria, Egypt')

    // The next valid replacement is picked up again.
    await writeFile(stagingPath, mmdbDatabase('Aswan', 'Egypt', 'Cairo', 'Egypt'))
    await rename(stagingPath, targetPath)
    assert.equal(await locator.lookup('1.2.3.4'), 'Aswan, Egypt')
  })
})
