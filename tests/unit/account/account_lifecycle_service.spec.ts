import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import UserDevice from '#models/user_device'
import ActivityLog from '#models/activity_log'
import AccountLifecycleService, {
  isAssistantPaused,
  type AssistantPauseState,
} from '#services/account/account_lifecycle_service'
import DeviceService from '#services/account/device_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const PASSWORD = 'secret-password'
const CHROME_WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function pauseStateOf(user: User): AssistantPauseState {
  // The Lucid column is typed `string`; the DB CHECK constrains it to UserStatus.
  return { status: user.status as AssistantPauseState['status'], pausedUntil: user.pausedUntil }
}

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Lifecycle User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

async function configureMail(cleanup: (fn: () => void) => void): Promise<void> {
  const settingsService = await app.container.make(MailSettingsService)
  const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
  cleanup(restoreEnv)
  cleanup(() => settingsService.clearCache())
}

async function queuedMailJobs(userId: string, messageKey: string): Promise<any[]> {
  const queue = (await app.container.make('queue')) as any
  const jobs = await queue
    .getQueue('outbound')
    .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
  return jobs.filter(
    (job: any) => job.data?.data?.userId === userId && job.data?.data?.messageKey === messageKey
  )
}

async function waitForQueuedMailJob(userId: string, messageKey: string): Promise<any> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const jobs = await queuedMailJobs(userId, messageKey)
    if (jobs.length >= 1) return jobs[0]
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for queued "${messageKey}" job`)
}

async function logsFor(userId: string, action: string): Promise<ActivityLog[]> {
  return ActivityLog.query().where('user_id', userId).where('action', action)
}

async function captureRejection(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn()
  } catch (error: any) {
    return error
  }
  throw new Error('Expected operation to reject, but it succeeded')
}

test.group('Account lifecycle service (K023)', (group) => {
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

  test('AC1: timed pause sets status/pausedUntil and logs; helper reads expired pause as resumed', async ({
    assert,
  }) => {
    const lifecycle = await app.container.make(AccountLifecycleService)
    const user = await makeUser('pause-timed@test.local')
    const until = DateTime.now().plus({ hours: 24 })

    const paused = await lifecycle.pauseAssistant({ userId: user.id, via: 'dashboard' }, until)
    assert.equal(paused.status, 'paused')
    assert.isNotNull(paused.pausedUntil)
    assert.approximately(paused.pausedUntil!.toMillis(), until.toMillis(), 5_000)
    assert.isTrue(isAssistantPaused(pauseStateOf(paused)))
    assert.isTrue(lifecycle.isAssistantPaused(pauseStateOf(paused)))

    const logs = await logsFor(user.id, 'account.assistant_paused')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].result, 'success')

    // ACC-13: once pausedUntil passes, the pause reads as resumed even
    // before the sweep persists it.
    assert.isFalse(isAssistantPaused(pauseStateOf(paused), until.plus({ seconds: 1 })))
    assert.isTrue(isAssistantPaused(pauseStateOf(paused), until.minus({ seconds: 1 })))
    assert.isFalse(isAssistantPaused({ status: 'active', pausedUntil: until }))
  })

  test('AC1: indefinite pause has no pausedUntil, survives time, and manual resume restores active', async ({
    assert,
  }) => {
    const lifecycle = await app.container.make(AccountLifecycleService)
    const user = await makeUser('pause-indefinite@test.local')

    const paused = await lifecycle.pauseAssistant({ userId: user.id, via: 'dashboard' }, null)
    assert.equal(paused.status, 'paused')
    assert.isNull(paused.pausedUntil)
    assert.isTrue(isAssistantPaused(pauseStateOf(paused), DateTime.now().plus({ years: 5 })))

    const resumed = await lifecycle.resumeAssistant({ userId: user.id, via: 'dashboard' })
    assert.equal(resumed.status, 'active')
    assert.isNull(resumed.pausedUntil)
    assert.isFalse(isAssistantPaused(pauseStateOf(resumed)))

    const logs = await logsFor(user.id, 'account.assistant_resumed')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'user')
  })

  test('AC1: resumeExpiredPauses sweeps only expired timed pauses and logs automatic resumes', async ({
    assert,
  }) => {
    const lifecycle = await app.container.make(AccountLifecycleService)
    const expiredUser = await makeUser('pause-expired@test.local')
    const indefiniteUser = await makeUser('pause-indefinite-sweep@test.local')
    const futureUser = await makeUser('pause-future@test.local')

    await lifecycle.pauseAssistant(
      { userId: expiredUser.id, via: 'dashboard' },
      DateTime.now().minus({ minutes: 5 })
    )
    await lifecycle.pauseAssistant({ userId: indefiniteUser.id, via: 'dashboard' }, null)
    await lifecycle.pauseAssistant(
      { userId: futureUser.id, via: 'dashboard' },
      DateTime.now().plus({ days: 1 })
    )

    const count = await lifecycle.resumeExpiredPauses()
    assert.equal(count, 1)

    const expiredFresh = await User.findOrFail(expiredUser.id)
    assert.equal(expiredFresh.status, 'active')
    assert.isNull(expiredFresh.pausedUntil)
    const indefiniteFresh = await User.findOrFail(indefiniteUser.id)
    assert.equal(indefiniteFresh.status, 'paused')
    const futureFresh = await User.findOrFail(futureUser.id)
    assert.equal(futureFresh.status, 'paused')

    const logs = await logsFor(expiredUser.id, 'account.assistant_resumed')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'automatic')
    assert.lengthOf(await logsFor(indefiniteUser.id, 'account.assistant_resumed'), 0)
  })

  test('AC1: resumeExpiredPause returns true only for the call that persists the resume (K023-R1)', async ({
    assert,
  }) => {
    const lifecycle = await app.container.make(AccountLifecycleService)
    const user = await makeUser('pause-resume-once@test.local')
    const actor = { userId: user.id, via: 'dashboard' as const }

    // Manually resumed first: the lazy expiry check must not resume
    // again or write a second log.
    await lifecycle.pauseAssistant(actor, DateTime.now().minus({ minutes: 5 }))
    await lifecycle.resumeAssistant(actor)
    assert.isFalse(await lifecycle.resumeExpiredPause(user.id))

    let resumedLogs = await logsFor(user.id, 'account.assistant_resumed')
    assert.lengthOf(resumedLogs, 1)
    assert.equal(resumedLogs[0].decisionSource, 'user')

    // Expired again: first check persists and returns true, the
    // second is a no-op returning false with no duplicate log.
    await lifecycle.pauseAssistant(actor, DateTime.now().minus({ minutes: 5 }))
    assert.isTrue(await lifecycle.resumeExpiredPause(user.id))
    assert.isFalse(await lifecycle.resumeExpiredPause(user.id))

    resumedLogs = await logsFor(user.id, 'account.assistant_resumed')
    assert.lengthOf(resumedLogs, 2)
    const automatic = resumedLogs.filter((log) => log.decisionSource === 'automatic')
    assert.lengthOf(automatic, 1)
    const fresh = await User.findOrFail(user.id)
    assert.equal(fresh.status, 'active')
  })

  test('AC2: closeAccount stamps purge_after from the configured grace, revokes all devices, logs and queues a tokenless email', async ({
    assert,
    cleanup,
  }) => {
    await configureMail(cleanup)
    const lifecycle = await app.container.make(AccountLifecycleService)
    const lifecycleSettings = await app.container.make(LifecycleSettingsService)
    const devices = await app.container.make(DeviceService)
    const user = await makeUser('close@test.local')
    const admin = await makeUser('close-admin@test.local')

    await lifecycleSettings.save({ userId: admin.id, via: 'admin' }, { closureGraceDays: 7 })

    // A live pause must be cleared by the closure.
    await lifecycle.pauseAssistant({ userId: user.id, via: 'dashboard' }, null)
    const currentDeviceId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })
    const otherDeviceId = await devices.registerSignIn(user.id, {
      userAgent: CHROME_WINDOWS_UA,
      ip: null,
    })

    const now = DateTime.now()
    const closed = await lifecycle.closeAccount({ userId: user.id, via: 'dashboard' }, now)

    assert.equal(closed.status, 'closed')
    assert.isNotNull(closed.closedAt)
    assert.approximately(closed.closedAt!.toMillis(), now.toMillis(), 5_000)
    assert.isNotNull(closed.purgeAfter)
    assert.approximately(closed.purgeAfter!.toMillis(), now.plus({ days: 7 }).toMillis(), 5_000)
    assert.isNull(closed.pausedUntil)

    for (const deviceId of [currentDeviceId, otherDeviceId]) {
      const device = await UserDevice.findOrFail(deviceId)
      assert.isNotNull(device.revokedAt)
      assert.isFalse(await devices.verifyAndTouchSessionDevice(user.id, deviceId))
    }

    const logs = await logsFor(user.id, 'account.closed')
    assert.lengthOf(logs, 1)

    const job = await waitForQueuedMailJob(user.id, 'account_closed_notice')
    const payload = job.data?.data
    assert.equal(payload.userId, user.id)
    assert.deepEqual(payload.params, {})
    assert.notInclude(JSON.stringify(payload), 'token')
    assert.notInclude(JSON.stringify(payload), 'secret')
  })

  test('AC3: reopen within grace restores active with stamps cleared, logs and queues a tokenless email', async ({
    assert,
    cleanup,
  }) => {
    await configureMail(cleanup)
    const lifecycle = await app.container.make(AccountLifecycleService)
    const user = await makeUser('reopen@test.local')

    await lifecycle.closeAccount({ userId: user.id, via: 'dashboard' })
    const reopened = await lifecycle.reopenAccount({ userId: user.id, via: 'dashboard' })

    assert.equal(reopened.status, 'active')
    assert.isNull(reopened.closedAt)
    assert.isNull(reopened.purgeAfter)
    assert.isNull(reopened.pausedUntil)

    const logs = await logsFor(user.id, 'account.reopened')
    assert.lengthOf(logs, 1)

    const job = await waitForQueuedMailJob(user.id, 'account_reopened_notice')
    const payload = job.data?.data
    assert.equal(payload.userId, user.id)
    assert.deepEqual(payload.params, {})
    assert.notInclude(JSON.stringify(payload), 'token')
  })

  test('AC3: reopen after purge_after is rejected, and reopening a non-closed account is rejected', async ({
    assert,
  }) => {
    const lifecycle = await app.container.make(AccountLifecycleService)
    const user = await makeUser('reopen-expired@test.local')

    await lifecycle.closeAccount({ userId: user.id, via: 'dashboard' })
    const closed = await User.findOrFail(user.id)
    closed.merge({ purgeAfter: DateTime.now().minus({ days: 1 }) })
    await closed.save()

    const expiredError = await captureRejection(() =>
      lifecycle.reopenAccount({ userId: user.id, via: 'dashboard' })
    )
    assert.equal(expiredError.code, 'ACCOUNT_CLOSURE_EXPIRED')
    const stillClosed = await User.findOrFail(user.id)
    assert.equal(stillClosed.status, 'closed')
    assert.lengthOf(await logsFor(user.id, 'account.reopened'), 0)

    const activeUser = await makeUser('reopen-active@test.local')
    const notClosedError = await captureRejection(() =>
      lifecycle.reopenAccount({ userId: activeUser.id, via: 'dashboard' })
    )
    assert.equal(notClosedError.code, 'ACCOUNT_NOT_CLOSED')
  })

  test('AC2: lifecycle settings default to 30 days, save within 1..365, reject out-of-range, and log', async ({
    assert,
  }) => {
    const lifecycleSettings = await app.container.make(LifecycleSettingsService)
    const admin = await makeUser('lifecycle-admin@test.local')

    assert.deepEqual(await lifecycleSettings.getSettings(), { closureGraceDays: 30 })

    const below = await captureRejection(() =>
      lifecycleSettings.save({ userId: admin.id, via: 'admin' }, { closureGraceDays: 0 })
    )
    assert.exists(below)
    const above = await captureRejection(() =>
      lifecycleSettings.save({ userId: admin.id, via: 'admin' }, { closureGraceDays: 366 })
    )
    assert.exists(above)
    assert.deepEqual(await lifecycleSettings.getSettings(), { closureGraceDays: 30 })

    const saved = await lifecycleSettings.save(
      { userId: admin.id, via: 'admin' },
      { closureGraceDays: 45 }
    )
    assert.deepEqual(saved, { closureGraceDays: 45 })
    assert.equal(await lifecycleSettings.getClosureGraceDays(), 45)

    const logs = await logsFor(admin.id, 'settings.lifecycle_updated')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { closureGraceDays: 45 })
  })
})
