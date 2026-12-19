import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import { defineJob } from '#jobs/define_job'
import SystemHealthService, {
  type SystemCheckResult,
  type SystemHealthDeps,
} from '#services/system/system_health_service'

function okDeps(overrides: Partial<SystemHealthDeps> = {}): SystemHealthDeps {
  return {
    extensionState: async () => ({
      created: ['vector', 'citext'],
      available: ['vector', 'citext'],
    }),
    pingRedis: async () => {},
    probeQueues: async () => ({ waiting: 0, oldestWaitingAt: null }),
    masterKeyConfigured: async () => true,
    countChatReadyProviders: async () => 1,
    countEmbeddingReadyProviders: async () => 1,
    telegramConfigured: async () => true,
    mailConfigured: async () => true,
    diskWarnPercent: async () => 10,
    readDiskFreePercent: async () => 50,
    countActiveStorageBackends: async () => 1,
    ...overrides,
  }
}

function byKey(results: SystemCheckResult[]) {
  return new Map(results.map((result) => [result.key, result]))
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs = 5000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await condition()) {
      return
    }
    await sleep(20)
  }
  throw new Error('Timed out waiting for condition')
}

test.group('System health checks (K059)', (group) => {
  group.tap((t) => t.timeout(15_000))

  test('all prerequisites present => every check ok, in registry order', async ({ assert }) => {
    const service = new SystemHealthService(okDeps())
    const results = await service.runChecks()

    assert.deepEqual(
      results.map((result) => result.key),
      [
        'postgres_vector',
        'postgres_citext',
        'redis',
        'queues',
        'master_key',
        'ai_provider',
        'embedding_model',
        'telegram',
        'mail',
        'storage_backends',
        'disk',
      ]
    )
    assert.isTrue(results.every((result) => result.status === 'ok'))
    for (const result of results) {
      assert.isString(result.labelKey)
      assert.include(result.labelKey, 'settings.system.checks.')
      assert.isString(result.detailKey)
    }
  })

  test('vector not available on the server at all => missing', async ({ assert }) => {
    const service = new SystemHealthService(
      okDeps({
        extensionState: async () => ({ created: ['citext'], available: ['citext'] }),
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('postgres_vector')?.status, 'missing')
    assert.equal(
      checks.get('postgres_vector')?.detailKey,
      'settings.system.checks.postgres_vector.missing'
    )
    assert.equal(checks.get('postgres_citext')?.status, 'ok')
  })

  test('vector available but not created in this DB => misconfigured notCreated (K059-Q1)', async ({
    assert,
  }) => {
    const service = new SystemHealthService(
      okDeps({
        extensionState: async () => ({
          created: ['plpgsql'],
          available: ['plpgsql', 'vector', 'citext'],
        }),
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('postgres_vector')?.status, 'misconfigured')
    assert.equal(
      checks.get('postgres_vector')?.detailKey,
      'settings.system.checks.postgres_vector.notCreated'
    )
    assert.equal(checks.get('postgres_citext')?.status, 'misconfigured')
    assert.equal(
      checks.get('postgres_citext')?.detailKey,
      'settings.system.checks.postgres_citext.notCreated'
    )
  })

  test('extension state query throwing => unknown, not a crash', async ({ assert }) => {
    const service = new SystemHealthService(
      okDeps({
        extensionState: async () => {
          throw new Error('db down')
        },
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('postgres_vector')?.status, 'unknown')
    assert.equal(checks.get('postgres_vector')?.detailKey, 'settings.system.checks.unknownDetail')
    assert.equal(checks.get('redis')?.status, 'ok')
  })

  test('redis ping failing => missing unreachable', async ({ assert }) => {
    const service = new SystemHealthService(
      okDeps({
        pingRedis: async () => {
          throw new Error('ECONNREFUSED')
        },
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('redis')?.status, 'missing')
    assert.equal(checks.get('redis')?.detailKey, 'settings.system.checks.redis.unreachable')
  })

  test('queues unresponsive => missing unreachable', async ({ assert }) => {
    const service = new SystemHealthService(
      okDeps({
        probeQueues: async () => {
          throw new Error('redis down')
        },
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('queues')?.status, 'missing')
    assert.equal(checks.get('queues')?.detailKey, 'settings.system.checks.queues.unreachable')
  })

  test('ready job older than the stale threshold => misconfigured stale (K059-R1)', async ({
    assert,
  }) => {
    const service = new SystemHealthService(
      okDeps({
        probeQueues: async () => ({
          waiting: 3,
          oldestWaitingAt: Date.now() - 6 * 60_000,
        }),
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('queues')?.status, 'misconfigured')
    assert.equal(checks.get('queues')?.detailKey, 'settings.system.checks.queues.stale')
    assert.deepEqual(checks.get('queues')?.detailParams, { waiting: 3 })
  })

  test('fresh waiting jobs (recent oldest) => ok with the waiting count', async ({ assert }) => {
    const service = new SystemHealthService(
      okDeps({
        probeQueues: async () => ({ waiting: 2, oldestWaitingAt: Date.now() - 1_000 }),
      })
    )
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('queues')?.status, 'ok')
    assert.deepEqual(checks.get('queues')?.detailParams, { waiting: 2 })
  })

  test('master key unconfigured => misconfigured', async ({ assert }) => {
    const service = new SystemHealthService(okDeps({ masterKeyConfigured: async () => false }))
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('master_key')?.status, 'misconfigured')
    assert.equal(
      checks.get('master_key')?.detailKey,
      'settings.system.checks.masterKey.unconfigured'
    )
  })

  test('no chat-ready AI provider => missing with the providers fix route; ready ones count', async ({
    assert,
  }) => {
    const none = new SystemHealthService(okDeps({ countChatReadyProviders: async () => 0 }))
    const noneChecks = byKey(await none.runChecks())
    assert.equal(noneChecks.get('ai_provider')?.status, 'missing')
    assert.equal(noneChecks.get('ai_provider')?.actionRoute, 'admin.aiProviders.show')

    const some = new SystemHealthService(okDeps({ countChatReadyProviders: async () => 2 }))
    const someChecks = byKey(await some.runChecks())
    assert.equal(someChecks.get('ai_provider')?.status, 'ok')
    assert.deepEqual(someChecks.get('ai_provider')?.detailParams, { count: 2 })
    assert.isUndefined(someChecks.get('ai_provider')?.actionRoute)
  })

  test('K043 SCL-13: no embedding-ready model => missing with the AI providers fix route; ready counts ok', async ({
    assert,
  }) => {
    const none = new SystemHealthService(okDeps({ countEmbeddingReadyProviders: async () => 0 }))
    const noneChecks = byKey(await none.runChecks())
    assert.equal(noneChecks.get('embedding_model')?.status, 'missing')
    assert.equal(
      noneChecks.get('embedding_model')?.detailKey,
      'settings.system.checks.embedding_model.missing'
    )
    assert.equal(noneChecks.get('embedding_model')?.actionRoute, 'admin.aiProviders.show')

    const some = new SystemHealthService(okDeps({ countEmbeddingReadyProviders: async () => 1 }))
    const someChecks = byKey(await some.runChecks())
    assert.equal(someChecks.get('embedding_model')?.status, 'ok')
    assert.deepEqual(someChecks.get('embedding_model')?.detailParams, { count: 1 })
  })

  test('telegram token absent => missing with the admin channels fix route', async ({ assert }) => {
    const service = new SystemHealthService(okDeps({ telegramConfigured: async () => false }))
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('telegram')?.status, 'missing')
    assert.equal(checks.get('telegram')?.actionRoute, 'admin.channels.show')
  })

  test('mail unconfigured => missing with the instance settings fix route', async ({ assert }) => {
    const service = new SystemHealthService(okDeps({ mailConfigured: async () => false }))
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('mail')?.status, 'missing')
    assert.equal(checks.get('mail')?.actionRoute, 'admin.instance.show')
  })

  test('disk below the warn threshold => misconfigured with percent params; statfs failure => unknown', async ({
    assert,
  }) => {
    const low = new SystemHealthService(okDeps({ readDiskFreePercent: async () => 4 }))
    const lowChecks = byKey(await low.runChecks())
    assert.equal(lowChecks.get('disk')?.status, 'misconfigured')
    assert.equal(lowChecks.get('disk')?.detailKey, 'settings.system.checks.disk.low')
    assert.deepEqual(lowChecks.get('disk')?.detailParams, { freePercent: 4, warnPercent: 10 })

    const broken = new SystemHealthService(
      okDeps({
        readDiskFreePercent: async () => {
          throw new Error('statfs failed')
        },
      })
    )
    const brokenChecks = byKey(await broken.runChecks())
    assert.equal(brokenChecks.get('disk')?.status, 'unknown')
    assert.equal(brokenChecks.get('disk')?.detailKey, 'settings.system.checks.disk.unknown')
  })

  test('a throwing registered check becomes unknown and never breaks the rest', async ({
    assert,
  }) => {
    const service = new SystemHealthService(okDeps())
    service.register({
      key: 'exploding',
      labelKey: 'settings.system.checks.exploding.label',
      run: async () => {
        throw new Error('boom')
      },
    })
    const checks = byKey(await service.runChecks())

    assert.equal(checks.get('exploding')?.status, 'unknown')
    assert.equal(checks.get('exploding')?.detailKey, 'settings.system.checks.unknownDetail')
    assert.equal(checks.get('redis')?.status, 'ok')
  })

  test('runChecks is cached for 30s: a second call within the TTL does not re-probe', async ({
    assert,
  }) => {
    let extensionCalls = 0
    const service = new SystemHealthService(
      okDeps({
        extensionState: async () => {
          extensionCalls += 1
          return { created: ['vector', 'citext'], available: ['vector', 'citext'] }
        },
      })
    )

    await service.runChecks()
    await service.runChecks()
    assert.equal(extensionCalls, 1)

    service.clearCache()
    await service.runChecks()
    assert.equal(extensionCalls, 2)
  })

  test('register replaces a check by key', async ({ assert }) => {
    const service = new SystemHealthService(okDeps())
    service.register({
      key: 'redis',
      labelKey: 'settings.system.checks.redis.label',
      run: async () => ({ status: 'unknown', detailKey: 'settings.system.checks.unknownDetail' }),
    })
    const results = await service.runChecks()

    assert.lengthOf(
      results.filter((result) => result.key === 'redis'),
      1
    )
    assert.equal(results.find((result) => result.key === 'redis')?.status, 'unknown')
  })

  test('real BullMQ probe (K059-R1): stale waiting job reads misconfigured, a consuming worker flips it ok', async ({
    assert,
  }) => {
    const received: string[] = []
    const echo = defineJob({
      name: 'test.systemHealthEcho',
      queue: 'background',
      version: 1,
      payload: vine.create({ message: vine.string().trim() }),
      async handle(data) {
        received.push(data.message)
      },
    })
    const queue = await app.container.make('queue')
    queue.register(echo)
    const background = queue.getQueue('background')
    await background.obliterate({ force: true })
    try {
      // A ready job backdated past the 5-minute stale threshold, with
      // no worker running: the real probe must read the queues row
      // as misconfigured.
      await background.add(
        'test.systemHealthEcho',
        { v: 1, data: { message: 'stale' } },
        { timestamp: Date.now() - 6 * 60_000 }
      )
      const stalled = new SystemHealthService()
      const stalledChecks = byKey(await stalled.runChecks())
      assert.equal(stalledChecks.get('queues')?.status, 'misconfigured')
      assert.equal(stalledChecks.get('queues')?.detailKey, 'settings.system.checks.queues.stale')

      // With a real worker consuming, the same queue reads ok.
      queue.startWorkers(['background'])
      await waitUntil(() => received.includes('stale'))

      const consuming = new SystemHealthService()
      const consumingChecks = byKey(await consuming.runChecks())
      assert.equal(consumingChecks.get('queues')?.status, 'ok')
    } finally {
      await queue.stopWorkers()
      await background.obliterate({ force: true })
    }
  })
})
