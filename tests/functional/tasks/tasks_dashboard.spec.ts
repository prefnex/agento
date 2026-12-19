import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import Task from '#models/task'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import ConversationService from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import RunRepository from '#repositories/conversations/run_repository'
import TaskCapExceededException from '#exceptions/tasks/task_cap_exceeded_exception'
import type { Actor } from '#services/actor'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string, role = 'user'): Promise<User> {
  const user = await User.create({
    fullName: 'Tasks Dashboard Tester',
    email,
    password: 'secret-password',
    role,
    status: 'active',
    locale: 'en',
  })
  if (role === 'instance_admin') {
    const service = await app.container.make(TwoFactorService)
    const actor = { userId: user.id, via: 'dashboard' as const }
    const setup = await service.beginSetup(actor, Date.now())
    await service.confirmSetup(
      actor,
      TOTP.generate({ secret: setup.manualSecret }),
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 15 * 60_000
    )
  }
  return user
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

test.group('Tasks dashboard (K052)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('props carry tab groups, inspector steps, goals with progress and enabled categories only', async ({
    assert,
    client,
  }) => {
    const user = await createUser('dash-props@test.local')
    const conversations = await app.container.make(ConversationService)
    const goals = await app.container.make(GoalService)
    const planning = await app.container.make(TaskPlanningService)
    const conversation = await conversations.getOrProvisionMain(user.id)

    const health = await goals.createGoal(actorFor(user), {
      categoryKey: 'health',
      title: 'Run a 10k',
    })
    await goals.reportProgress(actorFor(user), health.id, 25)

    // All-readonly plan → queued (running group); cancelled → done group.
    const queued = await planning.planTask(actorFor(user), {
      title: 'Read the reports',
      conversationId: conversation.id,
      steps: [{ kind: 'model', title: 'Summarize reports' }],
    })
    const doomed = await planning.planTask(actorFor(user), {
      title: 'Old plan',
      conversationId: conversation.id,
      steps: [{ kind: 'model', title: 'Legacy step' }],
    })
    await planning.cancelTask(actorFor(user), doomed.taskId)

    const allForFinance = await goals.listAllCategories()
    const finance = allForFinance.find((c) => c.key === 'finance')!
    await goals.updateCategory({ userId: user.id, via: 'admin' }, finance.id, { enabled: false })

    const page = await client
      .get('/tasks')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('tasks/index')

    const tasks = page.inertiaProps.tasks as Array<Record<string, unknown>>
    const queuedProp = tasks.find((t) => t.id === queued.taskId)
    assert.equal(queuedProp?.group, 'running')
    assert.equal(queuedProp?.status, 'queued')
    const steps = queuedProp?.steps as Array<Record<string, unknown>>
    assert.equal(steps[0].title, 'Summarize reports')
    assert.equal(queuedProp?.currentStepTitle, 'Summarize reports')
    const doneProp = tasks.find((t) => t.id === doomed.taskId)
    assert.equal(doneProp?.group, 'done')
    assert.equal(doneProp?.status, 'cancelled')

    const goalProps = page.inertiaProps.goals as Array<Record<string, unknown>>
    const goalProp = goalProps.find((g) => g.id === health.id)
    assert.equal(goalProp?.progressPercent, 25)
    assert.equal((goalProp?.category as { key: string }).key, 'health')
    assert.isString(goalProp?.lastUpdateAt)

    const categories = page.inertiaProps.categories as Array<Record<string, unknown>>
    assert.isFalse(categories.some((c) => c.key === 'finance'))
    assert.isTrue(categories.some((c) => c.key === 'health'))
  })

  test('dashboard creates a goal and pauses/resumes a task; foreign task 404s', async ({
    assert,
    client,
  }) => {
    const user = await createUser('dash-actions@test.local')
    const other = await createUser('dash-actions-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const goals = await app.container.make(GoalService)
    const planning = await app.container.make(TaskPlanningService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const session = await authSessionFor(user)

    const categories = await goals.listEnabledCategories()
    const health = categories.find((c) => c.key === 'health')!
    const created = await client
      .post('/tasks/goals')
      .withSession(session)
      .form({ categoryId: health.id, title: 'Sleep eight hours' })
      .withCsrfToken()
      .redirects(0)
    created.assertStatus(302)
    assert.lengthOf(await goals.listGoalsForUser(user.id), 1)

    const planned = await planning.planTask(actorFor(user), {
      title: 'Manage from dashboard',
      conversationId: conversation.id,
      steps: [{ kind: 'model', title: 'Step one' }],
    })

    const paused = await client
      .post(`/tasks/${planned.taskId}/pause`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    paused.assertStatus(302)
    const pausedRow = await Task.findOrFail(planned.taskId)
    assert.equal(pausedRow.status, 'paused')

    const resumed = await client
      .post(`/tasks/${planned.taskId}/resume`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    resumed.assertStatus(302)
    const resumedRow = await Task.findOrFail(planned.taskId)
    assert.equal(resumedRow.status, 'queued')

    const foreign = await client
      .post(`/tasks/${planned.taskId}/pause`)
      .withSession(await authSessionFor(other))
      .withCsrfToken()
      .redirects(0)
    foreign.assertStatus(404)
  })

  test('admin categories: regular user 403, admin edits labels and disables (TSK-14)', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('dash-admin@test.local', 'instance_admin')
    const regular = await createUser('dash-regular@test.local')
    const goals = await app.container.make(GoalService)

    const denied = await client
      .get('/admin/goal-categories')
      .withSession(await authSessionFor(regular))
    denied.assertStatus(403)

    const page = await client
      .get('/admin/goal-categories')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/goal_categories')
    const categories = page.inertiaProps.categories as Array<Record<string, unknown>>
    assert.lengthOf(categories, 7)
    assert.include(
      categories.map((c) => c.key),
      'health'
    )

    const finance = categories.find((c) => c.key === 'finance')!
    const updated = await client
      .patch(`/admin/goal-categories/${finance.id}`)
      .withSession(await authSessionFor(admin))
      .form({ labelEn: 'Money', enabled: false })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)

    const after = await goals.listAllCategories()
    const updatedFinance = after.find((c) => c.key === 'finance')!
    assert.equal(updatedFinance.enabled, false)
    assert.equal((updatedFinance.label as Record<string, string>).en, 'Money')
    const enabledAfter = await goals.listEnabledCategories()
    assert.isFalse(enabledAfter.some((c) => c.key === 'finance'))
  })

  test('K052-R2: per-turn bookkeeping tasks never appear on the dashboard', async ({
    assert,
    client,
  }) => {
    const user = await createUser('dash-r2@test.local')
    const conversations = await app.container.make(ConversationService)
    const planning = await app.container.make(TaskPlanningService)
    const conversation = await conversations.getOrProvisionMain(user.id)

    // A turn task exactly as the run loop mints it (running, turn plan).
    const runRepository = new RunRepository()
    const turnTask = await runRepository.createTask({
      userId: user.id,
      conversationId: conversation.id,
      plan: { triggerMessageId: 'x', throughMessageId: 'y' },
    })
    const planned = await planning.planTask(actorFor(user), {
      title: 'Planned task',
      conversationId: conversation.id,
      steps: [{ kind: 'model', title: 'Planned step' }],
    })

    const page = await client
      .get('/tasks')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    const taskProps = page.inertiaProps.tasks as Array<Record<string, unknown>>
    assert.deepEqual(
      taskProps.map((t) => t.id),
      [planned.taskId]
    )
    assert.isFalse(taskProps.some((t) => t.id === turnTask.id))
  })

  test('K052-R3: goal in a disabled category stays listed with progress; picker excludes it', async ({
    assert,
    client,
  }) => {
    const user = await createUser('dash-r3@test.local')
    const goals = await app.container.make(GoalService)

    const goal = await goals.createGoal(actorFor(user), {
      categoryKey: 'finance',
      title: 'Debt-free by winter',
    })
    await goals.reportProgress(actorFor(user), goal.id, 60)
    const all = await goals.listAllCategories()
    const finance = all.find((c) => c.key === 'finance')!
    await goals.updateCategory({ userId: user.id, via: 'admin' }, finance.id, {
      enabled: false,
    })

    const page = await client
      .get('/tasks')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    const goalProps = page.inertiaProps.goals as Array<Record<string, unknown>>
    const prop = goalProps.find((g) => g.id === goal.id)
    assert.isDefined(prop)
    assert.equal(prop?.progressPercent, 60)
    assert.equal((prop?.category as { key: string }).key, 'finance')
    assert.equal((prop?.category as { label: Record<string, string> }).label.en, 'Finance')

    const categories = page.inertiaProps.categories as Array<Record<string, unknown>>
    assert.isFalse(categories.some((c) => c.key === 'finance'))
  })

  test('K052-R4: admin edits task caps on instance settings; planning enforces them; regular 403', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('dash-r4-admin@test.local', 'instance_admin')
    const regular = await createUser('dash-r4-regular@test.local')
    const planning = await app.container.make(TaskPlanningService)
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(admin.id)

    const denied = await client
      .patch('/admin/instance/task-caps')
      .withSession(await authSessionFor(regular))
      .form({ taskMaxSteps: 2, taskMaxSeconds: 14400, taskStepMaxAttempts: 3 })
      .withCsrfToken()
      .redirects(0)
    denied.assertStatus(403)

    const updated = await client
      .patch('/admin/instance/task-caps')
      .withSession(await authSessionFor(admin))
      .form({
        taskMaxSteps: 2,
        taskMaxSeconds: 14400,
        taskStepMaxAttempts: 3,
        taskMaxCostUsd: '0.5',
        taskConcurrencyDefault: '1',
      })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)

    const caps = await planning.getCaps()
    assert.deepEqual(caps, {
      maxSteps: 2,
      maxSeconds: 14400,
      maxStepAttempts: 3,
      maxCostUsd: 0.5,
      concurrencyDefault: 1,
    })

    const error = await planning
      .planTask(actorFor(admin), {
        title: 'Over the new cap',
        conversationId: conversation.id,
        steps: [
          { kind: 'model', title: 'One' },
          { kind: 'model', title: 'Two' },
          { kind: 'model', title: 'Three' },
        ],
      })
      .catch((e: unknown) => e)
    assert.instanceOf(error, TaskCapExceededException)
    assert.equal((error as TaskCapExceededException).reason, 'max_steps')
    assert.equal((error as TaskCapExceededException).limit, 2)

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    const taskCaps = page.inertiaProps.taskCaps as Record<string, unknown>
    assert.equal(taskCaps.maxSteps, 2)
    assert.equal(taskCaps.maxCostUsd, 0.5)
    assert.equal(taskCaps.concurrencyDefault, 1)
  })
})
