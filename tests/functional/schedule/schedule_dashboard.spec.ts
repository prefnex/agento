import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import Reminder from '#models/reminder'
import DeviceService from '#services/account/device_service'
import ReminderService from '#services/schedule/reminder_service'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string, timezone = 'Africa/Cairo'): Promise<User> {
  return User.create({
    fullName: 'Schedule Dashboard Tester',
    email,
    password: 'secret-password',
    timezone,
    locale: 'en',
  })
}

test.group('Schedule dashboard (K055)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('reminders tab renders rows with time, recurrence label and channel (screens §3.7)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('schedule-page@test.local')
    const session = await authSessionFor(user)

    const created = await client
      .post('/schedule/reminders')
      .withSession(session)
      .withCsrfToken()
      .form({
        body: 'كل أول خميس في الشهر',
        recurrence: 'RRULE:FREQ=MONTHLY;BYDAY=1TH;BYHOUR=17;BYMINUTE=0',
      })
      .redirects(0)
    created.assertStatus(302)

    const page = await client.get('/schedule').withSession(session).withInertia()
    page.assertStatus(200)
    const reminders = page.inertiaProps.reminders as Array<{
      body: string
      recurrenceLabel: string
      channel: string
      status: string
      effectiveFireAt: string | null
    }>
    assert.lengthOf(reminders, 1)
    assert.equal(reminders[0].body, 'كل أول خميس في الشهر')
    assert.equal(reminders[0].recurrenceLabel, 'Every first Thursday of the month')
    assert.equal(reminders[0].channel, 'web')
    assert.equal(reminders[0].status, 'active')
    assert.exists(reminders[0].effectiveFireAt)
  })

  test('create/edit/snooze/cancel round-trip through the dashboard endpoints', async ({
    assert,
    client,
  }) => {
    const user = await createUser('schedule-crud@test.local')
    const session = await authSessionFor(user)

    const oneShot = await client
      .post('/schedule/reminders')
      .withSession(session)
      .withCsrfToken()
      .form({ body: 'Eye drops', fireAt: '2099-01-01T08:00' })
      .redirects(0)
    oneShot.assertStatus(302)
    const reminder = await Reminder.query().where('user_id', user.id).first()
    assert.exists(reminder)
    assert.isNull(reminder!.recurrence)
    assert.equal(reminder!.timezone, 'Africa/Cairo')

    const edited = await client
      .patch(`/schedule/reminders/${reminder!.id}`)
      .withSession(session)
      .withCsrfToken()
      .form({
        body: 'Eye drops twice a day',
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=8;BYMINUTE=0',
      })
      .redirects(0)
    edited.assertStatus(302)
    await reminder!.refresh()
    assert.equal(reminder!.body, 'Eye drops twice a day')
    assert.equal(reminder!.recurrence, 'RRULE:FREQ=DAILY;BYHOUR=8;BYMINUTE=0')
    const scheduledNext = reminder!.nextFireAt

    const snoozed = await client
      .post(`/schedule/reminders/${reminder!.id}/snooze`)
      .withSession(session)
      .withCsrfToken()
      .form({ minutes: 60 })
      .redirects(0)
    snoozed.assertStatus(302)
    await reminder!.refresh()
    assert.exists(reminder!.snoozedUntil)
    assert.equal(reminder!.snoozedUntil!.toMillis(), scheduledNext!.toMillis() + 60 * 60 * 1000)

    const cancelled = await client
      .post(`/schedule/reminders/${reminder!.id}/cancel`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    cancelled.assertStatus(302)
    await reminder!.refresh()
    assert.equal(reminder!.status, 'cancelled')
  })

  test('bad RRULE from the dialog is refused and persists nothing; foreign ids 404', async ({
    assert,
    client,
  }) => {
    const user = await createUser('schedule-owner@test.local')
    const stranger = await createUser('schedule-stranger@test.local')
    const session = await authSessionFor(user)
    const strangerSession = await authSessionFor(stranger)

    const bad = await client
      .post('/schedule/reminders')
      .withSession(session)
      .withCsrfToken()
      .form({ body: 'Bad', recurrence: 'RRULE:FREQ=WHENEVER' })
      .redirects(0)
    bad.assertStatus(422)
    assert.lengthOf(await Reminder.query().where('user_id', user.id), 0)

    const mine = await Reminder.create({
      userId: user.id,
      conversationId: null,
      kind: 'self',
      body: 'Mine',
      recurrence: null,
      timezone: 'UTC',
      nextFireAt: null,
      snoozedUntil: null,
      approvalId: null,
      status: 'active',
    })
    const foreignCancel = await client
      .post(`/schedule/reminders/${mine.id}/cancel`)
      .withSession(strangerSession)
      .withCsrfToken()
      .redirects(0)
    foreignCancel.assertStatus(404)
    await mine.refresh()
    assert.equal(mine.status, 'active', 'foreign cancel changed nothing')

    const foreignSnooze = await client
      .post(`/schedule/reminders/${mine.id}/snooze`)
      .withSession(strangerSession)
      .withCsrfToken()
      .form({ minutes: 60 })
      .redirects(0)
    foreignSnooze.assertStatus(404)
  })

  test('R2: snoozing from a delivered fire card (occurrenceAt hint) re-fires +1h, cadence untouched', async ({
    assert,
    client,
  }) => {
    const user = await createUser('schedule-r2@test.local')
    const session = await authSessionFor(user)
    const remindersSvc = await app.container.make(ReminderService)

    const reminder = await remindersSvc.createReminder(
      { userId: user.id, via: 'dashboard' },
      {
        body: 'Daily delivered snooze over HTTP',
        recurrence: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      }
    )
    const deliveredIso = reminder.nextFireAt!.toISO()!
    assert.equal(await remindersSvc.fireReminder(reminder.id, deliveredIso), 'fired')
    await reminder.refresh()
    const cadenceNext = reminder.nextFireAt

    const before = Date.now()
    const pressed = await client
      .post(`/schedule/reminders/${reminder.id}/snooze`)
      .withSession(session)
      .withCsrfToken()
      .form({ minutes: 60, occurrenceAt: deliveredIso })
      .redirects(0)
    pressed.assertStatus(302)
    const after = Date.now()

    await reminder.refresh()
    assert.exists(reminder.snoozedUntil)
    const snoozedMs = reminder.snoozedUntil!.toMillis()
    assert.isAtLeast(snoozedMs, before + 59 * 60 * 1000, 're-fire is ~now+1h, not next+1h')
    assert.isAtMost(snoozedMs, after + 61 * 60 * 1000)
    assert.equal(
      reminder.nextFireAt?.toMillis(),
      cadenceNext?.toMillis(),
      'cadence anchor unchanged by a delivered-occurrence snooze'
    )
  })
})
