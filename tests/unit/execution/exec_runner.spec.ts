import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import User from '#models/user'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import ActivityLog from '#models/activity_log'
import {
  ChannelSender,
  type EditTextOptions,
  type SendTextOptions,
} from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import {
  ExecTransport,
  ExecTransportUnavailableError,
  type ExecRecord,
  type ExecRequest,
} from '#contracts/exec_transport'
import ExecDispatcherService from '#services/execution/exec_dispatcher_service'
import ExecSettingsService from '#services/settings/exec_settings_service'
import ActivityService from '#services/activity/activity_service'
import type { AssistantTool } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import ConversationService from '#services/conversations/conversation_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import TaskRunnerService from '#services/tasks/task_runner_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import type { Actor } from '#services/actor'

/**
 * K068 runner proofs (EX-02/EX-03/EX-17/EX-19): an isolated tool step
 * round-trips worker → exec queue → executor record → step outcome
 * with the inline `execute` never called, a timeout lands the honest
 * `unknown`, and an unclassified tool takes the isolated path.
 */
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

type FakeMode =
  'succeed' | 'timeout' | 'deadline-failed' | 'rejected' | 'indeterminate' | 'unavailable'

class FakeExecTransport extends ExecTransport {
  enqueued: ExecRequest[] = []
  mode: FakeMode = 'succeed'

  async enqueue(request: ExecRequest): Promise<void> {
    if (this.mode === 'unavailable') {
      throw new ExecTransportUnavailableError('EXEC_REDIS_URL is not configured')
    }
    this.enqueued.push(request)
  }

  async hasRequest(requestId: string): Promise<boolean> {
    return this.enqueued.some((entry) => entry.requestId === requestId)
  }

  async awaitResult(requestId: string): Promise<ExecRecord | null> {
    switch (this.mode) {
      case 'timeout':
        return null
      case 'deadline-failed':
        return { requestId, status: 'failed', error: 'exec_deadline_exceeded' }
      case 'rejected':
        return { requestId, status: 'rejected', error: 'network_not_allowed' }
      case 'indeterminate':
        return { requestId, status: 'indeterminate', error: 'exec_container_failed' }
      default: {
        const request = this.enqueued.find((entry) => entry.requestId === requestId)
        return { requestId, status: 'succeeded', result: { echoed: request?.args ?? {} } }
      }
    }
  }

  async close(): Promise<void> {}
}

interface Setup {
  runner: TaskRunnerService
  planning: TaskPlanningService
  transport: FakeExecTransport
  executions: { count: number }
}

async function setup(
  cleanup: (callback: () => void | Promise<void>) => void,
  opts: { unclassified?: boolean; mode?: FakeMode }
): Promise<Setup> {
  const executions = { count: 0 }
  const echoTool: AssistantTool = {
    name: 'executor_echo',
    category: 'tasks',
    description: 'Synthetic isolated echo (K068 test tool)',
    sensitive: false,
    ...(opts.unclassified ? {} : { execution: 'isolated' as const }),
    parametersSchema: { type: 'object', properties: { text: { type: 'string' } } },
    parametersValidator: vine.create({ text: vine.string().optional() }),
    async execute() {
      // Must never run: isolated tools execute in the executor only.
      executions.count++
      return { inline: true }
    },
  }
  const registry = new AssistantToolRegistry()
  registry.register(echoTool)
  const transport = new FakeExecTransport()
  transport.mode = opts.mode ?? 'succeed'

  app.container.swap(ChannelSender, () => new RecordingSender())
  app.container.swap(OutboundStateStore, () => new InMemoryOutboundStateStore())
  app.container.swap(AssistantToolRegistry, () => registry)
  app.container.swap(ExecTransport, () => transport)
  // K068-R6: the dispatcher is a process singleton; install the fake
  // by swapping in a manual instance bound to the fake transport.
  const dispatcher = new ExecDispatcherService(
    transport,
    await app.container.make(ExecSettingsService),
    await app.container.make(ActivityService)
  )
  app.container.swap(ExecDispatcherService, () => dispatcher)
  cleanup(() => {
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
    app.container.restore(AssistantToolRegistry)
    app.container.restore(ExecTransport)
    app.container.restore(ExecDispatcherService)
  })
  const outbound = await app.container.make(OutboundDeliveryService)
  outbound.setClockForTesting(
    () => 1_000_000,
    async () => {}
  )
  app.container.swap(OutboundDeliveryService, () => outbound)
  cleanup(() => app.container.restore(OutboundDeliveryService))

  return {
    runner: await app.container.make(TaskRunnerService),
    planning: await app.container.make(TaskPlanningService),
    transport,
    executions,
  }
}

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Exec Runner Tester',
    email,
    password: 'secret-password',
    locale: 'en',
    timezone: 'UTC',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

test.group('TaskRunner isolated dispatch (K068)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('an isolated tool step round-trips through the dispatcher and never runs inline', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {})
    const user = await makeUser('exec-success@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo isolated',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'completed')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)
    assert.equal(transport.enqueued[0].toolName, 'executor_echo')
    assert.deepEqual(transport.enqueued[0].args, { text: 'hi' })

    const task = await Task.findOrFail(planned.taskId)
    assert.equal(task.status, 'completed')
    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.lengthOf(steps, 1)
    assert.equal(steps[0].status, 'succeeded')
    const output = steps[0].output as Record<string, unknown>
    assert.equal(output.execution, 'isolated')
    assert.equal(output.external, true)
    assert.deepEqual(output.result, { echoed: { text: 'hi' } })

    // Activity log carries request id + tool name, never payloads.
    const dispatches = await ActivityLog.query()
      .where('userId', user.id)
      .where('action', 'exec.dispatch')
    assert.lengthOf(dispatches, 1)
    const params = dispatches[0].params as Record<string, unknown>
    assert.equal(params.tool, 'executor_echo')
    assert.isString(params.requestId)
    assert.notInclude(JSON.stringify(params), 'hi')
  })

  test('EX-03: an unclassified tool takes the isolated path in the runner', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      unclassified: true,
    })
    const user = await makeUser('exec-unclassified@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo unclassified',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'yo' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'completed')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)
  })

  test('a lost exec result lands the honest unknown and is never re-executed', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      mode: 'timeout',
    })
    const user = await makeUser('exec-timeout@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo lost',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_unknown')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)

    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.equal(steps[0].status, 'unknown')

    // A second dispatch pass must not re-execute the unknown step:
    // the paused task is not dispatched again and nothing re-enqueues.
    const again = await runner.dispatchTask(planned.taskId)
    assert.equal(again, 'noop')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('R2: a post-start exec_deadline_exceeded lands unknown with NO retry', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      mode: 'deadline-failed',
    })
    const user = await makeUser('exec-deadline@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo deadline',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_unknown')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)

    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.equal(steps[0].status, 'unknown')
    assert.equal(steps[0].attempt, 1)

    const again = await runner.dispatchTask(planned.taskId)
    assert.equal(again, 'noop')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('R1: an indeterminate executor record lands unknown with NO retry', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      mode: 'indeterminate',
    })
    const user = await makeUser('exec-indeterminate@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo indeterminate',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'paused_unknown')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)

    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.equal(steps[0].status, 'unknown')
    assert.equal(steps[0].error, 'exec_container_failed')
  })

  test('R2: a rejected (network_not_allowed) record fails the step WITHOUT retry burn', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      mode: 'rejected',
    })
    const user = await makeUser('exec-rejected@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo rejected',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'failed')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 1)

    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.equal(steps[0].status, 'failed')
    // Attempt stays 1: no retry was burned on a definite refusal.
    assert.equal(steps[0].attempt, 1)
    assert.equal(steps[0].error, 'network_not_allowed')

    const again = await runner.dispatchTask(planned.taskId)
    assert.equal(again, 'noop')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('R2: transport unavailable (nothing ran) keeps retry semantics', async ({
    assert,
    cleanup,
  }) => {
    const { runner, planning, transport, executions } = await setup(cleanup, {
      mode: 'unavailable',
    })
    const user = await makeUser('exec-unavailable@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const planned = await planning.planTask(actorFor(user), {
      title: 'Echo unavailable',
      conversationId: conversation.id,
      steps: [{ kind: 'tool', toolName: 'executor_echo', title: 'Echo it', input: { text: 'hi' } }],
    })

    const outcome = await runner.dispatchTask(planned.taskId)
    assert.equal(outcome, 'retry_scheduled')
    assert.equal(executions.count, 0)
    assert.lengthOf(transport.enqueued, 0)

    const steps = await TaskStep.query().where('taskId', planned.taskId)
    assert.equal(steps[0].status, 'pending')
    assert.equal(steps[0].attempt, 2)
  })
})
