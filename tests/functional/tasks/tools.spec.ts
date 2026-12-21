import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import User from '#models/user'
import AssistantToolRegistry from '#agent/tools/registry'
import {
  CancelTaskTool,
  CreateGoalTool,
  CreateTaskTool,
  PauseTaskTool,
  ReportGoalProgressTool,
  ResumeTaskTool,
  TaskStatusTool,
  resolveTaskToolDepsFromContainer,
} from '#agent/tools/task_tools'
import ConversationService from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import type { AssistantToolContext } from '#contracts/assistant_tool'

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Tools Tester', email, password: 'secret-password' })
}

function ctxFor(user: User, conversationId: string): AssistantToolContext {
  return {
    userId: user.id,
    conversationId,
    taskId: '00000000-0000-7000-8000-000000000000',
    signal: new AbortController().signal,
  }
}

async function ensureSensitiveFake(): Promise<void> {
  const registry = await app.container.make(AssistantToolRegistry)
  if (!registry.get('send_email')) {
    registry.register({
      name: 'send_email',
      category: 'gmail',
      description: 'fake sensitive email sender',
      sensitive: true,
      execution: 'inline',
      parametersSchema: { type: 'object', properties: {} },
      parametersValidator: vine.create({}),
      async execute() {
        return { sent: true }
      },
    })
  }
}

test.group('Planner tools (K052)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('create_goal tool persists under a category; disabled category refused', async ({
    assert,
  }) => {
    const user = await createUser('tools-goal@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const tool = new CreateGoalTool(resolveTaskToolDepsFromContainer)

    const created = (await tool.execute(ctxFor(user, conversation.id), {
      categoryKey: 'health',
      title: 'Sleep better',
    })) as { outcome: string; goalId: string }
    assert.equal(created.outcome, 'created')

    const goals = await app.container.make(GoalService)
    const listed = await goals.listGoalsForUser(user.id)
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].id, created.goalId)

    const allCategories = await goals.listAllCategories()
    const finance = allCategories.find((c) => c.key === 'finance')!
    await goals.updateCategory({ userId: user.id, via: 'admin' }, finance.id, { enabled: false })
    const refused = (await tool.execute(ctxFor(user, conversation.id), {
      categoryKey: 'finance',
      title: 'Debt-free',
    })) as { outcome: string }
    assert.equal(refused.outcome, 'category_disabled')
  })

  test('create_task tool: readonly queues, sensitive waits, over-cap refuses (TSK-03/04/15)', async ({
    assert,
  }) => {
    await ensureSensitiveFake()
    const user = await createUser('tools-task@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const tool = new CreateTaskTool(resolveTaskToolDepsFromContainer)
    const ctx = ctxFor(user, conversation.id)

    const readonly = (await tool.execute(ctx, {
      title: 'Triage the inbox',
      steps: [{ kind: 'tool', toolName: 'forget', title: 'Scan recent items' }],
    })) as { outcome: string; status: string; taskId: string }
    assert.equal(readonly.outcome, 'created')
    assert.equal(readonly.status, 'queued')

    const sensitive = (await tool.execute(ctx, {
      title: 'Email the team',
      steps: [
        { kind: 'tool', toolName: 'forget', title: 'Prepare the update' },
        { kind: 'tool', toolName: 'send_email', title: 'Send the update' },
      ],
    })) as { outcome: string; status: string; needsReview: boolean }
    assert.equal(sensitive.status, 'waiting_input')
    assert.isTrue(sensitive.needsReview)

    const over = (await tool.execute(ctx, {
      title: 'Too long',
      estimatedSeconds: 999_999,
      steps: [{ kind: 'model', title: 'One step' }],
    })) as { outcome: string; reason: string }
    assert.equal(over.outcome, 'over_cap')
    assert.equal(over.reason, 'max_seconds')
  })

  test('manage tools work from chat and foreign ids report not_found (TSK-08)', async ({
    assert,
  }) => {
    const user = await createUser('tools-manage@test.local')
    const foreign = await createUser('tools-manage-foreign@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const ctx = ctxFor(user, conversation.id)

    const created = (await new CreateTaskTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      title: 'Chat-managed task',
      steps: [{ kind: 'model', title: 'Only step' }],
    })) as { taskId: string }
    const taskId = created.taskId

    const status = (await new TaskStatusTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      taskId,
    })) as { outcome: string; status: string; stepCount: number }
    assert.equal(status.outcome, 'ok')
    assert.equal(status.stepCount, 1)

    const paused = (await new PauseTaskTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      taskId,
    })) as { outcome: string; status: string }
    assert.equal(paused.outcome, 'paused')
    assert.equal(paused.status, 'paused')

    const resumed = (await new ResumeTaskTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      taskId,
    })) as { outcome: string; status: string }
    assert.equal(resumed.outcome, 'resumed')
    assert.equal(resumed.status, 'queued')

    const foreignStatus = (await new TaskStatusTool(resolveTaskToolDepsFromContainer).execute(
      ctxFor(foreign, conversation.id),
      { taskId }
    )) as { outcome: string }
    assert.equal(foreignStatus.outcome, 'not_found')

    const cancelled = (await new CancelTaskTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      taskId,
    })) as { outcome: string; status: string }
    assert.equal(cancelled.outcome, 'cancelled')
    assert.equal(cancelled.status, 'cancelled')
  })

  test('report_goal_progress tool updates percent and done state (TSK-10)', async ({ assert }) => {
    const user = await createUser('tools-progress@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const ctx = ctxFor(user, conversation.id)

    const created = (await new CreateGoalTool(resolveTaskToolDepsFromContainer).execute(ctx, {
      categoryKey: 'productivity',
      title: 'Morning routine',
    })) as { goalId: string }

    const reported = (await new ReportGoalProgressTool(resolveTaskToolDepsFromContainer).execute(
      ctx,
      { goalId: created.goalId, percent: 100 }
    )) as {
      outcome: string
      progressPercent: number
      status: string
    }
    assert.equal(reported.outcome, 'reported')
    assert.equal(reported.progressPercent, 100)
    assert.equal(reported.status, 'done')
  })
})
