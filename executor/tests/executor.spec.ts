import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  ExecutorConfigError,
  findForbiddenEnvNames,
  loadExecutorConfig,
  parseRedisUrl,
} from '../src/config.js'
import { InMemorySeenStore } from '../src/dedupe.js'
import { createExecHandler } from '../src/handler.js'
import { validateNetworkAllowlist } from '../src/network.js'
import type { ExecRequest } from '../src/protocol.js'
import {
  DockerContainerRunner,
  parseToolOutput,
  type ContainerRunner,
  type ContainerRunOutcome,
  type DockerRequestOptions,
  type DockerResponse,
  type DockerTransport,
} from '../src/runner.js'

class FakeRunner implements ContainerRunner {
  calls = 0
  outcome: ContainerRunOutcome = { status: 'succeeded', result: { ok: true } }

  async run(request: ExecRequest): Promise<ContainerRunOutcome> {
    this.calls++
    if (this.outcome.status === 'succeeded') {
      return { status: 'succeeded', result: { echoed: request.args } }
    }
    return this.outcome
  }
}

function job(request: Partial<ExecRequest>) {
  return {
    name: 'exec.request',
    data: {
      v: 1,
      data: {
        requestId: 'req-1',
        toolName: 'executor_echo',
        args: { text: 'hi' },
        deadlineMs: 5_000,
        networkAllowlist: [],
        ...request,
      } satisfies ExecRequest,
    },
  }
}

const publicLookup = async (): Promise<string[]> => ['93.184.216.34']
const privateLookup = async (): Promise<string[]> => ['10.1.2.3']

describe('executor env scrub (EX-11)', () => {
  test('loadExecutorConfig refuses app env vars and names them', () => {
    const env = {
      EXEC_REDIS_URL: 'redis://127.0.0.1:6379/14',
      DB_PASSWORD: 'should-never-be-here',
      MASTER_KEY_PATH: '/tmp/key',
      APP_KEY: 'x',
    }
    assert.deepEqual(findForbiddenEnvNames(env), ['APP_KEY', 'DB_PASSWORD', 'MASTER_KEY_PATH'])
    assert.throws(() => loadExecutorConfig(env), ExecutorConfigError)
  })

  test('loadExecutorConfig accepts executor-only env', () => {
    const config = loadExecutorConfig({
      EXEC_REDIS_URL: 'redis://127.0.0.1:6379/14',
      EXEC_CONCURRENCY: '3',
      LOG_LEVEL: 'warn',
    })
    assert.equal(config.redisUrl, 'redis://127.0.0.1:6379/14')
    assert.equal(config.concurrency, 3)
    assert.equal(config.queueName, 'exec')
  })

  test('loadExecutorConfig requires EXEC_REDIS_URL', () => {
    assert.throws(() => loadExecutorConfig({}), ExecutorConfigError)
  })
})

describe('executor dedupe (EX-19)', () => {
  test('a duplicate request id is refused without re-executing', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({ runner, seen: new InMemorySeenStore() })
    const first = await handler(job({}))
    const second = await handler(job({}))
    assert.equal(first.status, 'succeeded')
    assert.equal(second.status, 'duplicate')
    assert.equal(runner.calls, 1)
  })
})

describe('executor network allowlist (EX-14)', () => {
  test('loopback/private/link-local IP literals are refused before execution', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({
      runner,
      seen: new InMemorySeenStore(),
      lookupFn: publicLookup,
    })
    for (const [index, target] of [
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
    ].entries()) {
      const record = await handler(
        job({ requestId: `req-blocked-${index}`, networkAllowlist: [target] })
      )
      assert.equal(record.status, 'rejected', target)
      assert.equal(record.error, 'network_not_allowed', target)
    }
    assert.equal(runner.calls, 0)
  })

  test('a hostname resolving to a private address is refused', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({
      runner,
      seen: new InMemorySeenStore(),
      lookupFn: privateLookup,
    })
    const record = await handler(job({ networkAllowlist: ['internal.example.com'] }))
    assert.equal(record.status, 'rejected')
    assert.equal(runner.calls, 0)
  })

  test('a hostname resolving only to public addresses runs', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({
      runner,
      seen: new InMemorySeenStore(),
      lookupFn: publicLookup,
    })
    const record = await handler(job({ networkAllowlist: ['api.example.com'] }))
    assert.equal(record.status, 'succeeded')
    assert.equal(runner.calls, 1)
  })

  test('validateNetworkAllowlist refuses URLs and .internal hosts', async () => {
    assert.equal(
      await validateNetworkAllowlist(['https://example.com'], publicLookup),
      'network_not_allowed'
    )
    assert.equal(
      await validateNetworkAllowlist(['db.internal'], publicLookup),
      'network_not_allowed'
    )
    assert.equal(await validateNetworkAllowlist([], publicLookup), null)
  })
})

describe('executor handler outcomes', () => {
  test('success round-trips the runner result', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({ runner, seen: new InMemorySeenStore() })
    const record = await handler(job({ args: { text: 'hello' } }))
    assert.equal(record.status, 'succeeded')
    assert.deepEqual(record.result, { echoed: { text: 'hello' } })
  })

  test('an indeterminate runner outcome passes through as the record status (K068-R1)', async () => {
    const runner = new FakeRunner()
    runner.outcome = { status: 'indeterminate', error: 'exec_container_failed' }
    const handler = createExecHandler({ runner, seen: new InMemorySeenStore() })
    const record = await handler(job({}))
    assert.equal(record.status, 'indeterminate')
    assert.equal(record.error, 'exec_container_failed')
  })

  test('Docker unavailable refuses typed and never falls back in-process', async () => {
    const runner = new FakeRunner()
    runner.outcome = { status: 'unavailable', error: 'executor_unavailable' }
    const handler = createExecHandler({ runner, seen: new InMemorySeenStore() })
    const record = await handler(job({}))
    assert.equal(record.status, 'unavailable')
    assert.equal(record.error, 'executor_unavailable')
  })

  test('malformed payloads throw (nothing runs)', async () => {
    const runner = new FakeRunner()
    const handler = createExecHandler({ runner, seen: new InMemorySeenStore() })
    await assert.rejects(() => handler({ name: 'exec.request', data: { v: 2, data: {} } }))
    await assert.rejects(() => handler({ name: 'other.job', data: { v: 1, data: {} } }))
    assert.equal(runner.calls, 0)
  })
})

describe('tool output parsing', () => {
  test('parseToolOutput reads the last JSON line', () => {
    assert.deepEqual(parseToolOutput('noise\n{"result":{"a":1}}\n'), {
      status: 'succeeded',
      result: { a: 1 },
    })
    assert.deepEqual(parseToolOutput('{"error":"unknown_tool"}'), {
      status: 'failed',
      error: 'unknown_tool',
    })
    assert.deepEqual(parseToolOutput('not json'), {
      status: 'indeterminate',
      error: 'invalid_tool_output',
    })
  })
})

const runnerConfig = {
  toolImage: 'agento-executor:latest',
  dockerSocketPath: '/var/run/docker.sock',
  dockerNetwork: undefined,
  containerCpuNanos: 1_000_000_000,
  containerMemoryBytes: 256 * 1024 * 1024,
}

const sampleRequest: ExecRequest = {
  requestId: 'req-1',
  toolName: 'executor_echo',
  args: { text: 'hi' },
  deadlineMs: 5_000,
  networkAllowlist: [],
}

function fakeDockerTransport(
  failAt: 'version' | 'wait' | 'logs',
  errorMessage: string
): DockerTransport {
  const respond = (status: number, body: string): DockerResponse => ({
    status,
    body,
    raw: Buffer.from(body),
    timedOut: false,
  })
  return async (options: DockerRequestOptions): Promise<DockerResponse> => {
    if (options.path === '/version') {
      if (failAt === 'version') throw new Error(errorMessage)
      return respond(200, '{"Version":"27.0"}')
    }
    if (options.path === '/containers/create') {
      return respond(201, '{"Id":"container-1"}')
    }
    if (options.path.endsWith('/start')) {
      return respond(204, '')
    }
    if (options.path.endsWith('/wait')) {
      if (failAt === 'wait') throw new Error(errorMessage)
      return respond(200, '{"StatusCode":0}')
    }
    if (options.path.includes('/logs')) {
      if (failAt === 'logs') throw new Error(errorMessage)
      return respond(200, '{"result":{"echoed":{"text":"hi"}}}')
    }
    return respond(204, '')
  }
}

describe('Docker runner start boundary (K068-R1)', () => {
  test('a pre-start transport failure stays unavailable', async () => {
    const runner = new DockerContainerRunner(
      runnerConfig,
      fakeDockerTransport('version', 'connect ENOENT /var/run/docker.sock')
    )
    const outcome = await runner.run(sampleRequest)
    assert.equal(outcome.status, 'unavailable')
    assert.equal(outcome.error, 'executor_unavailable')
  })

  test('a post-start wait failure is indeterminate, never unavailable', async () => {
    const runner = new DockerContainerRunner(
      runnerConfig,
      fakeDockerTransport('wait', 'socket hang up')
    )
    const outcome = await runner.run(sampleRequest)
    assert.equal(outcome.status, 'indeterminate')
    assert.equal(outcome.error, 'exec_container_failed')
  })

  test('an oversized-stdout abort after start is indeterminate invalid_tool_output', async () => {
    const runner = new DockerContainerRunner(
      runnerConfig,
      fakeDockerTransport('logs', 'docker response too large')
    )
    const outcome = await runner.run(sampleRequest)
    assert.equal(outcome.status, 'indeterminate')
    assert.equal(outcome.error, 'invalid_tool_output')
  })
})

describe('redis URL parity (K068-R3)', () => {
  test('parseRedisUrl decodes username/password and flags rediss TLS', () => {
    const parsed = parseRedisUrl('rediss://exec%20user:s3cret@exec-redis.example:6380/14')
    assert.equal(parsed.username, 'exec user')
    assert.equal(parsed.password, 's3cret')
    assert.equal(parsed.host, 'exec-redis.example')
    assert.equal(parsed.port, 6380)
    assert.equal(parsed.db, 14)
    assert.equal(parsed.tls, true)
    const plain = parseRedisUrl('redis://127.0.0.1:6379/0')
    assert.equal(plain.tls, false)
    assert.equal(plain.username, undefined)
  })

  test('loadExecutorConfig exposes the parsed connection', () => {
    const config = loadExecutorConfig({
      EXEC_REDIS_URL: 'rediss://u:p@redis.example:6380/3',
    })
    assert.equal(config.redisConnection.username, 'u')
    assert.equal(config.redisConnection.password, 'p')
    assert.equal(config.redisConnection.tls, true)
    assert.equal(config.redisConnection.db, 3)
  })
})
