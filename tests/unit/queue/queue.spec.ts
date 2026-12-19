import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import queueConfig, { parseWorkerQueues, QUEUE_NAMES } from '#config/queue'
import type { QueueName } from '#config/queue'
import { defineJob, PermanentJobError } from '#jobs/define_job'
import BullmqQueue, { outboundAwareBackoffStrategy } from '#integrations/queue/bullmq_queue'
import { TransientChannelError } from '#contracts/channel_sender'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs = 1500) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await condition()) {
      return
    }
    await sleep(20)
  }
  throw new Error('Timed out waiting for condition')
}

interface ReceivedJob {
  name: string
  data: unknown
  version: number
}

let received: ReceivedJob[] = []
let invocationTimes: number[] = []
let sleepStarted = false
let sleepCompleted = false

const echoJob = defineJob({
  name: 'test.echo',
  queue: 'background',
  version: 1,
  payload: vine.create({
    message: vine.string().trim(),
    count: vine.number(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.echo', data, version: context.version })
  },
})

const versionedJob = defineJob({
  name: 'test.versioned',
  queue: 'scheduled',
  version: 2,
  previousVersions: [1],
  payload: vine.create({
    note: vine.string(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.versioned', data, version: context.version })
  },
})

const failingJob = defineJob({
  name: 'test.failing',
  queue: 'background',
  version: 1,
  payload: vine.create({
    label: vine.string(),
  }),
  async handle() {
    invocationTimes.push(Date.now())
    throw new Error('test failure')
  },
})

let permanentInvocations = 0

const permanentJob = defineJob({
  name: 'test.permanent',
  queue: 'background',
  version: 1,
  payload: vine.create({
    label: vine.string(),
  }),
  async handle() {
    permanentInvocations++
    throw new PermanentJobError('test permanent failure')
  },
})

const slowJob = defineJob({
  name: 'test.slow',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({
    delayMs: vine.number(),
  }),
  async handle(data, context) {
    sleepStarted = true
    await sleep(data.delayMs)
    sleepCompleted = true
    received.push({ name: 'test.slow', data, version: context.version })
  },
})

async function getBullmqQueue() {
  return app.container.make('queue')
}

async function obliterateAllQueues() {
  const queue = await getBullmqQueue()
  await Promise.all(QUEUE_NAMES.map((name) => queue.getQueue(name).obliterate({ force: true })))
}

async function jobState(queueName: QueueName, jobId: string) {
  const queue = await getBullmqQueue()
  const job = await queue.getQueue(queueName).getJob(jobId)
  return job ? job.getState() : undefined
}

async function spawnServerBoot(env: NodeJS.ProcessEnv) {
  const appRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const child = spawn(process.execPath, ['--import=@poppinss/ts-exec', 'bin/server.ts'], {
    cwd: appRoot,
    env,
  })

  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })

  const exitCode = await new Promise<number | null>((resolve) => {
    const killTimer = setTimeout(() => child.kill('SIGKILL'), 20000)
    child.on('close', (code) => {
      clearTimeout(killTimer)
      resolve(code)
    })
  })

  return { exitCode, output }
}

test.group('Queue boot', () => {
  test('boot does not connect to Redis', async ({ assert }) => {
    const queue = new BullmqQueue(queueConfig)
    assert.equal(queue.connectionCount, 0)

    queue.register(echoJob)
    assert.equal(queue.connectionCount, 0)

    const singleton = await getBullmqQueue()
    const connectionsBefore = singleton.connectionCount
    singleton.register(echoJob)
    assert.equal(singleton.connectionCount, connectionsBefore)
  })
})

test.group('Queue foundation', (group) => {
  group.each.setup(async () => {
    received = []
    invocationTimes = []
    permanentInvocations = 0
    sleepStarted = false
    sleepCompleted = false
    const queue = await getBullmqQueue()
    queue.register(echoJob, versionedJob, failingJob, slowJob, permanentJob)
    await obliterateAllQueues()
  })

  group.each.teardown(async () => {
    const queue = await getBullmqQueue()
    await queue.stopWorkers()
    await obliterateAllQueues()
  })

  test('AC1: boot fails when a required REDIS_* variable is invalid', async ({ assert }) => {
    const { exitCode, output } = await spawnServerBoot({
      ...process.env,
      REDIS_PORT: 'not-a-number',
    })

    assert.notEqual(exitCode, 0)
    assert.include(output, 'REDIS_PORT')
    assert.include(output, 'must be a number')
  }).timeout(25000)

  test('AC1: boot fails when a required REDIS_* variable is missing', async ({ assert }) => {
    const emptyDir = await mkdtemp(join(tmpdir(), 'agento-empty-env-'))
    try {
      // ENV_PATH points at an empty directory, so no .env file can supply
      // values. Every variable required by start/env.ts is passed in the
      // child env except REDIS_HOST; platform variables (PATH, SystemRoot,
      // ...) are forwarded because the child runtime needs them.
      const platformEnv: NodeJS.ProcessEnv = {}
      for (const key of [
        'PATH',
        'SystemRoot',
        'windir',
        'LOCALAPPDATA',
        'APPDATA',
        'USERPROFILE',
        'TEMP',
        'TMP',
        'HOME',
      ]) {
        if (process.env[key] !== undefined) {
          platformEnv[key] = process.env[key]
        }
      }

      const { exitCode, output } = await spawnServerBoot({
        ...platformEnv,
        ENV_PATH: emptyDir,
        NODE_ENV: 'test',
        PORT: '3333',
        HOST: '127.0.0.1',
        LOG_LEVEL: 'info',
        APP_KEY: process.env.APP_KEY ?? '0123456789abcdef0123456789abcdef',
        APP_URL: 'http://localhost:3333',
        SESSION_DRIVER: 'memory',
        DB_HOST: '127.0.0.1',
        DB_PORT: '5432',
        DB_USER: 'agento',
        DB_PASSWORD: 'agento',
        DB_DATABASE: 'agento_test',
        REDIS_PORT: '6379',
        REDIS_DB: '1',
      })

      assert.notEqual(exitCode, 0)
      assert.include(output, 'Missing environment variable "REDIS_HOST"')
    } finally {
      await rm(emptyDir, { recursive: true, force: true })
    }
  }).timeout(25000)

  test('AC2: the seven queues exist with the configured concurrency, attempts and backoff', async ({
    assert,
  }) => {
    assert.deepEqual(
      [...QUEUE_NAMES],
      ['interactive', 'outbound', 'scheduled', 'background', 'cpu', 'exec', 'maintenance']
    )
    assert.deepEqual(queueConfig.queues, {
      interactive: { concurrency: 20 },
      outbound: { concurrency: 10, limiter: { max: 30, duration: 1000 } },
      scheduled: { concurrency: 10 },
      background: { concurrency: 5 },
      cpu: { concurrency: 1 },
      exec: { concurrency: 2 },
      maintenance: { concurrency: 1 },
    })
    assert.deepEqual(queueConfig.defaultJobOptions, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    })

    const queue = await getBullmqQueue()
    for (const name of QUEUE_NAMES) {
      assert.equal(queue.getQueue(name).name, name)
    }
    // All seven queues share a single ioredis client.
    assert.equal(queue.connectionCount, 1)

    queue.startWorkers([...QUEUE_NAMES])
    const workers = queue.getWorkers()
    assert.lengthOf(workers, 7)
    for (const worker of workers) {
      assert.equal(worker.concurrency, queueConfig.queues[worker.name as QueueName].concurrency)
    }
    // QL-30: the outbound worker carries the bot-wide rate limiter.
    const outboundWorker = workers.find((worker) => worker.name === 'outbound')
    assert.deepEqual(outboundWorker?.opts.limiter, { max: 30, duration: 1000 })

    const job = await queue.enqueue('test.echo', { message: 'hello', count: 1 })
    assert.equal(job.queueName, 'background')
    assert.equal(job.opts.attempts, 3)
    // Enqueue rewrites the builtin exponential backoff to the custom
    // channel-retry strategy so `retry_after` delays are honored (QL-30).
    assert.deepEqual(job.opts.backoff, { type: 'channel:exponential', delay: 1000 })
  })

  test('AC3: an enqueued job is processed on the queue its definition names, with a validated payload', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const job = await queue.enqueue('test.echo', { message: '  hello  ', count: 2 })
    assert.equal(job.queueName, 'background')

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.echo',
      data: { message: 'hello', count: 2 },
      version: 1,
    })

    const invalid = await queue.enqueue('test.echo', { message: 'hello', count: 'two' })
    await waitUntil(async () => (await jobState('background', invalid.id!)) === 'failed')
    assert.lengthOf(received, 1)
  })

  test('AC4a: a job with the previous payload version runs', async ({ assert }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['scheduled'])

    await queue.getQueue('scheduled').add('test.versioned', { v: 1, data: { note: 'old' } })

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.versioned',
      data: { note: 'old' },
      version: 1,
    })
  })

  test('AC4b: a job with an unknown version fails without retry', async ({ assert }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['scheduled'])

    const job = await queue
      .getQueue('scheduled')
      .add(
        'test.versioned',
        { v: 99, data: { note: 'future' } },
        { attempts: 3, backoff: { type: 'exponential', delay: 50 } }
      )

    await waitUntil(async () => (await jobState('scheduled', job.id!)) === 'failed')
    const failed = await queue.getQueue('scheduled').getJob(job.id!)
    // Exactly one attempt was consumed: BullMQ fails the job immediately
    // instead of retrying it up to the configured attempts.
    assert.equal(failed?.attemptsMade, 1)
    assert.include(failed?.failedReason ?? '', '99')
    assert.lengthOf(received, 0)
  })

  test('AC5b: a PermanentJobError dead-letters on the first attempt without burning retries', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const job = await queue.enqueue(
      'test.permanent',
      { label: 'dead' },
      { attempts: 3, backoff: { type: 'exponential', delay: 50 } }
    )

    await waitUntil(async () => (await jobState('background', job.id!)) === 'failed')
    const failed = await queue.getQueue('background').getJob(job.id!)
    assert.equal(permanentInvocations, 1)
    assert.equal(failed?.attemptsMade, 1)
  })

  test('AC5: a failing job is retried with the configured attempts and growing backoff', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const job = await queue.enqueue(
      'test.failing',
      { label: 'boom' },
      { attempts: 3, backoff: { type: 'exponential', delay: 200 } }
    )

    await waitUntil(() => invocationTimes.length === 3)
    await waitUntil(async () => (await jobState('background', job.id!)) === 'failed')

    const failed = await queue.getQueue('background').getJob(job.id!)
    assert.equal(failed?.attemptsMade, 3)
    assert.lengthOf(invocationTimes, 3)

    const firstGap = invocationTimes[1] - invocationTimes[0]
    const secondGap = invocationTimes[2] - invocationTimes[1]
    assert.isAtLeast(firstGap, 150)
    assert.isAtLeast(secondGap, 300)
    assert.isTrue(
      secondGap > firstGap,
      `expected growing delays, got ${firstGap}ms then ${secondGap}ms`
    )
  })

  test('AC6: WORKER_QUEUES limits the served queues; unset serves all', async ({ assert }) => {
    assert.deepEqual(parseWorkerQueues(undefined), [...QUEUE_NAMES])
    assert.deepEqual(parseWorkerQueues(''), [...QUEUE_NAMES])
    assert.deepEqual(parseWorkerQueues('cpu'), ['cpu'])
    assert.deepEqual(parseWorkerQueues(' interactive , outbound '), ['interactive', 'outbound'])
    assert.throws(() => parseWorkerQueues('interactive, bogus'), /Unknown queue/)
  })

  test('R4: the channel backoff strategy mirrors builtin fixed/exponential incl. jitter, throws on unknown types', async ({
    assert,
  }) => {
    const jobWith = (backoff: Record<string, unknown>) => ({
      opts: { backoff: backoff as never },
    })

    // retry_after wins over every shape
    assert.equal(
      outboundAwareBackoffStrategy(
        1,
        'channel:exponential',
        new TransientChannelError({ retryAfterMs: 7000, code: 429 }),
        jobWith({ type: 'channel:exponential', delay: 100 })
      ),
      7000
    )
    // fixed: stays at the delay
    assert.equal(
      outboundAwareBackoffStrategy(
        3,
        'channel:fixed',
        new Error('x'),
        jobWith({ type: 'channel:fixed', delay: 100 })
      ),
      100
    )
    // exponential: delay * 2^(attempts-1), attemptsMade is 1-based at failure
    assert.equal(
      outboundAwareBackoffStrategy(
        1,
        'channel:exponential',
        new Error('x'),
        jobWith({ type: 'channel:exponential', delay: 100 })
      ),
      100
    )
    assert.equal(
      outboundAwareBackoffStrategy(
        3,
        'channel:exponential',
        new Error('x'),
        jobWith({ type: 'channel:exponential', delay: 100 })
      ),
      400
    )
    // jitter draws within [delay*(1-jitter), delay] for fixed...
    for (let index = 0; index < 20; index++) {
      const fixed = outboundAwareBackoffStrategy(
        1,
        'channel:fixed',
        new Error('x'),
        jobWith({ type: 'channel:fixed', delay: 100, jitter: 0.5 })
      )
      assert.isAtLeast(fixed, 50)
      assert.isAtMost(fixed, 100)
      const exponential = outboundAwareBackoffStrategy(
        2,
        'channel:exponential',
        new Error('x'),
        jobWith({ type: 'channel:exponential', delay: 100, jitter: 0.5 })
      )
      assert.isAtLeast(exponential, 100)
      assert.isAtMost(exponential, 200)
    }
    // unknown channel:* types are programming errors, never silent defaults
    assert.throws(
      () =>
        outboundAwareBackoffStrategy(
          1,
          'channel:bogus',
          new Error('x'),
          jobWith({ type: 'channel:bogus', delay: 100 })
        ),
      /Unknown backoff strategy channel:bogus/
    )
  })

  test('AC7: stopping the worker waits for a running job', async ({ assert }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['maintenance'])

    await queue.enqueue('test.slow', { delayMs: 300 })
    await waitUntil(() => sleepStarted)

    await queue.stopWorkers()

    assert.isTrue(sleepCompleted)
    assert.deepEqual(received, [{ name: 'test.slow', data: { delayMs: 300 }, version: 1 }])
  })
})
