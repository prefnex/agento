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
    | 'unavailable-record' = 'succeed'

  async enqueue(request: ExecRequest): Promise<void> {
    if (this.mode === 'unavailable') {
      throw new ExecTransportUnavailableError('EXEC_REDIS_URL is not configured')
    }
    this.enqueued.push(request)
    this.queuedIds.add(request.requestId)
  }

  async hasRequest(requestId: string): Promise<boolean> {
    return this.queuedIds.has(requestId)
  }

  async awaitResult(requestId: string): Promise<ExecRecord | null> {
    switch (this.mode) {
      case 'timeout':
        return null
      case 'failed-record':
        return { requestId, status: 'failed', error: 'tool_exploded' }
      case 'rejected-record':
        return { requestId, status: 'rejected', error: 'network_not_allowed' }
      case 'unavailable-record':
        return { requestId, status: 'unavailable', error: 'executor_unavailable' }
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
  app.container.swap(ExecTransport, () => transport)
  cleanup(() => app.container.restore(ExecTransport))
  const dispatcher = await app.container.make(ExecDispatcherService)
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
    assert.equal(rejectedOutcome.status, 'failed')
    if (rejectedOutcome.status === 'failed') {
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
})
