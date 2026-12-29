import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import Approval from '#models/approval'
import AssistantIdea from '#models/assistant_idea'
import FeedItem from '#models/feed_item'
import Message from '#models/message'
import Monitor from '#models/monitor'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import User from '#models/user'
import RunRepository from '#repositories/conversations/run_repository'
import DeviceService from '#services/account/device_service'
import type { Actor } from '#services/actor'
import ApprovalService, { ASSISTANT_RESUME_JOB_NAME } from '#services/approvals/approval_service'
import ConversationService from '#services/conversations/conversation_service'
import FeedService from '#services/feed/feed_service'
import ReminderService from '#services/schedule/reminder_service'
import SuggestionService from '#services/schedule/suggestion_service'
import { ideaDedupeHash } from '#services/tasks/assistant_ideas_service'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import { api, apiSignIn } from '#tests/helpers/api'

const V1 = '/api/v1'
const MISSING = '01890000-0000-7000-8000-000000000000'

async function signedIn(email: string) {
  const user = await User.create({
    fullName: 'App User',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    timezone: 'Africa/Cairo',
    locale: 'en',
  })
  const { token } = await apiSignIn(user)
  const actor: Actor = { userId: user.id, via: 'app' }
  const conversations = await app.container.make(ConversationService)
  const { id: conversationId } = await conversations.getOrProvisionMain(user.id)
  return { user, token, actor, conversationId }
}

type Account = Awaited<ReturnType<typeof signedIn>>

/** A task parked on a sensitive step, with its approval, as the run loop leaves it. */
async function pendingApproval({ user, conversationId }: Account): Promise<Approval> {
  const runs = new RunRepository()
  const { task, step } = await db.transaction(async (trx) => {
    const created = await runs.createTask({ userId: user.id, conversationId }, trx)
    const key = `turn:${created.id}:call-1`
    const parked = await runs.appendStep(
      {
        userId: user.id,
        taskId: created.id,
        kind: 'tool',
        toolName: 'send_email',
        sensitive: true,
        input: { to: 'a@example.test', body: 'hello' },
        status: 'pending',
        idempotencyKey: key,
      },
      trx
    )
    await runs.insertStepKey(
      { userId: user.id, taskId: created.id, taskStepId: parked.id, idempotencyKey: key },
      trx
    )
    return { task: created, step: parked }
  })
  const approvals = await app.container.make(ApprovalService)
  const { approvalId } = await approvals.requestApproval(
    { userId: user.id, via: 'job' },
    {
      taskId: task.id,
      stepId: step.id,
      actionType: 'send_email',
      display: { to: 'a@example.test' },
      payload: { to: 'a@example.test', body: 'hello' },
    }
  )
  return Approval.findOrFail(approvalId)
}

/** One row of every kind the actions work on. */
async function rows(account: Account) {
  const { user, actor, conversationId } = account
  const planning = await app.container.make(TaskPlanningService)
  const goals = await app.container.make(GoalService)
  const reminders = await app.container.make(ReminderService)
  const suggestions = await app.container.make(SuggestionService)
  const feeds = await app.container.make(FeedService)

  const { taskId } = await planning.planTask(actor, {
    title: 'Read the reports',
    conversationId,
    steps: [{ kind: 'model', title: 'Summarize' }],
  })
  const goal = await goals.createGoal(actor, { categoryKey: 'health', title: 'Run a 10k' })
  const reminder = await reminders.createReminder(actor, {
    body: 'Call the doctor',
    fireAt: DateTime.now().plus({ days: 2 }).toISO(),
  })
  const idea = await AssistantIdea.create({
    userId: user.id,
    category: 'time',
    title: 'Plan the week',
    body: 'A short plan every Sunday.',
    proposedAction: { kind: 'task', draft: { steps: [{ kind: 'model', title: 'Plan the week' }] } },
    status: 'suggested',
    dedupeHash: ideaDedupeHash('Plan the week', 'task'),
    expiresAt: DateTime.now().plus({ days: 7 }),
  })
  const monitor = await Monitor.create({
    userId: user.id,
    kind: 'price',
    condition: { label: 'Phone price', threshold: 100 },
    checkEvery: '1 hour',
    status: 'active',
    endsAt: DateTime.now().plus({ days: 5 }),
    nextCheckAt: DateTime.now().plus({ hours: 1 }),
  })
  await suggestions.suggestRecurrence(actor, {
    conversationId,
    kind: 'reminder',
    draft: { body: 'Water the plants', recurrence: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0' },
  })
  const messages = await Message.query().where('user_id', user.id)
  const suggestion = messages.find(
    ({ card }) => (card as { type?: string } | null)?.type === 'suggestion'
  )!
  await feeds.saveFeed(actor, { prompt: 'space news' })
  const item = await FeedItem.create({
    userId: user.id,
    title: 'A new telescope',
    summary: 'It sees further.',
    sourceName: 'Space',
    sourceUrl: 'https://example.com/telescope',
    dedupeHash: Buffer.alloc(32),
    publishedAt: DateTime.now(),
    fetchedAt: DateTime.now(),
  })
  return {
    task: taskId,
    goal: goal.id,
    reminder: reminder.id,
    idea: idea.id,
    monitor: monitor.id,
    suggestion: suggestion.id,
    item: item.id,
  }
}

test.group('API work screens (K099)', (group) => {
  group.tap((t) => t.timeout(60_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC2/AC3: the first decision wins; a late, expired or malformed one is refused (APR-24)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const account = await signedIn('api-approvals@test.local')
    const { token, user } = account
    const approval = await pendingApproval(account)
    const path = `${V1}/approvals/${approval.id}`

    const shown = await api(client, 'get', path, { token })
    assert.deepEqual(shown.body().data.payload, { to: 'a@example.test', body: 'hello' })
    assert.notInclude(shown.text(), approval.payloadHash)

    const noPayload = await api(client, 'post', `${path}/decide`, {
      token,
      json: { decision: 'edit' },
    })
    noPayload.assertStatus(422)

    const approvals = await app.container.make(ApprovalService)
    const [fromApp, fromSite] = await Promise.all([
      api(client, 'post', `${path}/decide`, { token, json: { decision: 'approve' } }),
      approvals.decide({ userId: user.id, via: 'dashboard' }, approval.id, 'reject', {
        via: 'dashboard',
      }),
    ])
    const appWon = fromApp.status() === 200
    assert.equal(fromSite.outcome, appWon ? 'already_decided' : 'decided')
    if (!appWon) {
      assert.containsSubset(fromApp.body().errors[0], {
        code: 'APPROVAL_CLOSED',
        reason: 'rejected',
      })
    }

    // The site shows the same answer, and the task goes on.
    const queue = await app.container.make('queue')
    const resumed: unknown[] = []
    const enqueue = queue.enqueue.bind(queue)
    queue.enqueue = async (name: string, payload: any, options: any) => {
      if (name === ASSISTANT_RESUME_JOB_NAME) resumed.push(payload.approvalId)
      return enqueue(name, payload, options)
    }
    cleanup(() => {
      queue.enqueue = enqueue
    })
    const second = await pendingApproval(account)
    const decided = await api(client, 'post', `${V1}/approvals/${second.id}/decide`, {
      token,
      json: { decision: 'approve' },
    })
    assert.deepEqual(decided.body().data, { status: 'approved', newApprovalId: null })
    const devices = await app.container.make(DeviceService)
    const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
    const onSite = await client
      .get(`/approvals/${second.id}`)
      .withSession({ auth_web: user.id, deviceId })
    onSite.assertBodyContains({ status: 'approved', decidedVia: 'dashboard' })
    assert.include(resumed, second.id)

    const late = await pendingApproval(account)
    await Approval.query()
      .where('id', late.id)
      .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toSQL() })
    const expired = await api(client, 'post', `${V1}/approvals/${late.id}/decide`, {
      token,
      json: { decision: 'approve' },
    })
    expired.assertStatus(409)
    assert.equal(expired.body().errors[0].reason, 'expired')

    const other = await pendingApproval(account)
    const withdrawn = await api(client, 'post', `${V1}/approvals/${other.id}/withdraw`, { token })
    assert.equal(withdrawn.body().data.status, 'withdrawn')
  })

  test('AC4: every screen and action works for its owner', async ({ assert, client }) => {
    const account = await signedIn('api-work@test.local')
    const { token } = account
    const id = await rows(account)
    const send = async (
      method: 'get' | 'post' | 'patch' | 'put',
      path: string,
      status: number,
      json?: object
    ) => {
      const response = await api(client, method, `${V1}${path}`, { token, json })
      assert.equal(response.status(), status, `${method} ${path}: ${response.text()}`)
      return response.body()?.data
    }

    const { tasks, goals, categories } = await send('get', '/tasks', 200)
    assert.equal(tasks[0].id, id.task)
    assert.equal(goals[0].id, id.goal)
    await send('post', `/tasks/${id.task}/pause`, 204)
    await send('post', `/tasks/${id.task}/resume`, 204)
    await send('post', `/tasks/${id.task}/cancel`, 204)
    const cancelled = await Task.findOrFail(id.task)
    assert.equal(cancelled.status, 'cancelled')

    const { id: newGoal } = await send('post', '/goals', 201, {
      categoryId: categories[0].id,
      title: 'Sleep early',
      reportEvery: '7 days',
    })
    await send('patch', `/goals/${newGoal}`, 204, { percent: 40 })
    await send('patch', `/goals/${id.goal}`, 204, { status: 'archived' })
    const after = await send('get', '/tasks', 200)
    assert.equal(
      after.goals.find((goal: { id: string }) => goal.id === newGoal).progressPercent,
      40
    )

    const ideas = await send('get', '/ideas', 200)
    assert.equal(ideas[0].id, id.idea)
    await send('post', `/ideas/${id.idea}/snooze`, 204, { choice: 'week' })
    await AssistantIdea.query()
      .where('id', id.idea)
      .update({ status: 'suggested', snoozedUntil: null })
    await send('post', `/ideas/${id.idea}/start`, 204)
    const [dismissible] = await AssistantIdea.createMany([
      {
        userId: account.user.id,
        category: 'time',
        title: 'Another',
        body: 'One more.',
        proposedAction: { kind: 'task', draft: { steps: [{ kind: 'model', title: 'Another' }] } },
        status: 'suggested',
        dedupeHash: ideaDedupeHash('Another', 'task'),
        expiresAt: DateTime.now().plus({ days: 7 }),
      },
    ])
    await send('post', `/ideas/${dismissible.id}/dismiss`, 204)

    await send('patch', `/reminders/${id.reminder}`, 204, {})
    await send('patch', `/reminders/${id.reminder}`, 204, { body: 'Call the dentist' })
    await send('post', `/reminders/${id.reminder}/snooze`, 204, { minutes: 30 })
    await send('post', `/monitors/${id.monitor}/extend`, 204, { days: 3 })
    await send('post', '/digest', 204, { enabled: true, time: '08:30' })
    const schedule = await send('get', '/schedule', 200)
    assert.equal(schedule.reminders[0].body, 'Call the dentist')
    assert.containsSubset(schedule.digest, { enabled: true, time: '08:30' })
    await send('post', `/reminders/${id.reminder}/cancel`, 204)
    await send('post', `/monitors/${id.monitor}/stop`, 204)
    assert.deepEqual(await send('post', `/suggestions/${id.suggestion}/accept`, 200), {
      outcome: 'accepted',
    })
    await send('post', `/suggestions/${id.suggestion}/dismiss`, 204)

    await send('put', '/feed', 204, {
      prompt: 'telescopes',
      sourcesText: 'https://example.com/rss',
    })
    await send('post', '/feed/status', 204, { status: 'paused' })
    const feed = await send('get', '/feed', 200)
    assert.containsSubset(feed.feed, { prompt: 'telescopes', status: 'paused' })
    assert.equal(feed.items[0].id, id.item)
    const { conversationId } = await send('post', `/feed/items/${id.item}/discuss`, 200)
    await send('get', `/conversations/${conversationId}/messages`, 200)
  })

  test('AC4: another user gets 404 and bad input 422, and nothing changes', async ({
    assert,
    client,
  }) => {
    const owner = await signedIn('api-work-owner@test.local')
    const id = await rows(owner)
    const approval = await pendingApproval(owner)
    const { token } = await signedIn('api-work-other@test.local')

    const actions: [string, string, object?, object?][] = [
      ['get', `/approvals/${approval.id}`],
      ['post', `/approvals/${approval.id}/decide`, { decision: 'approve' }, { decision: 'maybe' }],
      ['post', `/approvals/${approval.id}/withdraw`],
      ['post', `/tasks/${id.task}/pause`],
      ['post', `/tasks/${id.task}/resume`],
      ['post', `/tasks/${id.task}/cancel`],
      ['post', `/tasks/${id.task}/request-approval`, { stepId: MISSING }, { stepId: 'x' }],
      ['patch', `/goals/${id.goal}`, { percent: 90 }, { percent: 101 }],
      ['post', `/ideas/${id.idea}/start`],
      ['post', `/ideas/${id.idea}/dismiss`],
      ['post', `/ideas/${id.idea}/snooze`, { choice: 'week' }, { choice: 'year' }],
      ['patch', `/reminders/${id.reminder}`, { body: 'Mine now' }, { body: 'x'.repeat(1001) }],
      ['post', `/reminders/${id.reminder}/cancel`],
      ['post', `/reminders/${id.reminder}/snooze`, { minutes: 5 }, { minutes: 0 }],
      ['post', `/monitors/${id.monitor}/stop`],
      ['post', `/monitors/${id.monitor}/extend`, { days: 2 }, { days: 0 }],
      ['post', `/suggestions/${id.suggestion}/accept`],
      ['post', `/suggestions/${id.suggestion}/dismiss`],
      ['post', `/feed/items/${id.item}/discuss`],
    ]
    const state = async () => {
      const read = (path: string) =>
        api(client, 'get', `${V1}${path}`, { token: owner.token }).then((r) => r.body().data)
      return Promise.all(['/tasks', '/ideas', '/schedule', '/feed'].map(read))
    }
    const before = await state()
    for (const [method, path, json, invalid] of actions) {
      const foreign = await api(client, method as 'post', `${V1}${path}`, { token, json })
      assert.equal(foreign.status(), 404, `${method} ${path}: ${foreign.text()}`)
      if (invalid) {
        const bad = await api(client, method as 'post', `${V1}${path}`, {
          token: owner.token,
          json: invalid,
        })
        assert.equal(bad.status(), 422, path)
        assert.equal(bad.body().errors[0].code, 'E_VALIDATION_ERROR')
      }
    }
    for (const [method, path, json] of [
      ['post', '/goals', { title: 'No category' }],
      ['post', '/reminders', { body: '' }],
      ['post', '/digest', { time: '08:00' }],
      ['put', '/feed', { status: 'gone' }],
      ['post', '/feed/status', {}],
    ] as const) {
      const bad = await api(client, method, `${V1}${path}`, { token: owner.token, json })
      assert.equal(bad.status(), 422, path)
    }
    assert.deepEqual(await state(), before)
    await approval.refresh()
    assert.equal(approval.status, 'pending')
  })

  test('AC4: an approval that died can be asked for again (TSK-11)', async ({ assert, client }) => {
    const account = await signedIn('api-rerequest@test.local')
    const approval = await pendingApproval(account)
    await Approval.query().where('id', approval.id).update({ status: 'expired' })
    await Task.query()
      .where('id', approval.taskId)
      .update({ status: 'failed', finishedAt: DateTime.now().toSQL() })
    await TaskStep.query().where('id', approval.taskStepId).update({ status: 'failed' })

    const response = await api(client, 'post', `${V1}/tasks/${approval.taskId}/request-approval`, {
      token: account.token,
      json: { stepId: approval.taskStepId },
    })
    assert.equal(response.status(), 204, response.text())
    const again = await Approval.query()
      .where('task_step_id', approval.taskStepId)
      .where('status', 'pending')
    assert.lengthOf(again, 1)
  })

  test("AC5: a reminder's time is read in the account's timezone (ACC-11)", async ({
    assert,
    client,
  }) => {
    const { token } = await signedIn('api-cairo@test.local')
    const day = DateTime.now().setZone('Africa/Cairo').plus({ days: 3 }).toISODate()
    const added = await api(client, 'post', `${V1}/reminders`, {
      token,
      json: { body: 'Pay the rent', fireAt: `${day}T09:00` },
    })
    added.assertStatus(201)
    const schedule = await api(client, 'get', `${V1}/schedule`, { token })
    const [reminder] = schedule.body().data.reminders
    assert.equal(reminder.timezone, 'Africa/Cairo')
    const firesAt = DateTime.fromISO(reminder.nextFireAt).setZone('Africa/Cairo')
    assert.equal(firesAt.toFormat("yyyy-MM-dd'T'HH:mm"), `${day}T09:00`)

    const past = await api(client, 'post', `${V1}/reminders`, {
      token,
      json: { body: 'Too late', fireAt: '2020-01-01T09:00' },
      headers: { 'accept-language': 'en' },
    })
    assert.deepEqual(past.body().errors, [
      {
        code: 'INVALID_REMINDER_REQUEST',
        message: 'This time has passed. Choose a later one.',
        reason: 'fire_at_in_past',
      },
    ])
  })

  test('AC6: a refresh too soon answers 429 with its own code', async ({ assert, client }) => {
    const account = await signedIn('api-refresh@test.local')
    const feeds = await app.container.make(FeedService)
    await feeds.saveFeed(account.actor, { prompt: 'space' })
    for (const [path, code] of [
      ['/ideas/refresh', 'IDEAS_REFRESH_RATE_LIMITED'],
      ['/feed/refresh', 'FEED_REFRESH_RATE_LIMITED'],
    ]) {
      const first = await api(client, 'post', `${V1}${path}`, { token: account.token })
      assert.equal(first.status(), 202, first.text())
      const second = await api(client, 'post', `${V1}${path}`, { token: account.token })
      second.assertStatus(429)
      assert.equal(second.body().errors[0].code, code)
    }
  })
})
