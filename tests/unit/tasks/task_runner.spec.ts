import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Goal from '#models/goal'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Notification from '#models/notification'
import Approval from '#models/approval'
import ActivityLog from '#models/activity_log'
import UsageRecord from '#models/usage_record'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, {
  type AiGenerateTextInput,
  type AiGenerateTextResult,
} from '#contracts/ai_gateway'
import {
  ChannelSender,
  type EditTextOptions,
  type SendTextOptions,
} from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import type { AssistantTool } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import ConversationService from '#services/conversations/conversation_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import TaskRunnerService from '#services/tasks/task_runner_service'
import NotificationService, { quietDeliverAfter } from '#services/tasks/notification_service'
import ApprovalService from '#services/approvals/approval_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import GoalService from '#services/tasks/goal_service'
import type { Actor } from '#services/actor'
import StorageLocationUnavailableException from '#exceptions/vault/storage_location_unavailable_exception'

class FakeGateway extends AiGateway {
  inputs: AiGenerateTextInput[] = []
  replyText = 'model output'

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    this.inputs.push(input)
    return {
      text: this.replyText,
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: 0,
      modelId: 'fake-model-id',
      providerId: 'fake-provider',
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(): Promise<never> {
    throw new Error('runner uses generateText')
  }

  async embed(): Promise<never> {
    throw new Error('embed not used in runner tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

class RecordingSender extends ChannelSender {
  texts: string[] = []

  async sendText(_externalChatId: string, text: string, _options?: SendTextOptions) {
    this.texts.push(text)
    return { externalMessageId: `ext-${this.texts.length}` }
  }

  async editText(
    _externalChatId: string,
    _externalMessageId: string,
    text: string,
    _options?: EditTextOptions
  ) {
    this.texts.push(text)
  }

  async sendTyping() {}

  async deleteMessage() {}
}

interface EnqueueCall {
  jobName: string
  payload: Record<string, unknown>
  options: Record<string, unknown>
}

type Cleanup = (callback: () => void | Promise<void>) => void

function recordEnqueues(cleanup: Cleanup): Promise<EnqueueCall[]> {
  return (async () => {
    const calls: EnqueueCall[] = []
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async (
      jobName: string,
      payload: unknown,
      options?: Record<string, unknown>
    ) => {
      calls.push({ jobName, payload: payload as Record<string, unknown>, options: options ?? {} })
      return { id: 'recorded-job' } as never
    }) as typeof queue.enqueue
    cleanup(() => {
      queue.enqueue = originalEnqueue
    })
    return calls
  })()
}

interface ToolFakes {
  calls: Record<string, number>
  vaultAvailable: boolean
  gate: Promise<void>
  releaseGate: () => void
  enteredGate: Promise<void>
}

function makeTools(): { tools: AssistantTool[]; fakes: ToolFakes } {
  const fakes: ToolFakes = {
    calls: {},
    vaultAvailable: false,
    gate: Promise.resolve(),
    releaseGate: () => {},
    enteredGate: Promise.resolve(),
  }
  const bump = (name: string) => {
    fakes.calls[name] = (fakes.calls[name] ?? 0) + 1
  }
  const tool = (
    name: string,
    sensitive: boolean,
    run: (args: Record<string, unknown>) => Promise<unknown>
  ): AssistantTool => ({
    name,
    category: 'tasks',
    description: `fake ${name}`,
    sensitive,
    execution: 'inline',
    parametersSchema: { type: 'object', properties: { text: { type: 'string' } } },
    parametersValidator: vine.create({ text: vine.string().optional() }),
    async execute(_ctx, args) {
      bump(name)
      return run(args)
    },
  })
  const gateWaiters: Array<() => void> = []
  const gate = Promise.withResolvers<void>()
  fakes.gate = gate.promise
  fakes.releaseGate = gate.resolve
  const entered = Promise.withResolvers<void>()
  gateWaiters.push(entered.resolve)
  fakes.enteredGate = entered.promise
  const tools = [
    tool('read_tool', false, async (args) => ({ read: args.text ?? null })),
    tool('send_tool', true, async (args) => ({ sent: args.text ?? null })),
    tool('fail_tool', false, async () => {
      throw new Error('boom')
    }),
    tool('vault_tool', false, async () => {
      if (!fakes.vaultAvailable) {
        throw new StorageLocationUnavailableException()
      }
      return { bytes: true }
    }),
    tool('gate_tool', false, async () => {
      for (const wake of gateWaiters.splice(0)) {
        wake()
      }
      await fakes.gate
      return { gated: true }
    }),
  ]
  return { tools, fakes }
}

interface Setup {
  gateway: FakeGateway
  enqueues: EnqueueCall[]
  fakes: ToolFakes
  runner: TaskRunnerService
  planning: TaskPlanningService
  approvals: ApprovalService
  notificationsSvc: NotificationService
  outbound: OutboundDeliveryService
}

async function setup(cleanup: Cleanup): Promise<Setup> {
  const gateway = new FakeGateway()
  const sender = new RecordingSender()
  const { tools, fakes } = makeTools()
  const registry = new AssistantToolRegistry()
  for (const tool of tools) {
    registry.register(tool)
  }
  app.container.swap(AiGateway, () => gateway)
  app.container.swap(ChannelSender, () => sender)
  app.container.swap(OutboundStateStore, () => new InMemoryOutboundStateStore())
  app.container.swap(AssistantToolRegistry, () => registry)
  cleanup(() => {
    app.container.restore(AiGateway)
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
    app.container.restore(AssistantToolRegistry)
  })
  const outbound = await app.container.make(OutboundDeliveryService)
  outbound.setClockForTesting(
    () => 1_000_000,
    async () => {}
  )
  app.container.swap(OutboundDeliveryService, () => outbound)
  cleanup(() => app.container.restore(OutboundDeliveryService))
  const enqueues = await recordEnqueues(cleanup)
  return {
    gateway,
    enqueues,
    fakes,
    runner: await app.container.make(TaskRunnerService),
    planning: await app.container.make(TaskPlanningService),
    approvals: await app.container.make(ApprovalService),
    notificationsSvc: await app.container.make(NotificationService),
    outbound,
  }
}

async function makeUser(email: string, timezone = 'UTC'): Promise<User> {
  return User.create({
    fullName: 'Runner Tester',
    email,
    password: 'secret-password',
    locale: 'en',
    timezone,
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

async function mainConversationId(user: User): Promise<string> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await conversations.getOrProvisionMain(user.id)
  return conversation.id
}

function cardId(message: Message): string | null {
  const card = message.card
  return card && typeof card === 'object' && 'id' in card && typeof card.id === 'string'
    ? card.id
    : null
}

function payloadText(row: Notification): string {
  const payload = row.payload
  if (
    payload &&
    typeof payload === 'object' &&
    'text' in payload &&
    typeof payload.text === 'string'
  ) {
    return payload.text
  }
  return ''
}

async function setInstanceSetting(key: string, value: number): Promise<void> {
  const store = await app.container.make(InstanceSettingStoreService)
  await store.upsert(key, { value }, null)
}

async function makeFakeModelId(): Promise<string> {
  const provider = await AiProvider.create({
    name: 'Runner Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-runner-model',
    capabilities: ['chat'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: '0',
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  return model.id
}

test.group('TaskRunnerService (K053)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('BG-01: a started task completes in the background and notifies the origin conversation', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, gateway } = await setup(cleanup)
    const user = await makeUser('bg01@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Summarize then file it',
      conversationId,
      steps: [
        { kind: 'tool', toolName: 'read_tool', title: 'Read it', input: { text: 'hi' } },
        { kind: 'model', title: 'Summarize it', dependsOnIndexes: [0] },
      ],
    })
    assert.equal(planned.status, 'queued')

    // No chat session is involved from here on — the dispatch pass
    // below is all that runs the plan to completion.
    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'completed')
    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'completed')
    const steps = await TaskStep.query().where('taskId', planned.taskId).orderBy('seq', 'asc')
    assert.deepEqual(
      steps.map((s) => s.status),
      ['succeeded', 'succeeded']
    )
    assert.equal(gateway.inputs.length, 1)
    assert.equal(gateway.inputs[0].taskId, planned.taskId)

    const rows = await Notification.query().where('userId', user.id)
    assert.isTrue(rows.some((r) => r.kind === 'task.completed' && r.urgent === false))
    const systemMessages = await Message.query()
      .where('conversationId', conversationId)
      .where('role', 'system')
    const card = systemMessages.find((m) => cardId(m) === planned.taskId)
    assert.isDefined(card)
    const started = await ActivityLog.query()
      .where('userId', user.id)
      .where('action', 'task.started')
    const finished = await ActivityLog.query()
      .where('userId', user.id)
      .where('action', 'task.completed')
    assert.isTrue(started.length >= 1)
    assert.isTrue(finished.length >= 1)
  })

  test('TSK-06: a sensitive step parks while an independent step completes; approval executes it exactly once', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, approvals, fakes, enqueues } = await setup(cleanup)
    const user = await makeUser('tsk06@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Read and send',
      conversationId,
      steps: [
        { kind: 'tool', toolName: 'send_tool', title: 'Send it', input: { text: 'hello' } },
        {
          kind: 'tool',
          toolName: 'read_tool',
          title: 'Read it',
          input: { text: 'x' },
          dependsOnIndexes: [],
        },
      ],
    })
    assert.equal(planned.status, 'waiting_input')
    await planning.resumeTask(actorFor(user), planned.taskId, { confirmPlan: true })

    const first = await runner.dispatchTask(planned.taskId)
    assert.equal(first, 'waiting_approval')
    assert.equal(fakes.calls['send_tool'] ?? 0, 0)
    assert.equal(fakes.calls['read_tool'], 1)
    let task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'waiting_approval')
    const pending = await Approval.query()
      .where('taskId', planned.taskId)
      .where('status', 'pending')
    assert.equal(pending.length, 1)

    enqueues.length = 0
    const decided = await approvals.decide(actorFor(user), pending[0].id, 'approve', {
      via: 'dashboard',
    })
    assert.equal(decided.outcome, 'decided')
    // Planner tasks resume through the dispatch job, never the turn resume.
    assert.isTrue(
      enqueues.some((e) => e.jobName === 'task.dispatch' && e.payload.taskId === planned.taskId)
    )
    assert.isFalse(enqueues.some((e) => e.jobName === 'assistant.turn.resume'))

    const second = await runner.dispatchTask(planned.taskId)
    assert.equal(second, 'completed')
    assert.equal(fakes.calls['send_tool'], 1)
    task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'completed')

    // A redelivery never re-executes the approved step.
    await runner.dispatchTask(planned.taskId)
    assert.equal(fakes.calls['send_tool'], 1)
  })

  test('TSK-09/R9: spaced retries re-enqueue with delay; exhausting attempts fails the task and skips dependents', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes, enqueues } = await setup(cleanup)
    await setInstanceSetting('task_step_max_attempts', 3)
    const user = await makeUser('tsk09@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Failing chain',
      conversationId,
      steps: [
        { kind: 'tool', toolName: 'fail_tool', title: 'Always fails', dependsOnIndexes: [] },
        { kind: 'tool', toolName: 'read_tool', title: 'Depends on failure', dependsOnIndexes: [0] },
        { kind: 'tool', toolName: 'read_tool', title: 'Independent', dependsOnIndexes: [] },
      ],
    })
    const [failStep] = await TaskStep.query().where('taskId', planned.taskId).orderBy('seq', 'asc')

    enqueues.length = 0
    const first = await runner.dispatchTask(planned.taskId)
    assert.equal(first, 'retry_scheduled')
    assert.equal(fakes.calls['fail_tool'], 1)
    // Independent step ran in the same pass; the dependent never executed.
    assert.equal(fakes.calls['read_tool'], 1)
    const delayed = enqueues.filter(
      (e) =>
        e.jobName === 'task.dispatch' && typeof e.options.delay === 'number' && e.options.delay > 0
    )
    assert.lengthOf(delayed, 1)
    assert.equal(delayed[0].options.jobId, `task:retry:${failStep.id}:2`)

    // The delayed wake-ups fire the remaining attempts, then exhaustion fails.
    assert.equal(await runner.dispatchTask(planned.taskId), 'retry_scheduled')
    assert.equal(fakes.calls['fail_tool'], 2)
    assert.equal(await runner.dispatchTask(planned.taskId), 'failed')
    assert.equal(fakes.calls['fail_tool'], 3)
    assert.equal(fakes.calls['read_tool'], 1)
    const steps = await TaskStep.query().where('taskId', planned.taskId).orderBy('seq', 'asc')
    assert.deepEqual(
      steps.map((s) => s.status),
      ['failed', 'skipped', 'succeeded']
    )
    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'failed')
    const rows = await Notification.query().where('userId', user.id)
    const failed = rows.find((r) => r.kind === 'task.failed')
    assert.isDefined(failed)
    assert.isTrue(failed!.urgent)
    assert.include(payloadText(failed!), 'A step failed after all its attempts')
    assert.include(payloadText(failed!), 'Options:')
  })

  test('TSK-15: max steps mid-run pauses with budget and stops further steps', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('tsk15steps@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Two reads',
      conversationId,
      steps: [
        { kind: 'tool', toolName: 'read_tool', title: 'One', dependsOnIndexes: [] },
        { kind: 'tool', toolName: 'read_tool', title: 'Two', dependsOnIndexes: [] },
      ],
    })
    await setInstanceSetting('task_max_steps', 1)

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_budget')
    assert.equal(fakes.calls['read_tool'], 1)
    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'paused')
    assert.equal(task.pausedReason, 'budget')
    const rows = await Notification.query().where('userId', user.id)
    const paused = rows.find((r) => r.kind === 'task.paused_budget')
    assert.isDefined(paused)
    assert.isTrue(paused!.urgent)
    assert.include(payloadText(paused!), 'Step limit reached')
  })

  test('TSK-15: wall-time cap pauses before executing further steps', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('tsk15time@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Slow read',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    await setInstanceSetting('task_max_seconds', 60)
    await Task.query()
      .where('id', planned.taskId)
      .update({ startedAt: DateTime.now().minus({ hours: 2 }).toJSDate() })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_budget')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)
    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.pausedReason, 'budget')
  })

  test('TSK-15: recorded usage cost over task_max_cost_usd pauses the task', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('tsk15cost@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Pricey read',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    await setInstanceSetting('task_max_cost_usd', 1)
    const modelId = await makeFakeModelId()
    await UsageRecord.create({
      userId: user.id,
      taskId: planned.taskId,
      modelId,
      kind: 'chat',
      inputTokens: 100,
      outputTokens: 100,
      cachedTokens: 0,
      audioSeconds: null,
      providerCostUsd: '1.500000',
      viaByok: false,
      fallbackUsed: false,
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_budget')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)
    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.pausedReason, 'budget')
  })

  test('BG-04: with concurrency limit 1 the second task stays queued until the first finishes', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    await setInstanceSetting('task_concurrency_default', 1)
    const user = await makeUser('bg04@test.local')
    const conversationId = await mainConversationId(user)
    const first = await planning.planTask(actorFor(user), {
      title: 'First',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })
    const second = await planning.planTask(actorFor(user), {
      title: 'Second',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })

    const dispatching = runner.dispatchTask(first.taskId)
    await fakes.enteredGate
    const blocked = await runner.dispatchTask(second.taskId)
    assert.equal(blocked, 'queued_limited')
    const secondRow = await Task.findOrFail(second.taskId)
    assert.equal(secondRow.status, 'queued')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)

    fakes.releaseGate()
    assert.equal(await dispatching, 'completed')

    await runner.runSweep()
    const promoted = await Task.findOrFail(second.taskId)
    assert.equal(promoted.status, 'completed')
    assert.equal(fakes.calls['read_tool'], 1)
  })

  test('TSK-11: an expired approval never executes; re-request asks fresh and approval then resumes', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, approvals, fakes } = await setup(cleanup)
    const user = await makeUser('tsk11@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Send later',
      conversationId,
      steps: [
        {
          kind: 'tool',
          toolName: 'send_tool',
          title: 'Send',
          input: { text: 'hi' },
          dependsOnIndexes: [],
        },
      ],
    })
    await planning.resumeTask(actorFor(user), planned.taskId, { confirmPlan: true })
    assert.equal(await runner.dispatchTask(planned.taskId), 'waiting_approval')
    const approval = await Approval.query().where('taskId', planned.taskId).firstOrFail()
    const step = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()

    await Approval.query()
      .where('id', approval.id)
      .update({ expiresAt: DateTime.now().minus({ hours: 1 }).toJSDate() })
    const flipped = await approvals.expirePending()
    assert.equal(flipped, 1)
    assert.equal(await runner.dispatchTask(planned.taskId), 'failed')
    assert.equal(fakes.calls['send_tool'] ?? 0, 0)
    const skippedStep = await TaskStep.findOrFail(step.id)
    assert.equal(skippedStep.status, 'skipped')

    // Clicking approve after expiry changes nothing.
    const late = await approvals.decide(actorFor(user), approval.id, 'approve', {
      via: 'dashboard',
    })
    assert.equal(late.status, 'expired')
    await runner.dispatchTask(planned.taskId)
    assert.equal(fakes.calls['send_tool'] ?? 0, 0)

    // Re-request from the dashboard creates a fresh approval.
    const rerequested = await runner.reRequestApproval(actorFor(user), planned.taskId, step.id)
    assert.equal(rerequested.outcome, 'pending')
    const taskAfter = await Task.findOrFail(planned.taskId)
    assert.equal(taskAfter.status, 'waiting_approval')
    const stepAfter = await TaskStep.findOrFail(step.id)
    assert.equal(stepAfter.status, 'pending')

    await approvals.decide(actorFor(user), rerequested.approvalId, 'approve', { via: 'dashboard' })
    assert.equal(await runner.dispatchTask(planned.taskId), 'completed')
    assert.equal(fakes.calls['send_tool'], 1)
  })

  test('Q-06: boot reconciliation re-enqueues queued/running tasks from Postgres state', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, enqueues } = await setup(cleanup)
    const user = await makeUser('q06@test.local')
    const conversationId = await mainConversationId(user)
    const queuedPlan = await planning.planTask(actorFor(user), {
      title: 'Queued',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    const runningPlan = await planning.planTask(actorFor(user), {
      title: 'Running',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    await Task.query().where('id', runningPlan.taskId).update({ status: 'running' })

    enqueues.length = 0
    const count = await runner.reconcileOnBoot()
    assert.isTrue(count >= 2)
    const dispatched = enqueues
      .filter((e) => e.jobName === 'task.dispatch')
      .map((e) => e.payload.taskId)
    assert.include(dispatched, queuedPlan.taskId)
    assert.include(dispatched, runningPlan.taskId)

    // And the rebuilt dispatches actually continue the tasks.
    assert.equal(await runner.dispatchTask(queuedPlan.taskId), 'completed')
  })

  test('Q-06: a step stuck executing past the staleness bound becomes unknown and pauses', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('q06stale@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Stuck',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    const step = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()
    await TaskStep.query()
      .where('id', step.id)
      .update({ status: 'executing', createdAt: DateTime.now().minus({ hours: 1 }).toJSDate() })
    await Task.query().where('id', planned.taskId).update({ status: 'running' })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_unknown')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)
    const stuck = await TaskStep.findOrFail(step.id)
    assert.equal(stuck.status, 'unknown')
  })

  test('BG-03: quiet hours defer non-urgent delivery to the window end in the user timezone', async ({
    assert,
    cleanup,
  }) => {
    const { notificationsSvc, enqueues } = await setup(cleanup)
    const user = await makeUser('bg03@test.local', 'UTC')
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-bg03',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    // 03:00 UTC inside the default 23:00-07:00 window.
    const restore = notificationsSvc.setClockForTesting(() =>
      DateTime.fromISO('2026-01-01T03:00:00Z').toMillis()
    )
    cleanup(() => restore())
    await db.transaction(async (trx) => {
      await notificationsSvc.createTaskNotification(
        {
          userId: user.id,
          kind: 'task.completed',
          taskId: null,
          text: 'done quietly',
          urgent: false,
        },
        trx
      )
      await notificationsSvc.createTaskNotification(
        { userId: user.id, kind: 'task.failed', taskId: null, text: 'failed loudly', urgent: true },
        trx
      )
    })
    const rows = await Notification.query().where('userId', user.id)
    const quiet = rows.find((r) => r.kind === 'task.completed')!
    const urgent = rows.find((r) => r.kind === 'task.failed')!
    assert.equal(quiet.deliverAfter.toISO(), DateTime.fromISO('2026-01-01T07:00:00Z').toISO())
    assert.equal(urgent.deliverAfter.toISO(), DateTime.fromISO('2026-01-01T03:00:00Z').toISO())

    enqueues.length = 0
    assert.equal(await notificationsSvc.deliverDue(), 1)
    const sent = enqueues.filter((e) => e.jobName === 'channel.telegram.outbound')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].payload.text, 'failed loudly')
    const quietAfterFirst = await Notification.findOrFail(quiet.id)
    const urgentAfterFirst = await Notification.findOrFail(urgent.id)
    assert.isNull(quietAfterFirst.deliveredAt)
    assert.isNotNull(urgentAfterFirst.deliveredAt)

    notificationsSvc.setClockForTesting(() => DateTime.fromISO('2026-01-01T07:00:00Z').toMillis())
    assert.equal(await notificationsSvc.deliverDue(), 1)
    const quietAfterSecond = await Notification.findOrFail(quiet.id)
    assert.isNotNull(quietAfterSecond.deliveredAt)
  })

  test('BG-03: quiet window math handles overnight wrap and timezones', async ({ assert }) => {
    const at = (iso: string) => DateTime.fromISO(iso)
    // 22:00 is outside the default window: immediate.
    const millis = (d: DateTime) => d.toMillis()
    // 22:00 is outside the default window: immediate.
    assert.equal(
      millis(quietDeliverAfter(at('2026-01-01T22:00:00Z'), 'UTC', null, null, false)),
      millis(at('2026-01-01T22:00:00Z'))
    )
    // 23:30 waits until next-day 07:00.
    assert.equal(
      millis(quietDeliverAfter(at('2026-01-01T23:30:00Z'), 'UTC', '23:00', '07:00', false)),
      millis(at('2026-01-02T07:00:00Z'))
    )
    // Same-day custom window.
    assert.equal(
      millis(quietDeliverAfter(at('2026-01-01T03:00:00Z'), 'UTC', '01:00', '05:00', false)),
      millis(at('2026-01-01T05:00:00Z'))
    )
    // 08:00Z is 03:00 in New York (EST): waits until 07:00 EST = 12:00Z.
    assert.equal(
      millis(quietDeliverAfter(at('2026-01-01T08:00:00Z'), 'America/New_York', null, null, false)),
      millis(at('2026-01-01T12:00:00Z'))
    )
    // Urgent always immediate.
    assert.equal(
      millis(quietDeliverAfter(at('2026-01-01T03:00:00Z'), 'UTC', null, null, true)),
      millis(at('2026-01-01T03:00:00Z'))
    )
  })

  test('input steps park the task; answering re-dispatches and completes the plan', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('input@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Needs a detail',
      conversationId,
      steps: [
        { kind: 'input', title: 'Which file?' },
        { kind: 'tool', toolName: 'read_tool', title: 'Read it', dependsOnIndexes: [0] },
      ],
    })
    assert.equal(planned.status, 'waiting_input')
    await planning.resumeTask(actorFor(user), planned.taskId, { confirmPlan: true })
    assert.equal(await runner.dispatchTask(planned.taskId), 'waiting_input')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)

    const view = await planning.getTaskStatus(user.id, planned.taskId)
    const inputStep = view.steps.find((s) => s.kind === 'input')!
    await runner.answerInput(actorFor(user), planned.taskId, inputStep.id, 'report.pdf')
    assert.equal(await runner.dispatchTask(planned.taskId), 'completed')
    assert.equal(fakes.calls['read_tool'], 1)
  })

  test('VLT-18: an unavailable vault file pauses with reason file; the sweep resumes when it returns', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('vlt18@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Read the file',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'vault_tool', title: 'Read file', dependsOnIndexes: [] }],
    })
    assert.equal(await runner.dispatchTask(planned.taskId), 'paused_resource')
    const paused = await Task.findOrFail(planned.taskId)
    assert.equal(paused.status, 'paused')
    assert.equal(paused.pausedReason, 'file')
    const step = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()
    assert.equal(step.status, 'pending')

    fakes.vaultAvailable = true
    await runner.runSweep()
    const done = await Task.findOrFail(planned.taskId)
    assert.equal(done.status, 'completed')
  })

  test('TSK-10: a due goal report is generated through the delivery path and rescheduled', async ({
    assert,
    cleanup,
  }) => {
    const { runner, gateway } = await setup(cleanup)
    gateway.replyText = 'You are making steady progress.'
    const user = await makeUser('goalreport@test.local')
    const conversationId = await mainConversationId(user)
    const goals = await app.container.make(GoalService)
    const goal = await goals.createGoal(actorFor(user), {
      categoryKey: 'health',
      title: 'Run a 10k',
    })
    await goals.reportProgress(actorFor(user), goal.id, 40)
    await Goal.query()
      .where('id', goal.id)
      .update({ nextReportAt: DateTime.now().minus({ hours: 1 }).toJSDate() })

    await runner.runSweep()
    const refreshed = await Goal.findOrFail(goal.id)
    assert.isTrue(refreshed.nextReportAt!.toMillis() > DateTime.now().toMillis())
    const messages = await Message.query()
      .where('conversationId', conversationId)
      .where('role', 'system')
    assert.isTrue(messages.some((m) => cardId(m) === goal.id))
    const rows = await Notification.query().where('userId', user.id)
    assert.isTrue(rows.some((r) => r.kind === 'goal.report'))
  })

  test('R1: a sweep mid-flight never terminal-resolves the running task; it completes exactly once', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('r1@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Gated read',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })

    const dispatching = runner.dispatchTask(planned.taskId)
    await fakes.enteredGate
    await runner.runSweep()

    const midFlight = await Task.findOrFail(planned.taskId)
    assert.equal(midFlight.status, 'running')
    const notices = await Notification.query().where('userId', user.id)
    assert.isFalse(notices.some((r) => r.kind === 'task.failed'))
    const stepMid = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()
    assert.equal(stepMid.status, 'executing')
    assert.isNotNull(stepMid.executingAt)

    fakes.releaseGate()
    assert.equal(await dispatching, 'completed')
    assert.equal(fakes.calls['gate_tool'], 1)
    const done = await Task.findOrFail(planned.taskId)
    assert.equal(done.status, 'completed')
  })

  test('R2: staleness measures from executing_at — an old-created step claimed now is not stale', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('r2fresh@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Old row, fresh claim',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })
    await TaskStep.query()
      .where('taskId', planned.taskId)
      .update({ createdAt: DateTime.now().minus({ hours: 1 }).toJSDate() })

    const dispatching = runner.dispatchTask(planned.taskId)
    await fakes.enteredGate
    await runner.runSweep()
    const stepMid = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()
    assert.equal(stepMid.status, 'executing')

    fakes.releaseGate()
    assert.equal(await dispatching, 'completed')
  })

  test('R2: a step whose executing_at is stale becomes unknown and pauses the task', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    const user = await makeUser('r2stale@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Stuck claim',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    const now = DateTime.now()
    await TaskStep.query()
      .where('taskId', planned.taskId)
      .update({
        status: 'executing',
        executingAt: now.minus({ hours: 1 }).toJSDate(),
        createdAt: now.toJSDate(),
      })
    await Task.query().where('id', planned.taskId).update({ status: 'running' })

    assert.equal(await runner.dispatchTask(planned.taskId), 'paused_unknown')
    assert.equal(fakes.calls['read_tool'] ?? 0, 0)
    const step = await TaskStep.query().where('taskId', planned.taskId).firstOrFail()
    assert.equal(step.status, 'unknown')
  })

  test('R3: the sweep delivers due notification rows without any wake-up job', async ({
    assert,
    cleanup,
  }) => {
    const { runner, enqueues } = await setup(cleanup)
    const user = await makeUser('r3@test.local')
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-r3',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const row = await Notification.create({
      userId: user.id,
      kind: 'task.completed',
      payload: { taskId: null, text: 'sweep delivered this' },
      urgent: true,
      groupKey: 'task:r3:task.completed',
      deliverAfter: DateTime.now().minus({ minutes: 5 }),
      deliveredAt: null,
    })

    enqueues.length = 0
    await runner.runSweep()
    const delivered = await Notification.findOrFail(row.id)
    assert.isNotNull(delivered.deliveredAt)
    const sent = enqueues.filter((e) => e.jobName === 'channel.telegram.outbound')
    assert.isTrue(sent.some((e) => e.payload.text === 'sweep delivered this'))
  })

  test('R4: two pause cycles for one task write exactly one origin system message', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning } = await setup(cleanup)
    await setInstanceSetting('task_max_seconds', 60)
    const user = await makeUser('r4@test.local')
    const conversationId = await mainConversationId(user)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Pause twice',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'read_tool', title: 'Read', dependsOnIndexes: [] }],
    })
    const backdate = () =>
      Task.query()
        .where('id', planned.taskId)
        .update({ startedAt: DateTime.now().minus({ hours: 2 }).toJSDate() })

    await backdate()
    assert.equal(await runner.dispatchTask(planned.taskId), 'paused_budget')
    await planning.resumeTask(actorFor(user), planned.taskId, { confirmPlan: true })
    await backdate()
    assert.equal(await runner.dispatchTask(planned.taskId), 'paused_budget')

    const systemMessages = await Message.query()
      .where('conversationId', conversationId)
      .where('role', 'system')
    assert.lengthOf(
      systemMessages.filter((m) => cardId(m) === planned.taskId),
      1
    )
    const rows = await Notification.query().where('userId', user.id)
    assert.lengthOf(
      rows.filter((r) => r.kind === 'task.paused_budget'),
      1
    )
  })

  test('R5: concurrent dispatches under limit 1 claim exactly one slot', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, fakes } = await setup(cleanup)
    await setInstanceSetting('task_concurrency_default', 1)
    const user = await makeUser('r5@test.local')
    const conversationId = await mainConversationId(user)
    const first = await planning.planTask(actorFor(user), {
      title: 'Race A',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })
    const second = await planning.planTask(actorFor(user), {
      title: 'Race B',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })

    const outcomes = new Map<string, string>()
    const track = (id: string, promise: Promise<string>) =>
      promise.then((outcome) => {
        outcomes.set(id, outcome)
        return outcome
      })
    const p1 = track(first.taskId, runner.dispatchTask(first.taskId))
    const p2 = track(second.taskId, runner.dispatchTask(second.taskId))
    await fakes.enteredGate
    // The loser settles at the gate while the winner stays gated.
    for (let i = 0; i < 200 && outcomes.size === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.isTrue(outcomes.size >= 1)
    const loserOutcome = [...outcomes.values()][0]
    assert.equal(loserOutcome, 'queued_limited')

    fakes.releaseGate()
    const settled = await Promise.all([p1, p2])
    assert.isTrue(settled.includes('completed'))
    assert.isTrue(settled.includes('queued_limited'))
  })

  test('R6: an approved task waits for a concurrency slot, then the sweep runs it', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, approvals, fakes } = await setup(cleanup)
    await setInstanceSetting('task_concurrency_default', 1)
    const user = await makeUser('r6@test.local')
    const conversationId = await mainConversationId(user)
    const sensitive = await planning.planTask(actorFor(user), {
      title: 'Needs approval',
      conversationId,
      steps: [
        {
          kind: 'tool',
          toolName: 'send_tool',
          title: 'Send',
          input: { text: 'hi' },
          dependsOnIndexes: [],
        },
      ],
    })
    await planning.resumeTask(actorFor(user), sensitive.taskId, { confirmPlan: true })
    assert.equal(await runner.dispatchTask(sensitive.taskId), 'waiting_approval')

    const blocker = await planning.planTask(actorFor(user), {
      title: 'Blocker',
      conversationId,
      steps: [{ kind: 'tool', toolName: 'gate_tool', title: 'Gate', dependsOnIndexes: [] }],
    })
    const blocking = runner.dispatchTask(blocker.taskId)
    await fakes.enteredGate

    const approval = await Approval.query().where('taskId', sensitive.taskId).firstOrFail()
    await approvals.decide(actorFor(user), approval.id, 'approve', { via: 'dashboard' })
    assert.equal(await runner.dispatchTask(sensitive.taskId), 'queued_limited')
    const parked = await Task.findOrFail(sensitive.taskId)
    assert.equal(parked.status, 'waiting_approval')
    assert.equal(fakes.calls['send_tool'] ?? 0, 0)

    fakes.releaseGate()
    assert.equal(await blocking, 'completed')
    await runner.runSweep()
    const done = await Task.findOrFail(sensitive.taskId)
    assert.equal(done.status, 'completed')
    assert.equal(fakes.calls['send_tool'], 1)
  })

  test('R8: a failed channel send leaves the row undelivered; the retry delivers exactly once', async ({
    assert,
    cleanup,
  }) => {
    const { notificationsSvc, outbound, enqueues } = await setup(cleanup)
    const user = await makeUser('r8@test.local')
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-r8',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const row = await Notification.create({
      userId: user.id,
      kind: 'task.failed',
      payload: { taskId: null, text: 'retry me' },
      urgent: true,
      groupKey: 'task:r8:task.failed',
      deliverAfter: DateTime.now().minus({ minutes: 1 }),
      deliveredAt: null,
    })

    let failing = true
    const originalSend = outbound.send.bind(outbound)
    outbound.send = (async (...args: Parameters<typeof originalSend>) => {
      if (failing) {
        throw new Error('channel down')
      }
      return originalSend(...args)
    }) as typeof outbound.send

    enqueues.length = 0
    assert.equal(await notificationsSvc.deliverDue(), 0)
    const undelivered = await Notification.findOrFail(row.id)
    assert.isNull(undelivered.deliveredAt)

    failing = false
    assert.equal(await notificationsSvc.deliverDue(), 1)
    const delivered = await Notification.findOrFail(row.id)
    assert.isNotNull(delivered.deliveredAt)
    assert.isTrue(enqueues.filter((e) => e.jobName === 'channel.telegram.outbound').length >= 1)
    const afterOnce = enqueues.filter((e) => e.jobName === 'channel.telegram.outbound').length
    assert.equal(await notificationsSvc.deliverDue(), 0)
    assert.equal(
      enqueues.filter((e) => e.jobName === 'channel.telegram.outbound').length,
      afterOnce
    )
  })
})
