import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import Message from '#models/message'
import Reminder from '#models/reminder'
import Task from '#models/task'
import Approval from '#models/approval'
import ActivityLog from '#models/activity_log'
import ReminderService from '#services/schedule/reminder_service'
import ApprovalService from '#services/approvals/approval_service'
import ConversationService from '#services/conversations/conversation_service'
import DeviceService from '#services/account/device_service'
import ChatsService from '#services/chats/chats_service'
import {
  ScheduledMessageSender,
  type ScheduledMessageSendInput,
} from '#contracts/scheduled_message_sender'
import UnresolvableRecipientException from '#exceptions/schedule/unresolvable_recipient_exception'
import { CreateScheduledMessageTool } from '#agent/tools/reminder_tools'
import SuggestionService from '#services/schedule/suggestion_service'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'
import type { Actor } from '#services/actor'

/** Recording fake transport (K056 sender contract): captures sends, can fail loud. */
class FakeScheduledMessageSender extends ScheduledMessageSender {
  sent: ScheduledMessageSendInput[] = []
  failUnresolvable = false

  async send(input: ScheduledMessageSendInput): Promise<void> {
    if (this.failUnresolvable) {
      throw new UnresolvableRecipientException(input.recipient.channel)
    }
    this.sent.push(input)
  }
}

async function createUser(email: string, timezone = 'Africa/Cairo'): Promise<User> {
  return User.create({
    fullName: 'Third Party Tester',
    email,
    password: 'secret-password',
    timezone,
    locale: 'en',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

/** 2026-12-19 12:00 in Cairo (UTC+2 in December) = 10:00 UTC. */
const T0 = DateTime.fromISO('2026-12-19T10:00:00Z')
const RECIPIENT = { channel: 'telegram', externalId: '424242' }

interface Harness {
  reminders: ReminderService
  approvals: ApprovalService
  sender: FakeScheduledMessageSender
  setNow: (next: DateTime) => void
  restore: () => void
}

async function harness(at: DateTime): Promise<Harness> {
  const sender = new FakeScheduledMessageSender()
  app.container.swap(ScheduledMessageSender, () => sender)
  const reminders = await app.container.make(ReminderService)
  const approvals = await app.container.make(ApprovalService)
  let nowMs = at.toMillis()
  const restoreClock = reminders.setClockForTesting(() => nowMs)
  return {
    reminders,
    approvals,
    sender,
    setNow: (next: DateTime) => {
      nowMs = next.toMillis()
    },
    restore: () => {
      restoreClock()
      app.container.restore(ScheduledMessageSender)
    },
  }
}

async function scheduleAndApprove(
  h: Harness,
  user: User,
  overrides: { body?: string; fireAt?: string; recurrence?: string } = {}
) {
  const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
    recipient: RECIPIENT,
    body: overrides.body ?? 'أهلاً، ده معادنا',
    ...(overrides.recurrence
      ? { recurrence: overrides.recurrence }
      : { fireAt: overrides.fireAt ?? '2026-12-20T17:00' }),
  })
  await h.approvals.decide(actorFor(user), created.approvalId, 'approve', { via: 'dashboard' })
  return created
}

async function refusedNotices(userId: string): Promise<Message[]> {
  const messages = await Message.query().where('userId', userId).orderBy('createdAt', 'asc')
  return messages.filter((m) => typeof m.content === 'string' && m.content.includes('was not sent'))
}

test.group('Scheduled third-party messages (K056)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: approval over the exact recipient/body/time gates the fire; unapproved never sends', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac1@test.local')
    const h = await harness(T0)
    try {
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'أهلاً، ده معادنا',
        fireAt: '2026-12-20T17:00',
      })
      assert.equal(created.reminder.kind, 'third_party')
      assert.equal(created.approvalOutcome, 'pending')
      const approval = await Approval.findOrFail(created.approvalId)
      assert.equal(approval.actionType, 'scheduled_message')
      assert.equal(approval.status, 'pending')
      assert.deepEqual(approval.payload.recipient, RECIPIENT)
      assert.equal(approval.payload.body, 'أهلاً، ده معادنا')

      // Fire time arrives with no decision: nothing sends, row cancelled.
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      const refused = await h.reminders.fireReminder(
        created.reminder.id,
        '2026-12-20T15:00:00.000Z'
      )
      assert.equal(refused, 'skipped')
      assert.lengthOf(h.sender.sent, 0)
      const cancelled = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(cancelled.status, 'cancelled')
      assert.lengthOf(await refusedNotices(user.id), 1)

      // Fresh schedule + approval: fires exactly the approved text.
      const second = await scheduleAndApprove(h, user, { fireAt: '2026-12-21T17:00' })
      h.setNow(DateTime.fromISO('2026-12-21T15:00:00Z'))
      const fired = await h.reminders.fireReminder(second.reminder.id, '2026-12-21T15:00:00.000Z')
      assert.equal(fired, 'fired')
      assert.lengthOf(h.sender.sent, 1)
      assert.deepEqual(h.sender.sent[0].recipient, RECIPIENT)
      assert.equal(h.sender.sent[0].body, 'أهلاً، ده معادنا')
      const done = await h.reminders.getForUser(user.id, second.reminder.id)
      assert.equal(done.status, 'done')
      const logs = await ActivityLog.query().where('user_id', user.id)
      const actions = logs.map((log) => log.action)
      assert.include(actions, 'reminder.third_party_scheduled')
      assert.include(actions, 'reminder.third_party_refused')
      assert.include(actions, 'reminder.third_party_fired')
      for (const log of logs) {
        assert.notProperty(log.params as object, 'body', 'activity params stay metadata-only')
      }
    } finally {
      h.restore()
    }
  })

  test('AC2: rejecting the approval leaves nothing scheduled (reconcile sweep cancels)', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac2@test.local')
    const h = await harness(T0)
    try {
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'رسالة مرفوضة',
        fireAt: '2026-12-20T17:00',
      })
      await h.approvals.decide(actorFor(user), created.approvalId, 'reject', { via: 'dashboard' })
      await h.reminders.reconcileSchedules()
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(reminder.status, 'cancelled')
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)
    } finally {
      h.restore()
    }
  })

  test('AC2b: an expired approval never sends even when fired late', async ({ assert }) => {
    const user = await createUser('tp-ac2b@test.local')
    const h = await harness(T0)
    try {
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'رسالة منتهية',
        fireAt: '2026-12-20T17:00',
      })
      await Approval.query()
        .where('id', created.approvalId)
        .update({ expiresAt: DateTime.now().minus({ hours: 1 }).toJSDate() })
      assert.equal(await h.approvals.expirePending(), 1)
      const approval = await Approval.findOrFail(created.approvalId)
      assert.equal(approval.status, 'expired')
      h.setNow(DateTime.fromISO('2026-12-20T15:05:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(reminder.status, 'cancelled')
    } finally {
      h.restore()
    }
  })

  test('AC3: editing the body demands a fresh approval and the old text never sends', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac3@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user, { body: 'النص القديم' })
      const edited = await h.reminders.updateThirdPartyReminder(
        actorFor(user),
        created.reminder.id,
        {
          body: 'النص الجديد',
        }
      )
      assert.notEqual(edited.approvalId, created.approvalId)
      const oldApproval = await Approval.findOrFail(created.approvalId)
      assert.equal(oldApproval.status, 'withdrawn')
      const newApproval = await Approval.findOrFail(edited.approvalId!)
      assert.equal(newApproval.status, 'pending')
      assert.equal(newApproval.payload.body, 'النص الجديد')

      // Fire time before the fresh approval: old text never sends.
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)

      // Approve the new version on a fresh schedule: only new text sends.
      const second = await scheduleAndApprove(h, user, {
        body: 'النص الجديد',
        fireAt: '2026-12-21T17:00',
      })
      h.setNow(DateTime.fromISO('2026-12-21T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(second.reminder.id, '2026-12-21T15:00:00.000Z'),
        'fired'
      )
      assert.lengthOf(h.sender.sent, 1)
      assert.equal(h.sender.sent[0].body, 'النص الجديد')
    } finally {
      h.restore()
    }
  })

  test('AC4: cancelling before fire time prevents the send', async ({ assert }) => {
    const user = await createUser('tp-ac4@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user)
      await h.reminders.cancelReminder(actorFor(user), created.reminder.id)
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)
    } finally {
      h.restore()
    }
  })

  test('AC5: a tampered snapshot never sends (fire-time hash re-verification)', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac5@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user, { body: 'النص المعتمد' })
      // Tamper the stored snapshot after approval.
      await Reminder.query().where('id', created.reminder.id).update({ body: 'نص مزور' })
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(reminder.status, 'cancelled')
      const logs = await ActivityLog.query().where('user_id', user.id)
      const refused = logs.find((log) => log.action === 'reminder.third_party_refused')
      assert.exists(refused)
      const params = refused!.params as Record<string, unknown>
      assert.equal(params.reason, 'hash_mismatch')
    } finally {
      h.restore()
    }
  })

  test('AC6: unresolvable recipient fails loudly at fire time, pauses the one-shot, never fake-succeeds', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac6@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user)
      h.sender.failUnresolvable = true
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'fired'
      )
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      // Paused: still active, but no scheduled fire remains.
      assert.equal(reminder.status, 'active')
      assert.isNull(reminder.nextFireAt)
      const messages = await Message.query().where('userId', user.id)
      assert.isTrue(
        messages.some(
          (m) => typeof m.content === 'string' && m.content.includes('could not be sent')
        )
      )
      const logs = await ActivityLog.query().where('user_id', user.id)
      assert.include(
        logs.map((log) => log.action),
        'reminder.third_party_failed'
      )
      const firedLogs = logs.filter((log) => log.action === 'reminder.third_party_fired')
      assert.lengthOf(firedLogs, 0)
    } finally {
      h.restore()
    }
  })

  test('AC7: a recurring series re-verifies the same approval at every occurrence', async ({
    assert,
  }) => {
    const user = await createUser('tp-ac7@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user, {
        fireAt: undefined,
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=17;BYMINUTE=0',
      })
      h.setNow(DateTime.fromISO('2026-12-19T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-19T15:00:00.000Z'),
        'fired'
      )
      h.setNow(DateTime.fromISO('2026-12-20T15:00:00Z'))
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, '2026-12-20T15:00:00.000Z'),
        'fired'
      )
      assert.lengthOf(h.sender.sent, 2)
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(reminder.status, 'active')
    } finally {
      h.restore()
    }
  })

  test('snooze is refused for third-party reminders (the approved instant is exact)', async ({
    assert,
  }) => {
    const user = await createUser('tp-snooze@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user)
      let caught: unknown = null
      try {
        await h.reminders.snoozeReminder(actorFor(user), created.reminder.id, 60)
      } catch (error) {
        caught = error
      }
      assert.isTrue(caught instanceof InvalidReminderRequestException)
      assert.equal((caught as InvalidReminderRequestException).reason, 'third_party_no_snooze')
    } finally {
      h.restore()
    }
  })

  test('AC8: the chat tool schedules pending approval on the run task', async ({ assert }) => {
    const user = await createUser('tp-tool@test.local')
    const h = await harness(T0)
    try {
      const conversations = await app.container.make(ConversationService)
      const main = await conversations.getOrProvisionMain(user.id)
      const task = await db.transaction(async (trx) =>
        conversations.createPlannedTask(
          {
            userId: user.id,
            conversationId: main.id,
            plan: { triggerMessageId: main.id },
            status: 'running',
          },
          [],
          trx
        )
      )
      const tool = new CreateScheduledMessageTool(async () => ({
        reminders: h.reminders,
        suggestions: await app.container.make(SuggestionService),
      }))
      const rawResult = await tool.execute(
        {
          userId: user.id,
          conversationId: main.id,
          taskId: task.id,
          signal: new AbortController().signal,
        },
        {
          recipientChannel: 'telegram',
          recipientExternalId: '424242',
          body: 'من الأداة',
          fireAt: '2026-12-20T17:00',
        }
      )
      // Tool results are plain JSON records by contract.
      const result = rawResult as Record<string, unknown>
      assert.equal(result.outcome, 'scheduled')
      assert.equal(result.approvalOutcome, 'pending')
      const approval = await Approval.findOrFail(String(result.approvalId))
      assert.equal(approval.taskId, task.id)
      assert.equal(approval.status, 'pending')
    } finally {
      h.restore()
    }
  })

  test('AC9: everything erasure wipes third-party reminders too', async ({ assert }) => {
    const user = await createUser('tp-erasure@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user)
      const deleted = await db.transaction(async (trx) =>
        h.reminders.deleteAllForUserInTransaction(user.id, trx)
      )
      assert.equal(deleted, 1)
      assert.isNull(await Reminder.find(created.reminder.id))
    } finally {
      h.restore()
    }
  })

  test('R1: the approval presents recipient, exact body, localized fire time and recurrence', async ({
    assert,
  }) => {
    const user = await createUser('tp-r1@test.local')
    const h = await harness(T0)
    try {
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'النص الكامل للرسالة المعتمدة',
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=17;BYMINUTE=0',
      })
      // Service-level rendered text: the approval card message.
      const messages = await Message.query().where('userId', user.id)
      const approvalMessage = messages.find((m) => {
        const card = m.card as Record<string, unknown> | null
        return card?.type === 'approval' && card?.id === created.approvalId
      })
      assert.exists(approvalMessage)
      const text = approvalMessage!.content ?? ''
      assert.include(text, 'telegram:424242')
      assert.include(text, 'النص الكامل للرسالة المعتمدة')
      const expectedWhen = created.reminder
        .nextFireAt!.setZone('Africa/Cairo')
        .setLocale('en')
        .toLocaleString(DateTime.DATETIME_MED_WITH_WEEKDAY)
      assert.include(text, expectedWhen)
      assert.include(text, 'Every day')

      // Web approval card resource carries the same detail fields.
      const conversations = await app.container.make(ConversationService)
      const approval = await Approval.findOrFail(created.approvalId)
      const anchorTask = await conversations.findTaskForUser(user.id, approval.taskId)
      assert.exists(anchorTask)
      const chats = await app.container.make(ChatsService)
      const history = await chats.getHistoryPage(user.id, anchorTask!.conversationId)
      const cardMessage = history.messages.find((m) => m.card?.type === 'approval')
      assert.exists(cardMessage)
      assert.equal(cardMessage!.card!.title, 'النص الكامل للرسالة المعتمدة')
      assert.equal(cardMessage!.card!.nextFireAt, approval.payload.fireAt)
      assert.equal(cardMessage!.card!.recurrenceLabel, 'Every day')
    } finally {
      h.restore()
    }
  })

  test('R2: tampering next_fire_at on a one-shot breaks the approval hash and never sends', async ({
    assert,
  }) => {
    const user = await createUser('tp-r2@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user, { body: 'النص المعتمد' })
      const tampered = created.reminder.nextFireAt!.plus({ hours: 1 })
      await Reminder.query()
        .where('id', created.reminder.id)
        .update({ nextFireAt: tampered.toJSDate() })
      h.setNow(tampered)
      assert.equal(
        await h.reminders.fireReminder(created.reminder.id, tampered.toISO()!),
        'skipped'
      )
      assert.lengthOf(h.sender.sent, 0)
      const reminder = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(reminder.status, 'cancelled')
      const logs = await ActivityLog.query().where('user_id', user.id)
      const refusedLog = logs.find((log) => log.action === 'reminder.third_party_refused')
      assert.exists(refusedLog)
      const params = refusedLog!.params as Record<string, unknown>
      assert.equal(params.reason, 'hash_mismatch')
    } finally {
      h.restore()
    }
  })

  test('R4: reminder chat card carries kind; HTTP snooze on third_party flashes instead of 422', async ({
    assert,
    client,
  }) => {
    const user = await createUser('tp-r4@test.local')
    const h = await harness(T0)
    try {
      const conversations = await app.container.make(ConversationService)
      const main = await conversations.getOrProvisionMain(user.id)
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'بطاقة النوع',
        fireAt: '2026-12-20T17:00',
        conversationId: main.id,
      })
      const chats = await app.container.make(ChatsService)
      const history = await chats.getHistoryPage(user.id, main.id)
      const reminderCard = history.messages.find((m) => m.card?.type === 'reminder')
      assert.exists(reminderCard)
      assert.equal(reminderCard!.card!.kind, 'third_party')

      const devices = await app.container.make(DeviceService)
      const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
      const response = await client
        .post(`/schedule/reminders/${created.reminder.id}/snooze`)
        .withSession({ auth_web: user.id, deviceId })
        .withCsrfToken()
        .form({ minutes: 60 })
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('error', 'That reminder cannot be snoozed.')
    } finally {
      h.restore()
    }
  })

  test('R5: the refusal sweep never cancels the row mid-edit or while the new approval is pending', async ({
    assert,
  }) => {
    const user = await createUser('tp-r5@test.local')
    const h = await harness(T0)
    try {
      const created = await scheduleAndApprove(h, user, { body: 'النص القديم' })
      // Edit step 1 simulated: a fresh pending approval exists while
      // the row still points at the old approved one.
      const createdApproval = await Approval.findOrFail(created.approvalId)
      const midEditApproval = await h.approvals.requestApproval(actorFor(user), {
        taskId: createdApproval.taskId,
        stepId: '00000000-0000-7000-8000-000000000001',
        actionType: 'scheduled_message',
        display: { to: 'telegram:424242', whatKey: 'scheduled_message' },
        payload: {
          recipient: RECIPIENT,
          body: 'النص الجديد',
          fireAt: '2026-12-20T15:00:00.000Z',
          recurrence: null,
        },
        bypassStanding: true,
      })
      await h.reminders.reconcileSchedules()
      let row = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(row.status, 'active')
      assert.equal(row.approvalId, created.approvalId)

      // The real edit swaps atomically (new approval requested,
      // old withdrawn under the row lock).
      const edited = await h.reminders.updateThirdPartyReminder(
        actorFor(user),
        created.reminder.id,
        {
          body: 'النص الجديد',
        }
      )
      assert.equal(edited.status, 'active')
      assert.notEqual(edited.approvalId, created.approvalId)
      const oldApproval = await Approval.findOrFail(created.approvalId)
      assert.equal(oldApproval.status, 'withdrawn')
      const newApproval = await Approval.findOrFail(edited.approvalId!)
      assert.equal(newApproval.status, 'pending')

      // Post-swap the sweep must leave the pending-new row alone.
      await h.reminders.reconcileSchedules()
      row = await h.reminders.getForUser(user.id, created.reminder.id)
      assert.equal(row.status, 'active')
      assert.equal(row.approvalId, edited.approvalId)
      assert.equal(midEditApproval.approval.status, 'pending')
    } finally {
      h.restore()
    }
  })

  test('R6: a dashboard-scheduled anchor never fences a live main-conversation turn', async ({
    assert,
  }) => {
    const user = await createUser('tp-r6@test.local')
    const h = await harness(T0)
    try {
      const conversations = await app.container.make(ConversationService)
      const main = await conversations.getOrProvisionMain(user.id)
      // A live turn task in main (the fence's current owner).
      const turnTask = await db.transaction(async (trx) =>
        conversations.createPlannedTask(
          {
            userId: user.id,
            conversationId: main.id,
            plan: { triggerMessageId: main.id },
            status: 'running',
          },
          [],
          trx
        )
      )
      const created = await h.reminders.createThirdPartyReminder(actorFor(user), {
        recipient: RECIPIENT,
        body: 'أثناء مهمة حية',
        fireAt: '2026-12-20T17:00',
      })
      const approval = await Approval.findOrFail(created.approvalId)
      const anchorTask = await conversations.findTaskForUser(user.id, approval.taskId)
      assert.exists(anchorTask)
      // The anchor is NOT in main — the fence's latest-task read is untouched.
      assert.notEqual(anchorTask!.conversationId, main.id)
      const mainTasks = await Task.query()
        .where('userId', user.id)
        .where('conversationId', main.id)
        .orderBy('createdAt', 'desc')
      assert.isTrue(mainTasks.every((task) => task.id !== approval.taskId))
      assert.equal(mainTasks[0].id, turnTask.id)
      // Approval card flow preserved: the card landed in the anchor
      // conversation, not main.
      const anchorMessages = await Message.query().where(
        'conversationId',
        anchorTask!.conversationId
      )
      assert.isTrue(
        anchorMessages.some((m) => {
          const card = m.card as Record<string, unknown> | null
          return card?.type === 'approval' && card?.id === approval.id
        })
      )
      const mainMessages = await Message.query().where('conversationId', main.id)
      assert.isFalse(
        mainMessages.some((m) => {
          const card = m.card as Record<string, unknown> | null
          return card?.type === 'approval' && card?.id === approval.id
        })
      )
    } finally {
      h.restore()
    }
  })

  test('dashboard store with kind=third_party creates the pending-approval reminder', async ({
    assert,
    client,
  }) => {
    const user = await createUser('tp-dashboard@test.local')
    const devices = await app.container.make(DeviceService)
    const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
    const session = { auth_web: user.id, deviceId }
    const response = await client
      .post('/schedule/reminders')
      .withSession(session)
      .withCsrfToken()
      .form({
        kind: 'third_party',
        recipientChannel: 'telegram',
        recipientExternalId: '777',
        body: 'رسالة من اللوحة',
        fireAt: `${DateTime.now().plus({ days: 3 }).toISODate()}T09:00`,
      })
      .redirects(0)
    response.assertStatus(302)
    const reminder = await Reminder.query().where('userId', user.id).firstOrFail()
    assert.equal(reminder.kind, 'third_party')
    assert.exists(reminder.approvalId)
    const approval = await Approval.findOrFail(reminder.approvalId!)
    assert.equal(approval.actionType, 'scheduled_message')
    assert.equal(approval.status, 'pending')
    assert.equal(approval.payload.recipient.externalId, '777')
  })
})
