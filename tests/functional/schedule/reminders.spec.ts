import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import Message from '#models/message'
import ActivityLog from '#models/activity_log'
import Reminder from '#models/reminder'
import ReminderService, {
  nextFireAfter,
  REMINDER_FIRE_JOB_NAME,
  REMINDERS_MAX_ACTIVE_SETTING_KEY,
  reminderOccurrenceJobId,
} from '#services/schedule/reminder_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ConversationService from '#services/conversations/conversation_service'
import ChatsService from '#services/chats/chats_service'
import {
  CancelReminderTool,
  CreateReminderTool,
  ListRemindersTool,
  SnoozeReminderTool,
  resolveReminderToolDepsFromContainer,
} from '#agent/tools/reminder_tools'
import type { AssistantToolContext } from '#contracts/assistant_tool'
import type { Actor } from '#services/actor'
import ReminderNotFoundException from '#exceptions/schedule/reminder_not_found_exception'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'

async function createUser(email: string, timezone = 'Africa/Cairo'): Promise<User> {
  return User.create({
    fullName: 'Reminders Tester',
    email,
    password: 'secret-password',
    timezone,
    locale: 'en',
  })
}

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to reject')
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
  reminders: ReminderService
  setNow: (next: DateTime) => void
  restore: () => void
}> {
  const reminders = await app.container.make(ReminderService)
  let nowMs = at.toMillis()
  const restore = reminders.setClockForTesting(() => nowMs)
  return {
    reminders,
    setNow: (next: DateTime) => {
      nowMs = next.toMillis()
    },
    restore,
  }
}

test.group('Reminders engine (K055)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: one-shot "tomorrow at 5" fires at that wall time in the user timezone', async ({
    assert,
  }) => {
    const user = await createUser('reminders-ac1@test.local')
    const { reminders, setNow, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'فكرني بكرة الساعة 5',
        fireAt: '2026-12-20T17:00',
      })
      assert.equal(reminder.status, 'active')
      assert.isNull(reminder.recurrence)
      // 17:00 Cairo (UTC+2) = 15:00 UTC.
      assert.equal(
        reminder.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-20T15:00:00Z').toMillis()
      )

      setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      const outcome = await reminders.fireReminder(reminder.id, '2026-12-20T15:00:00.000Z')
      assert.equal(outcome, 'fired')
      const fired = await reminders.getForUser(user.id, reminder.id)
      assert.equal(fired.status, 'done')

      // Replay of the same occurrence delivers nothing twice (Q-03).
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T15:00:00.000Z'), 'skipped')

      const logs = await ActivityLog.query().where('user_id', user.id).orderBy('occurred_at', 'asc')
      const actions = logs.map((log) => log.action)
      assert.include(actions, 'reminder.created')
      assert.include(actions, 'reminder.fired')
      assert.include(actions, 'reminder.done')
      for (const log of logs) {
        assert.notProperty(log.params as object, 'body', 'activity params carry id+kind only')
      }
    } finally {
      restore()
    }
  })

  test('AC2: "every first Thursday of the month" persists an RRULE landing on first Thursdays', async ({
    assert,
  }) => {
    const user = await createUser('reminders-ac2@test.local')
    const { reminders, setNow, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'كل أول خميس في الشهر الساعة 5',
        recurrence: 'RRULE:FREQ=MONTHLY;BYDAY=1TH;BYHOUR=17;BYMINUTE=0',
      })
      assert.equal(reminder.recurrence, 'RRULE:FREQ=MONTHLY;BYDAY=1TH;BYHOUR=17;BYMINUTE=0')
      // First Thursday of Jan 2027 is Jan 7; 17:00 Cairo = 15:00 UTC.
      assert.equal(
        reminder.nextFireAt?.toMillis(),
        DateTime.fromISO('2027-01-07T15:00:00Z').toMillis()
      )
      assert.equal(reminder.nextFireAt?.setZone('Africa/Cairo').weekday, 4) // Thursday

      setNow(DateTime.fromISO('2027-01-07T15:00:00Z'))
      assert.equal(await reminders.fireReminder(reminder.id, '2027-01-07T15:00:00.000Z'), 'fired')
      const advanced = await reminders.getForUser(user.id, reminder.id)
      // First Thursday of Feb 2027 is Feb 4.
      assert.equal(
        advanced.nextFireAt?.toMillis(),
        DateTime.fromISO('2027-02-04T15:00:00Z').toMillis()
      )
      assert.equal(advanced.status, 'active')

      // nextFireAfter anchors: DST spring-forward keeps wall time (US Eastern).
      const dst = nextFireAfter(
        'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
        DateTime.fromISO('2026-03-07T14:00:00Z'),
        'America/New_York'
      )
      assert.equal(dst?.toMillis(), DateTime.fromISO('2026-03-08T13:00:00Z').toMillis()) // 09:00 EDT
    } finally {
      restore()
    }
  })

  test('AC3: snoozing +1h defers exactly once; recurring cadence resumes after', async ({
    assert,
  }) => {
    const user = await createUser('reminders-ac3@test.local')
    const { reminders, setNow, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'Daily standup nudge',
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      })
      // Next: 2026-12-20 09:00 Cairo = 07:00 UTC.
      assert.equal(
        reminder.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-20T07:00:00Z').toMillis()
      )

      const snoozed = await reminders.snoozeReminder(actorFor(user), reminder.id, 60)
      assert.equal(
        snoozed.snoozedUntil?.toMillis(),
        DateTime.fromISO('2026-12-20T08:00:00Z').toMillis()
      )

      // The original-time job is superseded: no fire at 07:00.
      setNow(DateTime.fromISO('2026-12-20T07:00:00Z'))
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T07:00:00.000Z'), 'skipped')
      const stillActive = await reminders.getForUser(user.id, reminder.id)
      assert.equal(stillActive.status, 'active')

      // The deferred occurrence fires once at 08:00…
      setNow(DateTime.fromISO('2026-12-20T08:00:00Z'))
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T08:00:00.000Z'), 'fired')
      const after = await reminders.getForUser(user.id, reminder.id)
      assert.isNull(after.snoozedUntil)
      // …and cadence resumes from the original 09:00 schedule.
      assert.equal(
        after.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-21T07:00:00Z').toMillis()
      )

      // A replay of the deferred occurrence does not fire again.
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T08:00:00.000Z'), 'skipped')
    } finally {
      restore()
    }
  })

  test('AC3b: snoozing an already-fired one-shot re-arms it one interval later', async ({
    assert,
  }) => {
    const user = await createUser('reminders-ac3b@test.local')
    const { reminders, setNow, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'One shot',
        fireAt: '2026-12-19T13:00',
      })
      setNow(DateTime.fromISO('2026-12-19T11:00:00Z'))
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-19T11:00:00.000Z'), 'fired')
      const doneRow = await reminders.getForUser(user.id, reminder.id)
      assert.equal(doneRow.status, 'done')

      const rearmed = await reminders.snoozeReminder(actorFor(user), reminder.id, 60)
      assert.equal(rearmed.status, 'active')
      assert.equal(
        rearmed.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-19T12:00:00Z').toMillis()
      )
    } finally {
      restore()
    }
  })

  test('AC6: chat-created reminder shows its card; cancelling from the card works', async ({
    assert,
  }) => {
    const user = await createUser('reminders-card@test.local')
    const conversations = await app.container.make(ConversationService)
    const chats = await app.container.make(ChatsService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const createTool = new CreateReminderTool(resolveReminderToolDepsFromContainer)

    const tomorrow5Cairo = DateTime.now()
      .setZone('Africa/Cairo')
      .plus({ days: 1 })
      .set({ hour: 17, minute: 0, second: 0, millisecond: 0 })
      .toISO()!
    const created = (await createTool.execute(ctxFor(user, conversation.id), {
      body: 'فكرني بكرة الساعة 5',
      fireAt: tomorrow5Cairo,
    })) as { outcome: string; reminderId: string }
    assert.equal(created.outcome, 'created')

    // The create message carries the live reminder card stub.
    const stubMessage = await Message.query()
      .where('user_id', user.id)
      .where('conversation_id', conversation.id)
      .orderBy('created_at', 'desc')
      .first()
    assert.exists(stubMessage)
    assert.deepEqual(stubMessage!.card, { type: 'reminder', id: created.reminderId })

    const page = await chats.getHistoryPage(user.id, conversation.id)
    const cardMessage = page.messages.find((message) => message.card?.type === 'reminder')
    assert.exists(cardMessage)
    assert.equal(cardMessage!.card!.status, 'active')
    assert.equal(cardMessage!.card!.title, 'فكرني بكرة الساعة 5')
    assert.exists(cardMessage!.card!.nextFireAt)
    assert.equal(cardMessage!.card!.recurrenceLabel, 'Once')

    // Cancel (the card button's action) lands and the live card follows.
    const cancelTool = new CancelReminderTool(resolveReminderToolDepsFromContainer)
    const cancelled = (await cancelTool.execute(ctxFor(user, conversation.id), {
      reminderId: created.reminderId,
    })) as { outcome: string; status: string }
    assert.equal(cancelled.outcome, 'cancelled')
    const afterPage = await chats.getHistoryPage(user.id, conversation.id)
    const afterCard = afterPage.messages.find((message) => message.card?.type === 'reminder')
    assert.equal(afterCard!.card!.status, 'cancelled')

    // A foreign user's card resolves to the placeholder (existence hiding).
    const stranger = await createUser('reminders-card-stranger@test.local')
    await assert.rejects(() => chats.getHistoryPage(stranger.id, conversation.id), /not found/i)
  })

  test('Q-06: after a Redis wipe the reconciler re-schedules from the DB with correct next fire', async ({
    assert,
  }) => {
    const user = await createUser('reminders-reconcile@test.local')
    const { reminders, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'Reconcile me',
        fireAt: '2026-12-20T17:00',
      })
      const queue = await app.container.make('queue')
      const jobId = reminderOccurrenceJobId(reminder.id, reminder.nextFireAt!)
      // Simulate the wipe: drop whatever job the create path queued.
      await queue.removeJob(REMINDER_FIRE_JOB_NAME, jobId).catch(() => false)
      assert.isUndefined(await queue.getJobState(REMINDER_FIRE_JOB_NAME, jobId))

      const enqueued = await reminders.reconcileSchedules()
      assert.isAtLeast(enqueued, 1)
      const state = await queue.getJobState(REMINDER_FIRE_JOB_NAME, jobId)
      assert.exists(state)
      assert.notEqual(state, 'completed')

      // Idempotent: a second sweep while the job lives enqueues nothing new.
      const again = await reminders.reconcileSchedules()
      assert.equal(again, 0)
    } finally {
      restore()
      const queue = await app.container.make('queue').catch(() => null)
      await queue?.removeJob(REMINDER_FIRE_JOB_NAME, 'cleanup').catch(() => false)
    }
  })

  test('honest failure: badly-formed recurrence is refused, nothing persisted; tools ask to clarify', async ({
    assert,
  }) => {
    const user = await createUser('reminders-bad@test.local')
    const { reminders, restore } = await serviceWithClock(T0)
    try {
      await assert.rejects(
        () =>
          reminders.createReminder(actorFor(user), {
            body: 'Bad rule',
            recurrence: 'RRULE:FREQ=NOPE;BYHOUR=5',
          }),
        InvalidReminderRequestException
      )
      await assert.rejects(
        () =>
          reminders.createReminder(actorFor(user), {
            body: 'Garbage rule',
            recurrence: 'every blue moon please',
          }),
        InvalidReminderRequestException
      )
      const pastError = await captureError(() =>
        reminders.createReminder(actorFor(user), {
          body: 'Past',
          fireAt: '2026-12-19T09:00',
        })
      )
      assert.instanceOf(pastError, InvalidReminderRequestException)
      assert.equal((pastError as InvalidReminderRequestException).reason, 'fire_at_in_past')
      assert.lengthOf(await reminders.listRemindersForUser(user.id), 0)

      const conversations = await app.container.make(ConversationService)
      const conversation = await conversations.getOrProvisionMain(user.id)
      const createTool = new CreateReminderTool(resolveReminderToolDepsFromContainer)
      const refused = (await createTool.execute(ctxFor(user, conversation.id), {
        body: 'كل أول خميس في الشهر',
        recurrence: 'FREQ=MONTHLY;BYDAY=FIRSTTHURSDAY-ish',
      })) as { outcome: string; reason: string; instruction: string }
      assert.equal(refused.outcome, 'invalid_recurrence')
      assert.equal(refused.instruction, 'ask_user_to_clarify')
      assert.lengthOf(await reminders.listRemindersForUser(user.id), 0)
      assert.lengthOf(
        await Reminder.query().where('user_id', user.id),
        0,
        'nothing persisted on refusal'
      )
    } finally {
      restore()
    }
  })

  test('missed occurrences fire once on recovery and skip to the next future one (no storm)', async ({
    assert,
  }) => {
    const user = await createUser('reminders-missed@test.local')
    const { reminders, setNow, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'Daily 9am',
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      })
      // Worker down for three days; recovery fires the missed occurrence once.
      setNow(DateTime.fromISO('2026-12-23T10:00:00Z'))
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T07:00:00.000Z'), 'fired')
      const after = await reminders.getForUser(user.id, reminder.id)
      assert.equal(
        after.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-24T07:00:00Z').toMillis()
      )
      const firedLog = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'reminder.fired')
        .first()
      const firedParams = firedLog!.params as Record<string, unknown>
      assert.equal(firedParams.missed, true)
      // The skipped occurrences never deliver.
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-21T07:00:00.000Z'), 'skipped')
    } finally {
      restore()
    }
  })

  test('tools: list/snooze/cancel round-trip; foreign ids are invisible', async ({ assert }) => {
    const user = await createUser('reminders-tools@test.local')
    const stranger = await createUser('reminders-tools-stranger@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const ctx = ctxFor(user, conversation.id)

    const createTool = new CreateReminderTool(resolveReminderToolDepsFromContainer)
    const created = (await createTool.execute(ctx, {
      body: 'Call mum',
      recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=18;BYMINUTE=0',
    })) as { outcome: string; reminderId: string; nextFireAt: string }
    assert.equal(created.outcome, 'created')
    assert.exists(created.nextFireAt)

    const listTool = new ListRemindersTool(resolveReminderToolDepsFromContainer)
    const listed = (await listTool.execute(ctx, {})) as {
      reminders: Array<{ reminderId: string }>
    }
    assert.lengthOf(listed.reminders, 1)
    assert.equal(listed.reminders[0].reminderId, created.reminderId)

    const snoozeTool = new SnoozeReminderTool(resolveReminderToolDepsFromContainer)
    const snoozed = (await snoozeTool.execute(ctx, {
      reminderId: created.reminderId,
      minutes: 120,
    })) as { outcome: string }
    assert.equal(snoozed.outcome, 'snoozed')

    // Foreign snooze/cancel read as not found (existence hiding).
    const strangerSnooze = (await snoozeTool.execute(ctxFor(stranger, conversation.id), {
      reminderId: created.reminderId,
    })) as { outcome: string }
    assert.equal(strangerSnooze.outcome, 'not_found')

    const remindersSvc = await app.container.make(ReminderService)
    await assert.rejects(
      () => remindersSvc.getForUser(stranger.id, created.reminderId),
      ReminderNotFoundException
    )
    assert.lengthOf(await remindersSvc.listRemindersForUser(stranger.id), 0)
  })

  test('instance cap: reminders_max_active refuses over-limit creates (null = unlimited)', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('reminders-cap@test.local')
    const settings = await app.container.make(InstanceSettingStoreService)
    cleanup(async () => {
      await settings.remove(REMINDERS_MAX_ACTIVE_SETTING_KEY)
    })
    const { reminders, restore } = await serviceWithClock(T0)
    try {
      await settings.upsert(REMINDERS_MAX_ACTIVE_SETTING_KEY, { maxActive: 1 }, null)
      await reminders.createReminder(actorFor(user), { body: 'One', fireAt: '2026-12-20T17:00' })
      const capError = await captureError(() =>
        reminders.createReminder(actorFor(user), { body: 'Two', fireAt: '2026-12-20T18:00' })
      )
      assert.instanceOf(capError, InvalidReminderRequestException)
      assert.equal((capError as InvalidReminderRequestException).reason, 'over_limit')
      assert.lengthOf(await reminders.listRemindersForUser(user.id), 1)
    } finally {
      restore()
      await settings.remove(REMINDERS_MAX_ACTIVE_SETTING_KEY)
    }
  })

  test('update reschedules; channel callbacks snooze/cancel and hide foreign ids', async ({
    assert,
  }) => {
    const user = await createUser('reminders-update@test.local')
    const { reminders, restore } = await serviceWithClock(T0)
    try {
      const reminder = await reminders.createReminder(actorFor(user), {
        body: 'Move me',
        fireAt: '2026-12-20T17:00',
      })
      const updated = await reminders.updateReminder(actorFor(user), reminder.id, {
        body: 'Moved',
        fireAt: '2026-12-21T09:30',
      })
      assert.equal(updated.body, 'Moved')
      assert.equal(
        updated.nextFireAt?.toMillis(),
        DateTime.fromISO('2026-12-21T07:30:00Z').toMillis()
      )

      // Stale job for the pre-edit occurrence delivers nothing.
      assert.equal(await reminders.fireReminder(reminder.id, '2026-12-20T15:00:00.000Z'), 'skipped')

      const snoozePress = await reminders.handleChannelCallback({
        userId: user.id,
        callbackData: `reminder_snooze:${reminder.id}`,
      })
      assert.equal(snoozePress.outcome, 'snoozed')
      const snoozedRow = await reminders.getForUser(user.id, reminder.id)
      assert.exists(snoozedRow.snoozedUntil)

      const cancelPress = await reminders.handleChannelCallback({
        userId: user.id,
        callbackData: `reminder_cancel:${reminder.id}`,
      })
      assert.equal(cancelPress.outcome, 'cancelled')
      const cancelledRow = await reminders.getForUser(user.id, reminder.id)
      assert.equal(cancelledRow.status, 'cancelled')

      const foreign = await reminders.handleChannelCallback({
        userId: '00000000-0000-7000-8000-000000000001',
        callbackData: `reminder_cancel:${reminder.id}`,
      })
      assert.equal(foreign.outcome, 'ignored')
    } finally {
      restore()
    }
  })
})
