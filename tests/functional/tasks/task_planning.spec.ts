import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import User from '#models/user'
import Message from '#models/message'
import Task from '#models/task'
import AssistantToolRegistry from '#agent/tools/registry'
import type { AssistantTool } from '#contracts/assistant_tool'
import ConversationService from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import OutboxService from '#services/queue/outbox_service'
import ChatsService from '#services/chats/chats_service'
import TaskNotFoundException from '#exceptions/tasks/task_not_found_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import InvalidTaskTransitionException from '#exceptions/tasks/invalid_task_transition_exception'
import TaskCapExceededException from '#exceptions/tasks/task_cap_exceeded_exception'
import GoalNotFoundException from '#exceptions/tasks/goal_not_found_exception'
import type { Actor } from '#services/actor'

function fakeTool(name: string, sensitive: boolean): AssistantTool {
  return {
    name,
    category: 'gmail',
    description: `fake ${name}`,
    sensitive,
    execution: 'inline',
    parametersSchema: { type: 'object', properties: {} },
    parametersValidator: vine.create({}),
    async execute() {
      return { ok: true }
    },
  }
}

async function makePlanning(): Promise<TaskPlanningService> {
  const registry = new AssistantToolRegistry()
  registry.register(fakeTool('read_inbox', false))
  registry.register(fakeTool('send_email', true))
  return new TaskPlanningService(
    await app.container.make(ConversationService),
    await app.container.make(GoalService),
    registry,
    await app.container.make(InstanceSettingStoreService),
    await app.container.make(ActivityService),
    await app.container.make(UserRecipientService),
    await app.container.make(OutboxService)
  )
}

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Planning Tester', email, password: 'secret-password' })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'channel' }
}

async function mainConversation(user: User) {
  const conversations = await app.container.make(ConversationService)
  return conversations.getOrProvisionMain(user.id)
}

test.group('Task planning (K052)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('planner persists ordered steps with kinds, sensitivity and deps (TSK-02/03)', async ({
    assert,
  }) => {
    const user = await createUser('planning-order@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const result = await planning.planTask(actorFor(user), {
      title: 'Summarize inbox',
      conversationId: conversation.id,
      steps: [
        { kind: 'tool', toolName: 'read_inbox', title: 'Read the inbox', input: { limit: 5 } },
        { kind: 'model', title: 'Draft a summary', dependsOnIndexes: [0] },
      ],
    })
    assert.equal(result.status, 'queued')
    assert.equal(result.outcome, 'queued')
    assert.equal(result.stepCount, 2)

    const view = await planning.getTaskStatus(user.id, result.taskId)
    assert.deepEqual(
      view.steps.map((s) => [s.seq, s.kind, s.toolName, s.sensitive]),
      [
        [1, 'tool', 'read_inbox', false],
        [2, 'model', null, false],
      ]
    )
    assert.deepEqual(view.steps[1].dependsOnIndexes, [0])
    assert.equal(view.currentStepTitle, 'Read the inbox')

    const row = await Task.findOrFail(result.taskId)
    const plan = row.plan as { source: string; steps: Array<Record<string, unknown>> }
    assert.equal(plan.source, 'planner')
    assert.equal((plan.steps[0] as { title: string }).title, 'Read the inbox')
    assert.deepEqual((plan.steps[0] as { input: unknown }).input, { limit: 5 })
  })

  test('sensitive step waits with a presented plan card; hint cannot downgrade (TSK-04)', async ({
    assert,
  }) => {
    const user = await createUser('planning-sensitive@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const result = await planning.planTask(actorFor(user), {
      title: 'Email the report',
      conversationId: conversation.id,
      steps: [
        { kind: 'tool', toolName: 'read_inbox', title: 'Read the inbox' },
        // sensitiveHint:false lies — registry says sensitive.
        { kind: 'tool', toolName: 'send_email', title: 'Send the report', sensitiveHint: false },
      ],
    })
    assert.equal(result.status, 'waiting_input')
    assert.isTrue(result.needsReview)

    const view = await planning.getTaskStatus(user.id, result.taskId)
    assert.equal(view.steps[1].sensitive, true)

    const messages = await Message.query().where('userId', user.id).where('role', 'assistant')
    const cardMessage = messages.find((m) => {
      const card = m.card as { type?: string; id?: string } | null
      return card?.type === 'task' && card?.id === result.taskId
    })
    assert.isDefined(cardMessage)
    assert.include(cardMessage!.content ?? '', 'Send the report')

    // K042: the stored stub resolves live to status/title in chats.
    const chats = await app.container.make(ChatsService)
    const history = await chats.getHistoryPage(user.id, conversation.id)
    const resolved = history.messages.find(
      (m) => m.card?.type === 'task' && m.card?.id === result.taskId
    )
    assert.isDefined(resolved)
    assert.equal(resolved!.card?.status, 'waiting_input')
    assert.equal(resolved!.card?.title, 'Email the report')
  })

  test('input step parks waiting_input and asks; assumptions are announced (TSK-05)', async ({
    assert,
  }) => {
    const user = await createUser('planning-input@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const result = await planning.planTask(actorFor(user), {
      title: 'Pay the invoice',
      conversationId: conversation.id,
      steps: [
        { kind: 'tool', toolName: 'read_inbox', title: 'Find the invoice' },
        { kind: 'input', title: 'Ask for the recipient account' },
      ],
      assumptions: ['The due date is next Monday'],
    })
    assert.equal(result.status, 'waiting_input')
    assert.isTrue(result.hasInputStep)

    const messages = await Message.query().where('userId', user.id).where('role', 'assistant')
    const cardMessage = messages.find((m) => {
      const card = m.card as { type?: string; id?: string } | null
      return card?.type === 'task' && card?.id === result.taskId
    })
    assert.isDefined(cardMessage)
    assert.include(cardMessage!.content ?? '', 'Assumption: The due date is next Monday')
  })

  test('over-cap plans are refused with the reason and persist nothing (TSK-15)', async ({
    assert,
  }) => {
    const user = await createUser('planning-caps@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)
    const store = await app.container.make(InstanceSettingStoreService)
    await store.upsert('task_max_steps', { value: 2 }, null)

    const error = await planning
      .planTask(actorFor(user), {
        title: 'Too many steps',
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
    assert.equal((error as TaskCapExceededException).actual, 3)

    const timeError = await planning
      .planTask(actorFor(user), {
        title: 'Too slow',
        conversationId: conversation.id,
        steps: [{ kind: 'model', title: 'One' }],
        estimatedSeconds: 14_401,
      })
      .catch((e: unknown) => e)
    assert.instanceOf(timeError, TaskCapExceededException)
    assert.equal((timeError as TaskCapExceededException).reason, 'max_seconds')

    assert.equal(
      await Task.query()
        .where('userId', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )
  })

  test('unknown tool and broken deps refuse the plan; foreign goal 404s first', async ({
    assert,
  }) => {
    const user = await createUser('planning-invalid@test.local')
    const other = await createUser('planning-other@test.local')
    const planning = await makePlanning()
    const goals = await app.container.make(GoalService)
    const conversation = await mainConversation(user)
    const foreignGoal = await goals.createGoal(actorFor(other), {
      categoryKey: 'health',
      title: 'Theirs',
    })

    const unknown = await planning
      .planTask(actorFor(user), {
        title: 'Bad tool',
        conversationId: conversation.id,
        steps: [{ kind: 'tool', toolName: 'nope_tool', title: 'Do it' }],
      })
      .catch((e: unknown) => e)
    assert.instanceOf(unknown, InvalidTaskPlanException)
    assert.equal((unknown as InvalidTaskPlanException).reason, 'unknown_tool')
    assert.equal((unknown as InvalidTaskPlanException).toolName, 'nope_tool')

    await assert.rejects(
      () =>
        planning.planTask(actorFor(user), {
          title: 'Bad deps',
          conversationId: conversation.id,
          steps: [{ kind: 'model', title: 'One', dependsOnIndexes: [3] }],
        }),
      InvalidTaskPlanException
    )

    await assert.rejects(
      () =>
        planning.planTask(actorFor(user), {
          title: 'Foreign goal',
          goalId: foreignGoal.id,
          conversationId: conversation.id,
          steps: [{ kind: 'model', title: 'One' }],
        }),
      GoalNotFoundException
    )
    assert.equal(
      await Task.query()
        .where('userId', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )
  })

  test('update_task re-plans and re-validates caps/review (TSK-08)', async ({ assert }) => {
    const user = await createUser('planning-update@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const created = await planning.planTask(actorFor(user), {
      title: 'Read only',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'read_inbox', title: 'Read it' }],
    })
    assert.equal(created.status, 'queued')

    const updated = await planning.updateTask(actorFor(user), created.taskId, {
      steps: [
        { kind: 'tool', toolName: 'read_inbox', title: 'Read it again' },
        { kind: 'tool', toolName: 'send_email', title: 'Send it' },
      ],
    })
    assert.equal(updated.status, 'waiting_input')

    const view = await planning.getTaskStatus(user.id, created.taskId)
    assert.deepEqual(
      view.steps.map((s) => s.title),
      ['Read it again', 'Send it']
    )
  })

  test('K052-R5: title-only update with over-cap estimate is refused, nothing persisted', async ({
    assert,
  }) => {
    const user = await createUser('planning-r5@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const created = await planning.planTask(actorFor(user), {
      title: 'Original title',
      conversationId: conversation.id,
      steps: [{ kind: 'model', title: 'Only step' }],
    })
    assert.equal(created.status, 'queued')

    const error = await planning
      .updateTask(actorFor(user), created.taskId, {
        title: 'New title',
        estimatedSeconds: 999_999,
      })
      .catch((e: unknown) => e)
    assert.instanceOf(error, TaskCapExceededException)
    assert.equal((error as TaskCapExceededException).reason, 'max_seconds')

    const row = await Task.findOrFail(created.taskId)
    assert.equal(row.title, 'Original title')
    assert.equal(row.status, 'queued')
  })

  test('pause/resume/cancel status writes with plan confirmation gate (TSK-08)', async ({
    assert,
  }) => {
    const user = await createUser('planning-manage@test.local')
    const foreign = await createUser('planning-manage-foreign@test.local')
    const planning = await makePlanning()
    const conversation = await mainConversation(user)

    const created = await planning.planTask(actorFor(user), {
      title: 'Manage me',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'send_email', title: 'Send it' }],
    })
    assert.equal(created.status, 'waiting_input')

    // waiting_input resume needs explicit confirmation.
    const refused = await planning
      .resumeTask(actorFor(user), created.taskId)
      .catch((e: unknown) => e)
    assert.instanceOf(refused, InvalidTaskTransitionException)
    assert.equal((refused as InvalidTaskTransitionException).reason, 'plan_confirmation_required')

    assert.equal(await planning.pauseTask(actorFor(user), created.taskId), 'paused')
    let row = await Task.findOrFail(created.taskId)
    assert.equal(row.pausedReason, 'user')

    // K052-R7: the plan needs review (sensitive step), so resuming
    // the PAUSED task still requires explicit confirmation — the
    // gate reads the stored plan, not the current status.
    const pausedRefused = await planning
      .resumeTask(actorFor(user), created.taskId)
      .catch((e: unknown) => e)
    assert.instanceOf(pausedRefused, InvalidTaskTransitionException)
    assert.equal(
      (pausedRefused as InvalidTaskTransitionException).reason,
      'plan_confirmation_required'
    )
    assert.equal(
      await planning.resumeTask(actorFor(user), created.taskId, { confirmPlan: true }),
      'queued'
    )

    // Foreign ids 404 on every manage action.
    await assert.rejects(
      () => planning.pauseTask(actorFor(foreign), created.taskId),
      TaskNotFoundException
    )
    await assert.rejects(
      () => planning.cancelTask(actorFor(foreign), created.taskId),
      TaskNotFoundException
    )
    await assert.rejects(
      () => planning.getTaskStatus(foreign.id, created.taskId),
      TaskNotFoundException
    )

    assert.equal(await planning.cancelTask(actorFor(user), created.taskId), 'cancelled')
    row = await Task.findOrFail(created.taskId)
    assert.isNotNull(row.finishedAt)

    const again = await planning.cancelTask(actorFor(user), created.taskId).catch((e: unknown) => e)
    assert.instanceOf(again, InvalidTaskTransitionException)
  })
})
