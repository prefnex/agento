import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import type { Redis } from 'ioredis'
import User from '#models/user'
import Message from '#models/message'
import ActivityLog from '#models/activity_log'
import Notification from '#models/notification'
import Monitor from '#models/monitor'
import Memory from '#models/memory'
import Task from '#models/task'
import Approval from '#models/approval'
import Reminder from '#models/reminder'
import MonitorService, {
  MONITOR_CHECK_JOB_NAME,
  monitorCheckJobId,
} from '#services/monitoring/monitor_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ConversationService from '#services/conversations/conversation_service'
import ApprovalService from '#services/approvals/approval_service'
import NotificationService from '#services/tasks/notification_service'
import ChannelIdentity from '#models/channel_identity'
import TaskRunnerService from '#services/tasks/task_runner_service'
import DeviceService from '#services/account/device_service'
import {
  CreateMonitorTool,
  ListMonitorsTool,
  StopMonitorTool,
  resolveMonitorToolDepsFromContainer,
} from '#agent/tools/monitor_tools'
import type { MonitorSource, MonitorState } from '#contracts/monitor_source'
import type { AssistantToolContext } from '#contracts/assistant_tool'
import type { Actor } from '#services/actor'
import InvalidMonitorRequestException from '#exceptions/monitoring/invalid_monitor_request_exception'

async function createUser(email: string, timezone = 'Africa/Cairo'): Promise<User> {
  return User.create({
    fullName: 'Monitors Tester',
    email,
    password: 'secret-password',
    timezone,
    locale: 'en',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

function ctxFor(user: User, conversationId: string): AssistantToolContext {
  return {
    userId: user.id,
    conversationId,
    taskId: '00000000-0000-7000-8000-000000000000',
    signal: new AbortController().signal,
  }
}

/** 2026-12-19 12:00 in Cairo (UTC+2 in December) = 10:00 UTC. */
const T0 = DateTime.fromISO('2026-12-19T10:00:00Z')

async function serviceWithClock(at: DateTime): Promise<{
  monitors: MonitorService
  setNow: (next: DateTime) => void
  restore: () => void
}> {
  const monitors = await app.container.make(MonitorService)
  let nowMs = at.toMillis()
  const restore = monitors.setClockForTesting(() => nowMs)
  return {
    monitors,
    setNow: (next: DateTime) => {
      nowMs = next.toMillis()
    },
    restore,
  }
}

/** Fake price source: value is the current fake price, triggered at/below threshold. */
class FakePriceSource implements MonitorSource {
  readonly kind = 'price'
  constructor(private readPrice: () => number) {}
  async resolve(monitor: Monitor): Promise<MonitorState> {
    const condition = monitor.condition as { threshold?: number }
    const price = this.readPrice()
    const threshold = typeof condition.threshold === 'number' ? condition.threshold : 0
    return {
      value: String(price),
      stateText: `price:${price}`,
      triggered: price <= threshold,
    }
  }
}

function notificationText(row: Notification): string {
  const payload = row.payload
  return typeof payload?.text === 'string' ? payload.text : ''
}

function activityTaskId(row: ActivityLog): string {
  const params = row.params
  return typeof params?.taskId === 'string' ? params.taskId : ''
}

async function notificationsFor(userId: string, kind: string): Promise<Notification[]> {
  return Notification.query()
    .where('user_id', userId)
    .where('kind', kind)
    .orderBy('created_at', 'asc')
}

test.group('Monitoring engine (K057)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('MON-06: date monitor alerts at the threshold day; unchanged recheck stays silent', async ({
    assert,
  }) => {
    const user = await createUser('monitors-date@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2026-12-21', thresholdDays: 1, label: 'Visa renewal' },
      })
      assert.equal(monitor.status, 'active')
      // MON-03 default: ends 30 days out (instance monitor_default_days).
      assert.equal(monitor.endsAt?.toMillis(), T0.plus({ days: 30 }).toMillis())
      // K057-R3: last_state_text carries the human value (target date),
      // while dedupe still keys on the internal bucket state text.
      assert.equal(monitor.lastStateText, '2026-12-21')

      // Threshold day arrives (Dec 20, Cairo): 1 day remaining.
      setNow(DateTime.fromISO('2026-12-20T10:00:00Z'))
      const first = await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!)
      assert.equal(first, 'triggered')
      const alerts = await notificationsFor(user.id, 'monitor.alert')
      assert.lengthOf(alerts, 1)
      assert.include(notificationText(alerts[0]), 'Visa renewal')

      // Same bucket rechecked: silence, no second alert (MON-06).
      const current = await monitors.getForUser(user.id, monitor.id)
      assert.equal(current.lastStateText, '2026-12-21')
      const again = await monitors.checkMonitor(monitor.id, current.nextCheckAt!.toISO()!)
      assert.equal(again, 'checked')
      assert.lengthOf(await notificationsFor(user.id, 'monitor.alert'), 1)
    } finally {
      restore()
    }
  })

  test('MON-03: pre-expiry ask sent once in the warn window; no answer stops at ends_at', async ({
    assert,
  }) => {
    const user = await createUser('monitors-expiry@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const endsAt = T0.plus({ days: 10 })
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-06-01', thresholdDays: 0, label: 'Passport' },
        endsAt: endsAt.toISO()!,
      })

      // Warn window opens 3 days before the end (default): the ask lands
      // in the main conversation and as a notification, exactly once.
      setNow(endsAt.minus({ days: 3 }))
      const asked = await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!)
      assert.equal(asked, 'checked')
      const afterAsk = await monitors.getForUser(user.id, monitor.id)
      assert.exists(afterAsk.expiryAskedAt)
      const asks = await notificationsFor(user.id, 'monitor.expiry_ask')
      assert.lengthOf(asks, 1)
      assert.include(notificationText(asks[0]), 'Passport')
      const conversations = await app.container.make(ConversationService)
      const conversation = await conversations.getOrProvisionMain(user.id)
      const messages = await Message.query()
        .where('conversation_id', conversation.id)
        .where('role', 'system')
      assert.lengthOf(
        messages.filter((m) => (m.content ?? '').includes('Passport')),
        1
      )

      // A second check inside the window does not re-ask.
      const again = await monitors.checkMonitor(monitor.id, afterAsk.nextCheckAt!.toISO()!)
      assert.equal(again, 'checked')
      assert.lengthOf(await notificationsFor(user.id, 'monitor.expiry_ask'), 1)

      // No extension answer by ends_at: the monitor stops (MON-03/AC3).
      setNow(endsAt.plus({ hours: 1 }))
      const current = await monitors.getForUser(user.id, monitor.id)
      const expired = await monitors.checkMonitor(monitor.id, current.nextCheckAt!.toISO()!)
      assert.equal(expired, 'expired')
      const expiredRow = await monitors.getForUser(user.id, monitor.id)
      assert.equal(expiredRow.status, 'expired')

      const logs = await ActivityLog.query().where('user_id', user.id).orderBy('occurred_at', 'asc')
      const actions = logs.map((log) => log.action)
      assert.include(actions, 'monitor.created')
      assert.include(actions, 'monitor.expiry_asked')
      assert.include(actions, 'monitor.expired')
      for (const log of logs) {
        assert.notProperty(log.params as object, 'label', 'activity params stay metadata-only')
        assert.notProperty(log.params as object, 'stateText')
      }
    } finally {
      restore()
    }
  })

  test('instance monitor_default_days drives ends_at when set', async ({ assert }) => {
    const user = await createUser('monitors-defaultdays@test.local')
    const store = await app.container.make(InstanceSettingStoreService)
    await store.upsert('monitor_default_days', { days: 7 }, null)
    const { monitors, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-01-01', label: 'Short watch' },
      })
      assert.equal(monitor.endsAt?.toMillis(), T0.plus({ days: 7 }).toMillis())
    } finally {
      restore()
      await store.remove('monitor_default_days')
    }
  })

  test('MON-06/R1: two alerts in one bucket GROUP into one row delivered at bucket close; later bucket is separate', async ({
    assert,
  }) => {
    const user = await createUser('monitors-coalesce@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const first = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2026-12-21', thresholdDays: 5, label: 'First watch' },
      })
      const second = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2026-12-22', thresholdDays: 5, label: 'Second watch' },
      })
      const third = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2026-12-23', thresholdDays: 5, label: 'Third watch' },
      })

      // Both cross a fresh daily bucket inside the same 15-minute window.
      const windowStart = DateTime.fromISO('2026-12-20T10:00:00Z')
      setNow(windowStart)
      assert.equal(await monitors.checkMonitor(first.id, first.nextCheckAt!.toISO()!), 'triggered')
      assert.equal(
        await monitors.checkMonitor(second.id, second.nextCheckAt!.toISO()!),
        'triggered'
      )

      // GROUPED, not dropped: exactly one row carrying BOTH lines,
      // deliver_after pinned to the bucket close (10:15Z).
      const alerts = await notificationsFor(user.id, 'monitor.alert')
      assert.lengthOf(alerts, 1)
      const groupedText = notificationText(alerts[0])
      assert.include(groupedText, 'First watch')
      assert.include(groupedText, '2026-12-21')
      assert.include(groupedText, 'Second watch')
      assert.include(groupedText, '2026-12-22')
      assert.equal(alerts[0].deliverAfter.toMillis(), windowStart.plus({ minutes: 15 }).toMillis())
      assert.match(alerts[0].groupKey ?? '', /^monitor-alert:\d+$/)
      assert.isNull(alerts[0].deliveredAt)

      // Delivered exactly once after the window closes.
      const notifications = await app.container.make(NotificationService)
      const dueMs = windowStart.plus({ minutes: 16 }).toMillis()
      const restoreNotifications = notifications.setClockForTesting(() => dueMs)
      try {
        assert.equal(await notifications.deliverDue(), 1)
        assert.equal(await notifications.deliverDue(), 0)
      } finally {
        restoreNotifications()
      }
      const delivered = await Notification.findOrFail(alerts[0].id)
      assert.exists(delivered.deliveredAt)

      // A third alert in a LATER bucket lands in its own row.
      setNow(DateTime.fromISO('2026-12-20T10:16:00Z'))
      assert.equal(await monitors.checkMonitor(third.id, third.nextCheckAt!.toISO()!), 'triggered')
      const all = await notificationsFor(user.id, 'monitor.alert')
      assert.lengthOf(all, 2)
      assert.notEqual(all[1].groupKey, all[0].groupKey)
      assert.include(notificationText(all[1]), 'Third watch')

      // Every trigger is on the activity record (metadata only).
      const triggered = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'monitor.triggered')
      assert.lengthOf(triggered, 3)
    } finally {
      restore()
    }
  })

  test('MON-04: triggered action without standing approval parks waiting_approval, never executes', async ({
    assert,
  }) => {
    const user = await createUser('monitors-park@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: {
          targetDate: '2026-12-21',
          thresholdDays: 1,
          label: 'Gold price',
          action: {
            title: 'Buy gold',
            steps: [{ kind: 'approval', title: 'Buy gold', input: { counterparty: 'shop' } }],
          },
        },
      })

      setNow(DateTime.fromISO('2026-12-20T10:00:00Z'))
      assert.equal(
        await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!),
        'triggered'
      )

      const routed = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'monitor.action_routed')
        .first()
      assert.exists(routed)
      const taskId = activityTaskId(routed!)

      const runner = await app.container.make(TaskRunnerService)
      await runner.dispatchTask(taskId)

      const task = await Task.findOrFail(taskId)
      assert.equal(task.status, 'waiting_approval')
      const approvals = await Approval.query().where('user_id', user.id)
      assert.lengthOf(approvals, 1)
      assert.equal(approvals[0].status, 'pending')
      assert.isNull(approvals[0].standingApprovalId)
    } finally {
      restore()
    }
  })

  test('MON-04: triggered action with a matching standing approval proceeds via a task and completes', async ({
    assert,
  }) => {
    const user = await createUser('monitors-standing@test.local')
    const approvals = await app.container.make(ApprovalService)
    await approvals.createStandingApproval(actorFor(user), {
      actionType: 'approval',
      counterparty: 'shop',
    })
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: {
          targetDate: '2026-12-21',
          thresholdDays: 1,
          label: 'Gold price',
          action: {
            title: 'Buy gold',
            steps: [{ kind: 'approval', title: 'Buy gold', input: { counterparty: 'shop' } }],
          },
        },
      })

      setNow(DateTime.fromISO('2026-12-20T10:00:00Z'))
      assert.equal(
        await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!),
        'triggered'
      )

      const routed = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'monitor.action_routed')
        .first()
      const taskId = activityTaskId(routed!)
      const runner = await app.container.make(TaskRunnerService)
      await runner.dispatchTask(taskId)

      const task = await Task.findOrFail(taskId)
      assert.equal(task.status, 'completed')
      const rows = await Approval.query().where('user_id', user.id)
      assert.lengthOf(rows, 1)
      assert.equal(rows[0].status, 'approved')
      assert.exists(rows[0].standingApprovalId)
    } finally {
      restore()
    }
  })

  test('MON-01 contract: fake price source alerts only on change past threshold; check_every floor applies', async ({
    assert,
  }) => {
    const user = await createUser('monitors-price@test.local')
    let price = 90
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    monitors.registerSource(new FakePriceSource(() => price))
    const store = await app.container.make(InstanceSettingStoreService)
    await store.upsert('monitor_min_check_minutes', { minutes: 15 }, null)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'price',
        condition: { threshold: 100, label: 'Gold gram' },
        checkEveryMinutes: 1,
      })
      // Floor: 1 requested minute becomes 15; first check lands 15 out.
      assert.equal(await monitors.checkEveryMinutesOf(monitor), 15)
      assert.equal(monitor.nextCheckAt?.toMillis(), T0.plus({ minutes: 15 }).toMillis())
      assert.lengthOf(await notificationsFor(user.id, 'monitor.alert'), 0)

      // Unchanged value: silence.
      setNow(T0.plus({ minutes: 15 }))
      assert.equal(
        await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!),
        'checked'
      )
      assert.lengthOf(await notificationsFor(user.id, 'monitor.alert'), 0)

      // Changed value past the threshold: one alert.
      price = 80
      const current = await monitors.getForUser(user.id, monitor.id)
      setNow(T0.plus({ minutes: 30 }))
      assert.equal(
        await monitors.checkMonitor(monitor.id, current.nextCheckAt!.toISO()!),
        'triggered'
      )
      const alerts = await notificationsFor(user.id, 'monitor.alert')
      assert.lengthOf(alerts, 1)
      assert.include(notificationText(alerts[0]), 'Gold gram')
    } finally {
      restore()
      await store.remove('monitor_min_check_minutes')
    }
  })

  test('honest refusal: unknown source kind and bad date condition persist nothing', async ({
    assert,
  }) => {
    const user = await createUser('monitors-refused@test.local')
    const { monitors, restore } = await serviceWithClock(T0)
    try {
      await assert.rejects(
        () =>
          monitors.createMonitor(actorFor(user), {
            kind: 'change',
            condition: { label: 'Anything' },
          }),
        InvalidMonitorRequestException
      )
      await assert.rejects(
        () =>
          monitors.createMonitor(actorFor(user), {
            kind: 'date',
            condition: { targetDate: 'not-a-date' },
          }),
        InvalidMonitorRequestException
      )
      assert.lengthOf(await Monitor.query().where('user_id', user.id), 0)
    } finally {
      restore()
    }
  })

  test('MON-05: digest off by default; on with time+sections it fires with chosen sections only', async ({
    assert,
  }) => {
    const user = await createUser('monitors-digest@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const digestNow = await monitors.getDigest(user.id)
      assert.isFalse(digestNow.enabled)

      const digest = await monitors.setDigest(actorFor(user), {
        enabled: true,
        time: '12:00',
        sections: ['reminders', 'tasks', 'commitments', 'approvals', 'bogus-section'],
      })
      assert.isTrue(digest.enabled)
      const row = await Monitor.findOrFail(digest.monitorId!)
      // Fires at the chosen Cairo wall time (12:00 = 10:00Z), next day from T0 noon.
      assert.equal(row.nextCheckAt?.toMillis(), DateTime.fromISO('2026-12-20T10:00:00Z').toMillis())

      // Seed the day's data: one reminder, one open task, one commitment, one pending approval.
      const conversations = await app.container.make(ConversationService)
      const main = await conversations.getOrProvisionMain(user.id)
      await Reminder.create({
        userId: user.id,
        conversationId: main.id,
        kind: 'self',
        body: 'Call the dentist',
        recurrence: null,
        timezone: 'Africa/Cairo',
        nextFireAt: DateTime.fromISO('2026-12-20T15:00:00Z'),
        snoozedUntil: null,
        approvalId: null,
        status: 'active',
      })
      await Memory.create({
        userId: user.id,
        type: 'commitment',
        content: 'Pay the electricity bill',
        sensitive: false,
        source: 'dashboard',
        sourceMessageId: null,
        sourceConnectionId: null,
        confirmedAt: T0,
      })
      const task = await Task.create({
        userId: user.id,
        conversationId: main.id,
        goalId: null,
        title: 'Renew the passport',
        status: 'queued',
        // The doorway list only surfaces planner tasks (K052/K053).
        plan: { source: 'planner', version: 1, steps: [] },
        pausedReason: null,
        startedAt: null,
        finishedAt: null,
        unitsSpent: '0',
      })
      await Approval.create({
        userId: user.id,
        taskId: task.id,
        taskStepId: task.id,
        standingApprovalId: null,
        actionType: 'approval',
        payload: {},
        payloadHash: Buffer.alloc(32),
        targetAccount: null,
        recipient: null,
        amountMinor: null,
        currency: null,
        reversible: false,
        status: 'pending',
        decidedVia: null,
        decidedChannelIdentityId: null,
        decidedAt: null,
        expiresAt: T0.plus({ days: 1 }),
      })

      setNow(DateTime.fromISO('2026-12-20T10:00:00Z'))
      const outcome = await monitors.checkMonitor(row.id, row.nextCheckAt!.toISO()!)
      assert.equal(outcome, 'digest_sent')

      const digests = await notificationsFor(user.id, 'monitor.digest')
      assert.lengthOf(digests, 1)
      const text = notificationText(digests[0])
      assert.include(text, 'Call the dentist')
      assert.include(text, 'Renew the passport')
      assert.include(text, 'Pay the electricity bill')
      assert.include(text, '1 approval(s) waiting')
      assert.notInclude(text, 'bogus-section')

      const after = await monitors.getDigest(user.id)
      assert.isTrue(after.enabled)

      // Off again: the row disappears (no row = off).
      await monitors.setDigest(actorFor(user), { enabled: false })
      const digestOff = await monitors.getDigest(user.id)
      assert.isFalse(digestOff.enabled)
      assert.isNull(await Monitor.find(row.id))
    } finally {
      restore()
    }
  })

  test('Q-06: after a Redis wipe the reconciler rebuilds monitor schedules from next_check_at', async ({
    assert,
  }) => {
    const user = await createUser('monitors-reconcile@test.local')
    const { monitors, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-01-05', label: 'Reconcile me' },
      })
      const queue = await app.container.make('queue')
      const jobId = monitorCheckJobId(monitor.id, monitor.nextCheckAt!)
      await queue.removeJob(MONITOR_CHECK_JOB_NAME, jobId).catch(() => false)
      assert.isUndefined(await queue.getJobState(MONITOR_CHECK_JOB_NAME, jobId))

      const enqueued = await monitors.reconcileSchedules()
      assert.isAtLeast(enqueued, 1)
      const state = await queue.getJobState(MONITOR_CHECK_JOB_NAME, jobId)
      assert.exists(state)
      assert.notEqual(state, 'completed')

      const again = await monitors.reconcileSchedules()
      assert.equal(again, 0)
    } finally {
      restore()
    }
  })

  test('R2: reconciler re-enqueues when the live job row is in failed state (monitor not stuck)', async ({
    assert,
  }) => {
    const user = await createUser('monitors-reconcile-failed@test.local')
    const { monitors, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-01-05', label: 'Failed job watch' },
      })
      const queue = await app.container.make('queue')
      const jobId = monitorCheckJobId(monitor.id, monitor.nextCheckAt!)
      const raw = queue.getQueue('background')
      const job = await raw.getJob(jobId)
      assert.exists(job)
      // Move the job to the failed set directly in Redis (no worker
      // in tests): zrem from delayed/wait, zadd to failed.
      // Library-internal seam: BullMQ's backend wraps the shared
      // ioredis client the app already negotiated (no public getter).
      const backend = (raw as unknown as { backend: { client: Promise<Redis> } }).backend
      const client = await backend.client
      await client.zrem('bull:background:delayed', jobId)
      await client.lrem('bull:background:wait', 0, jobId)
      await client.zadd('bull:background:failed', Date.now(), jobId)
      await client.hset(`bull:background:${jobId}`, 'failedReason', 'Error: test failure')
      assert.equal(await queue.getJobState(MONITOR_CHECK_JOB_NAME, jobId), 'failed')

      const enqueued = await monitors.reconcileSchedules()
      assert.isAtLeast(enqueued, 1)
      const state = await queue.getJobState(MONITOR_CHECK_JOB_NAME, jobId)
      assert.exists(state)
      assert.notEqual(state, 'failed')
      assert.notEqual(state, 'completed')

      const again = await monitors.reconcileSchedules()
      assert.equal(again, 0)
      await raw
        .getJob(jobId)
        .then((live) => live?.remove())
        .catch(() => false)
    } finally {
      restore()
    }
  })

  test('R4: warn window already open at creation pulls first check to now+1min so the ask fires (no silent expiry)', async ({
    assert,
  }) => {
    const user = await createUser('monitors-r4@test.local')
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-06-01', thresholdDays: 0, label: 'Short fuse' },
        endsAt: T0.plus({ hours: 14 }).toISO()!,
        checkEveryMinutes: 1440,
      })
      // Warn window (3 days) opened long before creation: first check
      // is one minute out, NOT ends_at fourteen hours away.
      assert.equal(monitor.nextCheckAt?.toMillis(), T0.plus({ minutes: 1 }).toMillis())

      setNow(T0.plus({ minutes: 1 }))
      const outcome = await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!)
      assert.equal(outcome, 'checked')
      const after = await monitors.getForUser(user.id, monitor.id)
      assert.equal(after.status, 'active')
      assert.exists(after.expiryAskedAt)
      assert.lengthOf(await notificationsFor(user.id, 'monitor.expiry_ask'), 1)
    } finally {
      restore()
    }
  })

  test('R5: expiry ask sends channel buttons (monitor_extend/monitor_stop) and callbacks answer them', async ({
    assert,
  }) => {
    const user = await createUser('monitors-r5@test.local')
    const stranger = await createUser('monitors-r5-stranger@test.local')
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: '999001',
      displayName: 'Ask Owner',
      notificationsEnabled: true,
      approvalsEnabled: true,
    })
    const { monitors, setNow, restore } = await serviceWithClock(T0)
    try {
      const monitor = await monitors.createMonitor(actorFor(user), {
        kind: 'date',
        condition: { targetDate: '2027-06-01', thresholdDays: 0, label: 'Button watch' },
        endsAt: T0.plus({ hours: 14 }).toISO()!,
      })

      setNow(T0.plus({ minutes: 1 }))
      assert.equal(
        await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!),
        'checked'
      )

      // The outbound send landed on the outbound queue carrying both buttons.
      const queue = await app.container.make('queue')
      const raw = queue.getQueue('outbound')
      const jobs = await raw.getJobs(['waiting', 'delayed', 'prioritized'], 0, 100)
      const found = jobs.find((job) => {
        const data = job.data as { data?: { deliveryKey?: string } }
        return data.data?.deliveryKey?.startsWith(`monitor-expiry-ask:${monitor.id}:`) === true
      })
      assert.exists(found)
      const payload = (found!.data as { data: { buttons?: Array<{ callbackData: string }> } }).data
      const callbackData = (payload.buttons ?? []).map((button) => button.callbackData)
      assert.include(callbackData, `monitor_extend:${monitor.id}`)
      assert.include(callbackData, `monitor_stop:${monitor.id}`)
      await found!.remove().catch(() => false)

      // Button presses decide as the owner; foreign presses are ignored.
      const extended = await monitors.handleChannelCallback({
        userId: user.id,
        callbackData: `monitor_extend:${monitor.id}`,
      })
      assert.equal(extended.outcome, 'extended')
      const afterExtend = await monitors.getForUser(user.id, monitor.id)
      assert.isTrue(afterExtend.endsAt!.toMillis() > T0.plus({ hours: 14 }).toMillis())

      const foreign = await monitors.handleChannelCallback({
        userId: stranger.id,
        callbackData: `monitor_stop:${monitor.id}`,
      })
      assert.equal(foreign.outcome, 'ignored')

      const stopped = await monitors.handleChannelCallback({
        userId: user.id,
        callbackData: `monitor_stop:${monitor.id}`,
      })
      assert.equal(stopped.outcome, 'stopped')
      const stoppedRow = await monitors.getForUser(user.id, monitor.id)
      assert.equal(stoppedRow.status, 'stopped')
    } finally {
      restore()
    }
  })

  test('chat tools: create_monitor / list_monitors / stop_monitor round-trip; foreign stop is not_found', async ({
    assert,
  }) => {
    const user = await createUser('monitors-tools@test.local')
    const stranger = await createUser('monitors-tools-stranger@test.local')
    const { monitors, restore } = await serviceWithClock(T0)
    try {
      const conversations = await app.container.make(ConversationService)
      const main = await conversations.getOrProvisionMain(user.id)
      const create = new CreateMonitorTool(resolveMonitorToolDepsFromContainer)
      const list = new ListMonitorsTool(resolveMonitorToolDepsFromContainer)
      const stop = new StopMonitorTool(resolveMonitorToolDepsFromContainer)

      const created = (await create.execute(ctxFor(user, main.id), {
        kind: 'date',
        condition: { targetDate: '2026-12-25', thresholdDays: 2, label: 'Flight' },
      })) as { outcome: string; monitorId: string }
      assert.equal(created.outcome, 'created')

      const listed = (await list.execute(ctxFor(user, main.id), {})) as {
        monitors: Array<{ monitorId: string }>
      }
      assert.lengthOf(listed.monitors, 1)
      assert.equal(listed.monitors[0].monitorId, created.monitorId)

      const stopped = (await stop.execute(ctxFor(user, main.id), {
        monitorId: created.monitorId,
      })) as { outcome: string; status: string }
      assert.equal(stopped.outcome, 'stopped')
      assert.equal(stopped.status, 'stopped')

      const foreign = (await stop.execute(ctxFor(stranger, main.id), {
        monitorId: created.monitorId,
      })) as { outcome: string }
      assert.equal(foreign.outcome, 'not_found')
      void monitors
    } finally {
      restore()
    }
  })
})

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

test.group('Schedule page monitors + summaries tabs (K057)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('dashboard renders monitor rows and digest state; stop/extend/digest endpoints work', async ({
    assert,
    client,
  }) => {
    const user = await createUser('monitors-page@test.local')
    const session = await authSessionFor(user)
    const monitors = await app.container.make(MonitorService)
    const monitor = await monitors.createMonitor(actorFor(user), {
      kind: 'date',
      condition: { targetDate: '2027-02-01', thresholdDays: 3, label: 'License expiry' },
    })

    const page = await client.get('/schedule').withSession(session).withInertia()
    page.assertStatus(200)
    const props = page.inertiaProps as {
      monitors: Array<{ id: string; label: string; conditionSummary: string; status: string }>
      digest: { enabled: boolean }
    }
    assert.lengthOf(props.monitors, 1)
    assert.equal(props.monitors[0].label, 'License expiry')
    assert.include(props.monitors[0].conditionSummary, '3')
    assert.isFalse(props.digest.enabled)

    const extended = await client
      .post(`/schedule/monitors/${monitor.id}/extend`)
      .withSession(session)
      .withCsrfToken()
      .form({})
      .redirects(0)
    extended.assertStatus(302)
    const afterExtend = await monitors.getForUser(user.id, monitor.id)
    assert.isTrue(afterExtend.endsAt!.toMillis() > monitor.endsAt!.toMillis())

    const digestPost = await client
      .post('/schedule/digest')
      .withSession(session)
      .withCsrfToken()
      .form({ enabled: 'true', time: '08:00', sections: ['reminders', 'approvals'] })
      .redirects(0)
    digestPost.assertStatus(302)
    const digest = await monitors.getDigest(user.id)
    assert.isTrue(digest.enabled)
    assert.equal(digest.time, '08:00')
    assert.deepEqual(digest.sections, ['reminders', 'approvals'])

    const stopped = await client
      .post(`/schedule/monitors/${monitor.id}/stop`)
      .withSession(session)
      .withCsrfToken()
      .form({})
      .redirects(0)
    stopped.assertStatus(302)
    const stoppedRow = await monitors.getForUser(user.id, monitor.id)
    assert.equal(stoppedRow.status, 'stopped')
  })

  test('foreign monitor ids 404 on stop/extend (existence hiding)', async ({ assert, client }) => {
    const user = await createUser('monitors-page-owner@test.local')
    const stranger = await createUser('monitors-page-stranger@test.local')
    const session = await authSessionFor(stranger)
    const monitors = await app.container.make(MonitorService)
    const monitor = await monitors.createMonitor(actorFor(user), {
      kind: 'date',
      condition: { targetDate: '2027-02-01', label: 'Not yours' },
    })

    const stop = await client
      .post(`/schedule/monitors/${monitor.id}/stop`)
      .withSession(session)
      .withCsrfToken()
      .form({})
      .redirects(0)
    stop.assertStatus(404)
    const activeRow = await monitors.getForUser(user.id, monitor.id)
    assert.equal(activeRow.status, 'active')
  })
})
