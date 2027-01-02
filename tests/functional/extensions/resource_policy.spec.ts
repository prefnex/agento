import { test } from '@japa/runner'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import Monitor from '#models/monitor'
import Reminder from '#models/reminder'
import ResourcePolicy, {
  policyAllowsFeature,
  tightestLimit,
  type ActorResourcePolicy,
} from '#contracts/extensions/resource_policy'
import InstanceSettingResourcePolicy from '#integrations/extensions/defaults/instance_setting_resource_policy'
import MonitorService from '#services/monitoring/monitor_service'
import ReminderService from '#services/schedule/reminder_service'
import VaultService from '#services/vault/vault_service'
import ErasureService from '#services/privacy/erasure_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import UserSecretService from '#services/secrets/user_secret_service'
import StorageLocationService from '#services/vault/storage_location_service'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import type { Actor } from '#services/actor'
import type { MonitorSource, MonitorState } from '#contracts/monitor_source'
import InvalidMonitorRequestException from '#exceptions/monitoring/invalid_monitor_request_exception'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'
import InvalidRetentionChoiceException from '#exceptions/privacy/invalid_retention_choice_exception'
import VoiceRefusedException from '#exceptions/voice/voice_refused_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'
import { FakeGoogleDrive } from '../../fixtures/fake_google_drive.js'

const UNLIMITED: ActorResourcePolicy = {
  maxMonitors: null,
  minMonitorCheckMinutes: null,
  maxReminders: null,
  maxFileSizeBytes: null,
  maxHostedStorageBytes: null,
  maxLinkedAccounts: null,
  maxVoiceSeconds: null,
  maxParallelTasks: null,
  maxRetentionDays: null,
  allowedFeatures: null,
}

/** Per-actor fixture policy: overrides merged over unlimited defaults. */
class FixturePolicy extends ResourcePolicy {
  constructor(private byUser: Map<string, Partial<ActorResourcePolicy>>) {
    super()
  }

  async forActor(actor: Actor): Promise<ActorResourcePolicy> {
    return { ...UNLIMITED, ...this.byUser.get(actor.userId) }
  }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Resource Policy Tester',
    email,
    password: 'secret-password',
    timezone: 'Africa/Cairo',
    locale: 'en',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

const T0 = DateTime.fromISO('2026-12-19T10:00:00Z')

class FakePriceSource implements MonitorSource {
  readonly kind = 'price'
  async resolve(): Promise<MonitorState> {
    return { value: '42', stateText: 'price:42', triggered: false }
  }
}

async function* chunksOf(data: Uint8Array) {
  yield data
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = []
  for await (const chunk of stream) parts.push(chunk)
  return Buffer.concat(parts)
}

test.group('Actor resource policy (K150)', (group) => {
  let vaultRoot = ''
  let drive = new FakeGoogleDrive()

  group.each.setup(() => {
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k150-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    drive = new FakeGoogleDrive()
    return async () => {
      const resolver = await app.container.make(StorageBackendResolver)
      resolver.setDriveFetchForTesting(null)
      rmSync(vaultRoot, { recursive: true, force: true })
    }
  })
  group.each.setup(async () => {
    const resolver = await app.container.make(StorageBackendResolver)
    resolver.setDriveFetchForTesting(drive.fetch)
    return testUtils.db().wrapInGlobalTransaction()
  })

  test('AC1: disabled limits retain instance behaviour', async ({ assert, cleanup }) => {
    // Pure helpers: unset caps stay unlimited, allow-lists are open.
    assert.isNull(tightestLimit(null, null))
    assert.equal(tightestLimit(10, 3, null), 3)
    assert.isTrue(policyAllowsFeature(UNLIMITED, 'voice'))

    // The standalone default reads the instance rows; absent = no limit.
    const store = await app.container.make(InstanceSettingStoreService)
    const fallback = new InstanceSettingResourcePolicy(store)
    const user = await createUser('k150-ac1@test.local')
    assert.deepEqual(await fallback.forActor(actorFor(user)), UNLIMITED)

    // With limits disabled, creates behave as before.
    const monitors = await app.container.make(MonitorService)
    monitors.setClockForTesting(() => T0.toMillis())
    const monitor = await monitors.createMonitor(actorFor(user), {
      kind: 'date',
      condition: { targetDate: '2026-12-21', thresholdDays: 1 },
    })
    assert.equal(monitor.status, 'active')
    const reminders = await app.container.make(ReminderService)
    reminders.setClockForTesting(() => T0.toMillis())
    const reminder = await reminders.createReminder(actorFor(user), {
      body: 'call mum',
      fireAt: '2026-12-20T17:00',
    })
    assert.equal(reminder.status, 'active')

    cleanup(() => app.container.restore(ResourcePolicy))
  })

  test('AC2: two actors can have different caps on the same host', async ({ assert, cleanup }) => {
    const limited = await createUser('k150-ac2-limited@test.local')
    const roomy = await createUser('k150-ac2-roomy@test.local')
    app.container.swap(
      ResourcePolicy,
      () =>
        new FixturePolicy(
          new Map([
            [limited.id, { maxMonitors: 1, maxReminders: 1 }],
            [roomy.id, { maxMonitors: 5, maxReminders: 5 }],
          ])
        )
    )
    cleanup(() => app.container.restore(ResourcePolicy))

    const monitors = await app.container.make(MonitorService)
    monitors.setClockForTesting(() => T0.toMillis())
    await monitors.createMonitor(actorFor(limited), {
      kind: 'date',
      condition: { targetDate: '2026-12-21', thresholdDays: 1 },
    })
    const monitorError = await monitors
      .createMonitor(actorFor(limited), {
        kind: 'date',
        condition: { targetDate: '2026-12-21', thresholdDays: 1 },
      })
      .then(
        () => null,
        (error: unknown) => error
      )
    assert.instanceOf(monitorError, InvalidMonitorRequestException)
    assert.equal((monitorError as InvalidMonitorRequestException).reason, 'over_limit')

    // The roomier actor is unaffected by the other's cap.
    await monitors.createMonitor(actorFor(roomy), {
      kind: 'date',
      condition: { targetDate: '2026-12-21', thresholdDays: 1 },
    })
    await monitors.createMonitor(actorFor(roomy), {
      kind: 'date',
      condition: { targetDate: '2026-12-21', thresholdDays: 1 },
    })

    const reminders = await app.container.make(ReminderService)
    reminders.setClockForTesting(() => T0.toMillis())
    await reminders.createReminder(actorFor(limited), {
      body: 'one only',
      fireAt: '2026-12-20T17:00',
    })
    const reminderError = await reminders
      .createReminder(actorFor(limited), { body: 'two', fireAt: '2026-12-20T18:00' })
      .then(
        () => null,
        (error: unknown) => error
      )
    assert.instanceOf(reminderError, InvalidReminderRequestException)
    assert.equal((reminderError as InvalidReminderRequestException).reason, 'over_limit')
    // The other actor may still schedule.
    await reminders.createReminder(actorFor(roomy), {
      body: 'fine here',
      fireAt: '2026-12-20T18:00',
    })
  })

  test('AC3/HOW: resume, extend, snooze and the check floor cannot bypass limits', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('k150-ac3@test.local')
    const connectionId = '01900000-0000-7000-8000-0000000000aa'
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { minMonitorCheckMinutes: 120 }]]))
    )
    cleanup(() => app.container.restore(ResourcePolicy))

    // Services capture the bound policy at construction, so each
    // swap is followed by a fresh make with the test seams re-applied.
    const freshMonitors = async () => {
      const service = await app.container.make(MonitorService)
      service.setClockForTesting(() => T0.toMillis())
      service.registerSource(new FakePriceSource())
      return service
    }
    const monitors = await freshMonitors()

    // Floor: a 10-minute ask is raised to the actor's 120-minute floor.
    const priced = await monitors.createMonitor(actorFor(user), {
      kind: 'price',
      condition: { targetUrl: 'https://example.test/item', threshold: 10 },
      checkEveryMinutes: 10,
    })
    const pricedRow = await Monitor.findOrFail(priced.id)
    assert.equal(await monitors.checkEveryMinutesOf(pricedRow), 120)

    // Resume: a connection-stopped monitor stays stopped at cap 0.
    const bound = await monitors.createMonitor(actorFor(user), {
      kind: 'date',
      condition: { targetDate: '2026-12-21', thresholdDays: 1 },
      connectionId,
    })
    await db.transaction(async (trx) => {
      await monitors.stopMonitorsForConnectionInTransaction(actorFor(user), connectionId, trx)
    })
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { maxMonitors: 1 }]]))
    )
    const resumeMonitors = await freshMonitors()
    const resumed = await db.transaction(async (trx) =>
      resumeMonitors.resumeMonitorsForConnectionInTransaction(actorFor(user), connectionId, trx)
    )
    assert.lengthOf(resumed, 0)
    const stoppedRow = await monitors.getForUser(user.id, bound.id)
    assert.equal(stoppedRow.status, 'stopped')

    // Extend: reviving an expired monitor at cap 0 waits for room.
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { maxMonitors: 0 }]]))
    )
    await Monitor.query().where('id', priced.id).update({ status: 'expired' })
    const extendMonitors = await freshMonitors()
    const extendError = await extendMonitors.extendMonitor(actorFor(user), priced.id).then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(extendError, InvalidMonitorRequestException)
    assert.equal((extendError as InvalidMonitorRequestException).reason, 'over_limit')

    // Snooze re-arming a finished one-shot counts as a new activation.
    const reminders = await app.container.make(ReminderService)
    reminders.setClockForTesting(() => T0.toMillis())
    const reminder = await reminders.createReminder(actorFor(user), {
      body: 'again later',
      fireAt: '2026-12-20T17:00',
    })
    await Reminder.query().where('id', reminder.id).update({ status: 'done' })
    await reminders.createReminder(actorFor(user), {
      body: 'blocker',
      fireAt: '2026-12-21T17:00',
    })
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { maxReminders: 1 }]]))
    )
    const cappedReminders = await app.container.make(ReminderService)
    cappedReminders.setClockForTesting(() => T0.toMillis())
    const snoozeError = await cappedReminders.snoozeReminder(actorFor(user), reminder.id, 60).then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(snoozeError, InvalidReminderRequestException)
    assert.equal((snoozeError as InvalidReminderRequestException).reason, 'over_limit')
  })

  test('AC4: external storage stays outside the hosted quota; over-cap data stays readable', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('k150-ac4@test.local')
    const vault = await app.container.make(VaultService)
    const uploadText = async (text: string, name: string) => {
      const freshVault = await app.container.make(VaultService)
      return freshVault.upload(actorFor(user), {
        name,
        mimeType: 'text/plain',
        declaredSizeBytes: Buffer.byteLength(text),
        source: chunksOf(Buffer.from(text)),
      })
    }

    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { maxHostedStorageBytes: 1024 }]]))
    )
    cleanup(() => app.container.restore(ResourcePolicy))
    const kept = await uploadText('managed-kept', 'kept.txt')

    // Cap drops below what is already stored: a new managed upload is
    // refused, but the existing file still downloads.
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { maxHostedStorageBytes: 4 }]]))
    )
    const error = await uploadText('managed-new', 'new.txt').then(
      () => null,
      (caught: unknown) => caught
    )
    assert.instanceOf(error, VaultQuotaExceededException)
    const opened = await vault.download(actorFor(user), kept.id)
    const keptBytes = await collect(opened.stream)
    assert.equal(keptBytes.toString(), 'managed-kept')

    // With the personal drive as default, its bytes never count
    // against the hosted quota, however large they are.
    const secrets = await app.container.make(UserSecretService)
    const locations = await app.container.make(StorageLocationService)
    const access = await secrets.create(actorFor(user), {
      label: 'Drive access',
      kind: 'oauth_access',
      allowedHost: 'www.googleapis.com',
      value: 'good-token',
    })
    const refresh = await secrets.create(actorFor(user), {
      label: 'Drive refresh',
      kind: 'oauth_refresh',
      allowedHost: 'oauth2.googleapis.com',
      value: 'good-refresh',
    })
    const location = await locations.createExternalLocation(actorFor(user), {
      accessSecretId: access.id,
      refreshSecretId: refresh.id,
    })
    await locations.setDefaultLocation(actorFor(user), location.id)
    const external = await uploadText('external-bytes-well-over-four', 'external.txt')
    const freshVault = await app.container.make(VaultService)
    const usage = await freshVault.usageFor(actorFor(user))
    assert.equal(usage.usedBytes, Buffer.byteLength('managed-kept'))
    const openedExternal = await vault.download(actorFor(user), external.id)
    const externalBytes = await collect(openedExternal.stream)
    assert.equal(externalBytes.toString(), 'external-bytes-well-over-four')
  })

  test('HOW: feature access and retention caps refuse at their entry points', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('k150-how@test.local')
    app.container.swap(
      ResourcePolicy,
      () => new FixturePolicy(new Map([[user.id, { allowedFeatures: [], maxRetentionDays: 30 }]]))
    )
    cleanup(() => app.container.restore(ResourcePolicy))

    const monitors = await app.container.make(MonitorService)
    const monitorError = await monitors
      .createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2026-12-21', thresholdDays: 1 },
      })
      .then(
        () => null,
        (error: unknown) => error
      )
    assert.instanceOf(monitorError, InvalidMonitorRequestException)
    assert.equal((monitorError as InvalidMonitorRequestException).reason, 'feature_disabled')

    // Voice: no gateway is reached when the feature is refused.
    const voice = new RealtimeVoiceService(
      undefined as never,
      undefined as never,
      undefined as never,
      new FixturePolicy(new Map([[user.id, { allowedFeatures: [] }]]))
    )
    const voiceError = await voice.assertAllowed(actorFor(user)).then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(voiceError, VoiceRefusedException)
    assert.equal((voiceError as VoiceRefusedException).reasonCode, 'feature_disabled')

    // Retention: a forever/longer choice above the cap is refused.
    const erasures = await app.container.make(ErasureService)
    const retentionError = await erasures.chooseRetention(actorFor(user), null, 'en').then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(retentionError, InvalidRetentionChoiceException)
    await erasures.chooseRetention(actorFor(user), 30, 'en')
  })
})
