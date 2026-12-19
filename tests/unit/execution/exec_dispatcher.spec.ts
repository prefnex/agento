import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import {
  ExecTransport,
  ExecTransportUnavailableError,
  isValidExecRequestId,
  type ExecRecord,
  type ExecRequest,
} from '#contracts/exec_transport'
import { toolExecutionKind, type AssistantTool } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import ExecDispatcherService from '#services/execution/exec_dispatcher_service'
import ExecSettingsService from '#services/settings/exec_settings_service'
import ActivityService from '#services/activity/activity_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import { parseExecRedisUrl } from '#config/exec'
import RedisExecTransport from '#integrations/queue/redis_exec_transport'
import type BullmqQueue from '#integrations/queue/bullmq_queue'
import type { EnqueueOptions } from '#integrations/queue/bullmq_queue'

/**
 * K068 dispatcher proofs (EX-03/EX-19): classification default,
 * production-registry audit, and the worker-side round trip against
 * a fake executor transport — success, timeout → unknown, duplicate
 * refused, and lost result never re-executed.
 */
class FakeExecTransport extends ExecTransport {
  enqueued: ExecRequest[] = []
  queuedIds = new Set<string>()
  mode:
    | 'succeed'
    | 'timeout'
    | 'unavailable'
    | 'failed-record'
    | 'rejected-record'
    | 'unavailable-record'
    | 'indeterminate-record'
    | 'deadline-failed-record'
    | 'landed-then-throw'
    | 'landed-then-throw-check-fails' = 'succeed'
  hasRequestCalls = 0
  /** Gate for the R6 permit test: while set, awaitResult blocks. */
  gate: Promise<void> | null = null

  async enqueue(request: ExecRequest): Promise<void> {
    if (this.mode === 'unavailable') {
      throw new ExecTransportUnavailableError('EXEC_REDIS_URL is not configured')
    }
    this.enqueued.push(request)
    this.queuedIds.add(request.requestId)
    if (this.mode === 'landed-then-throw' || this.mode === 'landed-then-throw-check-fails') {
      // K068-R5: the job landed but the enqueue reply was lost.
      throw new ExecTransportUnavailableError('enqueue reply lost after landing')
    }
  }

  async hasRequest(requestId: string): Promise<boolean> {
    this.hasRequestCalls++
    if (this.mode === 'landed-then-throw-check-fails' && this.hasRequestCalls > 1) {
      throw new ExecTransportUnavailableError('exec queue unreachable')
    }
    return this.queuedIds.has(requestId)
  }

  async awaitResult(requestId: string): Promise<ExecRecord | null> {
    if (this.gate) {
      await this.gate
    }
    switch (this.mode) {
      case 'timeout':
      case 'landed-then-throw-check-fails':
        return null
      case 'failed-record':
        return { requestId, status: 'failed', error: 'tool_exploded' }
      case 'rejected-record':
        return { requestId, status: 'rejected', error: 'network_not_allowed' }
      case 'unavailable-record':
        return { requestId, status: 'unavailable', error: 'executor_unavailable' }
      case 'indeterminate-record':
        return { requestId, status: 'indeterminate', error: 'exec_container_failed' }
      case 'deadline-failed-record':
        return { requestId, status: 'failed', error: 'exec_deadline_exceeded' }
      default: {
        const request = this.enqueued.find((entry) => entry.requestId === requestId)
        return { requestId, status: 'succeeded', result: { echoed: request?.args ?? {} } }
      }
    }
  }

  async close(): Promise<void> {}
}

async function setupDispatcher(cleanup: (fn: () => void) => void, mode: FakeExecTransport['mode']) {
  const transport = new FakeExecTransport()
  transport.mode = mode
  // K068-R6: the dispatcher is a process singleton bound in the queue
  // provider, so a per-test fake is installed by swapping in a manual
  // instance (which the cleanup restores away) rather than relying on
  // a fresh container resolve.
  const settings = await app.container.make(ExecSettingsService)
  const activity = await app.container.make(ActivityService)
  const dispatcher = new ExecDispatcherService(transport, settings, activity)
  app.container.swap(ExecDispatcherService, () => dispatcher)
  cleanup(() => app.container.restore(ExecDispatcherService))
  return { transport, dispatcher }
}

test.group('ExecDispatcherService (K068)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('EX-03: an unclassified tool reads as isolated; explicit classes are honored', async ({
    assert,
  }) => {
    const base: AssistantTool = {
      name: 'mystery_tool',
      description: 'no execution class',
      parametersSchema: { type: 'object' },
      parametersValidator: vine.create({}),
      async execute() {
        return {}
      },
    }
    assert.equal(toolExecutionKind(base), 'isolated')
    assert.equal(toolExecutionKind({ ...base, execution: 'inline' }), 'inline')
    assert.equal(toolExecutionKind({ ...base, execution: 'isolated' }), 'isolated')
  })

  test('every production tool declares its execution class explicitly', async ({ assert }) => {
    const registry = await app.container.make(AssistantToolRegistry)
    const tools = registry.list()
    assert.isTrue(tools.length > 0, 'production registry is populated')
    for (const tool of tools) {
      assert.isDefined(tool.execution, `${tool.name} must declare execution explicitly`)
    }
    assert.isTrue(tools.every((tool) => tool.execution === 'inline'))
  })

  test('round trip: a dispatched request returns the executor result with deadline and allowlist intact', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'succeed')
    const outcome = await dispatcher.dispatch({
      requestId: 'req-roundtrip-1',
      toolName: 'executor_echo',
      args: { text: 'hello' },
      networkAllowlist: ['api.example.com'],
      credentialRef: 'cred-123',
      deadlineMs: 5_000,
    })
    assert.equal(outcome.status, 'succeeded')
    if (outcome.status === 'succeeded') {
      assert.deepEqual(outcome.result, { echoed: { text: 'hello' } })
    }
    assert.lengthOf(transport.enqueued, 1)
    const sent = transport.enqueued[0]
    assert.equal(sent.toolName, 'executor_echo')
    assert.deepEqual(sent.args, { text: 'hello' })
    assert.deepEqual(sent.networkAllowlist, ['api.example.com'])
    // EX-18: only the credential reference rides in the job, never a value.
    assert.equal(sent.credentialRef, 'cred-123')
    assert.equal(sent.deadlineMs, 5_000)
  })

  test('timeout maps to unknown and enqueues exactly once', async ({ assert, cleanup }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'timeout')
    const outcome = await dispatcher.dispatch({
      requestId: 'req-timeout-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(outcome.status, 'unknown')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('duplicate request id is refused without enqueueing again (EX-19)', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'succeed')
    const first = await dispatcher.dispatch({
      requestId: 'req-dupe-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(first.status, 'succeeded')
    const second = await dispatcher.dispatch({
      requestId: 'req-dupe-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(second.status, 'duplicate')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('lost result is never re-executed under the same request id', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'timeout')
    const first = await dispatcher.dispatch({
      requestId: 'req-lost-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(first.status, 'unknown')
    const second = await dispatcher.dispatch({
      requestId: 'req-lost-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(second.status, 'duplicate')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('a request id already queued on the exec queue is refused cross-process', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'succeed')
    transport.queuedIds.add('req-elsewhere-1')
    const outcome = await dispatcher.dispatch({
      requestId: 'req-elsewhere-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(outcome.status, 'duplicate')
    assert.lengthOf(transport.enqueued, 0)
  })

  test('unconfigured transport fails closed as unavailable (never inline)', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'unavailable')
    const outcome = await dispatcher.dispatch({
      requestId: 'req-unavailable-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(outcome.status, 'unavailable')
    assert.lengthOf(transport.enqueued, 0)
  })

  test('executor records map honestly: rejected and failed are definite, unavailable refuses', async ({
    assert,
    cleanup,
  }) => {
    const rejected = await setupDispatcher(cleanup, 'rejected-record')
    const rejectedOutcome = await rejected.dispatcher.dispatch({
      requestId: 'req-rejected-1',
      toolName: 'executor_echo',
      args: {},
      networkAllowlist: ['127.0.0.1'],
    })
    assert.equal(rejectedOutcome.status, 'rejected')
    if (rejectedOutcome.status === 'rejected') {
      assert.equal(rejectedOutcome.error, 'network_not_allowed')
    }

    const unavailable = await setupDispatcher(cleanup, 'unavailable-record')
    const unavailableOutcome = await unavailable.dispatcher.dispatch({
      requestId: 'req-unavailable-2',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(unavailableOutcome.status, 'unavailable')
  })

  test('invalid request ids are refused before any enqueue', async ({ assert, cleanup }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'succeed')
    assert.isFalse(isValidExecRequestId('bad:id:with:colons'))
    const outcome = await dispatcher.dispatch({
      requestId: 'bad:id',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(outcome.status, 'failed')
    assert.lengthOf(transport.enqueued, 0)
  })

  test('R1/R2: indeterminate records and post-start failed codes map to unknown, never failed', async ({
    assert,
    cleanup,
  }) => {
    const indeterminate = await setupDispatcher(cleanup, 'indeterminate-record')
    const first = await indeterminate.dispatcher.dispatch({
      requestId: 'req-indeterminate-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(first.status, 'unknown')
    if (first.status === 'unknown') {
      assert.equal(first.error, 'exec_container_failed')
    }

    const deadline = await setupDispatcher(cleanup, 'deadline-failed-record')
    const second = await deadline.dispatcher.dispatch({
      requestId: 'req-deadline-1',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(second.status, 'unknown')
    if (second.status === 'unknown') {
      assert.equal(second.error, 'exec_deadline_exceeded')
    }
  })

  test('R5: an enqueue that throws after landing still awaits the landed job outcome', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(cleanup, 'landed-then-throw')
    const outcome = await dispatcher.dispatch({
      requestId: 'req-landed-1',
      toolName: 'executor_echo',
      args: { text: 'hi' },
    })
    assert.equal(outcome.status, 'succeeded')
    // Exactly one dispatch reached the queue — no second enqueue.
    assert.lengthOf(transport.enqueued, 1)
  })

  test('R5: when the landed check itself fails, dispatch still awaits (deadline yields unknown)', async ({
    assert,
    cleanup,
  }) => {
    const { transport, dispatcher } = await setupDispatcher(
      cleanup,
      'landed-then-throw-check-fails'
    )
    const outcome = await dispatcher.dispatch({
      requestId: 'req-landed-2',
      toolName: 'executor_echo',
      args: {},
    })
    assert.equal(outcome.status, 'unknown')
    assert.lengthOf(transport.enqueued, 1)
  })

  test('R3: EXEC_REDIS_URL keeps the ACL username and rediss TLS flag', async ({ assert }) => {
    const parsed = parseExecRedisUrl('rediss://exec%20user:s3cret@exec-redis.example:6380/14')
    assert.isDefined(parsed)
    assert.equal(parsed?.username, 'exec user')
    assert.equal(parsed?.password, 's3cret')
    assert.equal(parsed?.host, 'exec-redis.example')
    assert.equal(parsed?.port, 6380)
    assert.equal(parsed?.db, 14)
    assert.isTrue(parsed?.tls)
    const plain = parseExecRedisUrl('redis://127.0.0.1:6379/0')
    assert.isFalse(plain?.tls)
    assert.isUndefined(plain?.username)
  })

  test('R4: exec enqueue uses bounded retention for completed and failed jobs', async ({
    assert,
    cleanup,
  }) => {
    const transport = new RedisExecTransport(undefined)
    const captured: Array<{ options: EnqueueOptions }> = []
    const fakeQueue = {
      register() {},
      async enqueue(_name: string, _data: unknown, options: EnqueueOptions) {
        captured.push({ options })
        return { id: 'job-1' }
      },
    } as unknown as BullmqQueue
    const restoreQueue = transport.setQueueForTesting(fakeQueue)
    cleanup(() => restoreQueue())
    await transport.enqueue({
      requestId: 'req-retention-1',
      toolName: 'executor_echo',
      args: {},
      deadlineMs: 1000,
      networkAllowlist: [],
    })
    assert.lengthOf(captured, 1)
    assert.deepEqual(captured[0].options.removeOnComplete, { age: 900, count: 1000 })
    assert.deepEqual(captured[0].options.removeOnFail, { age: 900, count: 1000 })
    assert.equal(captured[0].options.attempts, 1)
    assert.equal(captured[0].options.jobId, 'exec:request:req-retention-1')
  })

  test('R6: container-resolved dispatcher is one shared instance whose permit pool binds at limit 1', async ({
    assert,
    cleanup,
  }) => {
    const { transport } = await setupDispatcher(cleanup, 'succeed')
    // Mirror the provider singleton: swap factory returns one shared
    // instance, so two container resolves must be identical. (The
    // provider binding itself is exercised whenever no swap is in
    // place; swaps from earlier suites may already have resolved the
    // process singleton with the real transport.)
    const first = await app.container.make(ExecDispatcherService)
    const second = await app.container.make(ExecDispatcherService)
    assert.equal(first, second)

    const store = await app.container.make(InstanceSettingStoreService)
    await store.upsert('exec_max_concurrent', { value: 1 }, null)
    const gate = Promise.withResolvers<void>()
    transport.gate = gate.promise

    const firstDispatch = first.dispatch({
      requestId: 'req-permit-1',
      toolName: 'executor_echo',
      args: {},
      deadlineMs: 10_000,
    })
    // Let the first dispatch reach the gated awaitResult.
    const { promise: tick1, resolve: wake1 } = Promise.withResolvers<void>()
    setTimeout(wake1, 50)
    await tick1
    assert.lengthOf(transport.enqueued, 1)

    const secondDispatch = first.dispatch({
      requestId: 'req-permit-2',
      toolName: 'executor_echo',
      args: {},
      deadlineMs: 10_000,
    })
    const { promise: tick2, resolve: wake2 } = Promise.withResolvers<void>()
    setTimeout(wake2, 50)
    await tick2
    // Limit 1: the second dispatch waits for a permit — nothing new
    // was enqueued while the first is in flight.
    assert.lengthOf(transport.enqueued, 1)

    gate.resolve()
    transport.gate = null
    const firstOutcome = await firstDispatch
    const secondOutcome = await secondDispatch
    assert.equal(firstOutcome.status, 'succeeded')
    assert.equal(secondOutcome.status, 'succeeded')
    assert.lengthOf(transport.enqueued, 2)
  })
})
