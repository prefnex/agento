import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { RedisConnection } from '@adonisjs/redis'
import { DateTime } from 'luxon'
import redisConfig from '#config/redis'
import User from '#models/user'
import AiFunctionModel from '#models/ai_function_model'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import UsageRecord from '#models/usage_record'
import { encryptAiProviderKey, type AiExhaustionAlert } from '#contracts/ai_gateway'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiRoutingTable from '#integrations/ai/ai_routing_table'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import {
  FakeApiError,
  fakeCallerFactory,
  type FakeCallerCall,
  type FakeModelBehavior,
} from './fake_ai_caller.js'

const REDIS_CONFIG = redisConfig.connections.main
const PROVIDER_SECRET = 'sk-provider-secret-sentinel'

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Gateway Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
}

async function createProvider(overrides: Partial<AiProvider> = {}): Promise<AiProvider> {
  return AiProvider.create({
    name: overrides.name ?? 'Main Provider',
    sdkProvider: overrides.sdkProvider ?? 'openai',
    apiKeyEncrypted:
      overrides.apiKeyEncrypted !== undefined
        ? overrides.apiKeyEncrypted
        : encryptAiProviderKey(PROVIDER_SECRET),
    enabled: overrides.enabled ?? true,
  })
}

async function createModel(
  providerId: string,
  overrides: Partial<AiModel> & { modelKey: string }
): Promise<AiModel> {
  return AiModel.create({
    providerId,
    modelKey: overrides.modelKey,
    capabilities: overrides.capabilities ?? ['chat'],
    priceTier: overrides.priceTier ?? '1',
    priority: overrides.priority ?? 0,
    costInputPerMtok: overrides.costInputPerMtok ?? '2',
    costOutputPerMtok: overrides.costOutputPerMtok ?? '10',
    costCachePerMtok: overrides.costCachePerMtok ?? '0.5',
    costPerMinute: overrides.costPerMinute ?? null,
    embeddingDims: overrides.embeddingDims ?? 1024,
    enabled: overrides.enabled ?? true,
    missingSince: overrides.missingSince ?? null,
  })
}

function makeGateway(
  behaviors: Map<string, FakeModelBehavior>,
  record: FakeCallerCall[],
  alerts: AiExhaustionAlert[] = []
): AiSdkGateway {
  return new AiSdkGateway(
    new AiRoutingTable(
      new AiProviderRepository(),
      new AiModelRepository(),
      new AiFunctionModelRepository()
    ),
    new UsageRecordRepository(),
    fakeCallerFactory(behaviors, record),
    async (alert) => {
      alerts.push(alert)
    }
  )
}

test.group('AI gateway (K037)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('resolves by tier then priority and writes a usage row with computed cost', async ({
    assert,
  }) => {
    const user = await createUser('gw-primary@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'cheap-low', priceTier: '1', priority: 1 })
    const primary = await createModel(provider.id, {
      modelKey: 'cheap-high',
      priceTier: '1',
      priority: 10,
    })
    await createModel(provider.id, { modelKey: 'pricey', priceTier: '2', priority: 99 })

    const behaviors = new Map<string, FakeModelBehavior>([
      [
        'cheap-high',
        { usage: { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 }, text: 'hello' },
      ],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.text, 'hello')
    assert.equal(result.modelId, primary.id)
    assert.equal(result.providerId, provider.id)
    assert.isFalse(result.viaByok)
    assert.isFalse(result.fallbackUsed)
    // 800 non-cached * $2 + 200 cached * $0.5 + 500 out * $10, per 1M tokens.
    assert.equal(result.providerCostUsd, 0.0067)
    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['cheap-high']
    )

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].modelId, primary.id)
    assert.equal(rows[0].kind, 'chat')
    assert.equal(rows[0].inputTokens, 1000)
    assert.equal(rows[0].outputTokens, 500)
    assert.equal(rows[0].cachedTokens, 200)
    assert.equal(Number(rows[0].providerCostUsd), 0.0067)
    assert.isFalse(rows[0].viaByok)
    assert.isFalse(rows[0].fallbackUsed)
  })

  test('falls back inside the same price tier only, recording each attempt', async ({ assert }) => {
    const user = await createUser('gw-fallback@test.local')
    const provider = await createProvider()
    const primary = await createModel(provider.id, {
      modelKey: 'primary-down',
      priceTier: '1',
      priority: 10,
    })
    const backup = await createModel(provider.id, {
      modelKey: 'backup-up',
      priceTier: '1',
      priority: 5,
    })
    await createModel(provider.id, { modelKey: 'pricey-never', priceTier: '2', priority: 99 })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['primary-down', { generateError: new FakeApiError(503) }],
      ['backup-up', { text: 'rescued' }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.text, 'rescued')
    assert.equal(result.modelId, backup.id)
    assert.isTrue(result.fallbackUsed)
    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['primary-down', 'backup-up']
    )

    const rows = await UsageRecord.query().where('user_id', user.id).orderBy('created_at', 'asc')
    assert.lengthOf(rows, 2)
    assert.equal(rows[0].modelId, primary.id)
    assert.isFalse(rows[0].fallbackUsed)
    assert.equal(rows[0].inputTokens, 0)
    assert.equal(rows[1].modelId, backup.id)
    assert.isTrue(rows[1].fallbackUsed)
    assert.equal(rows[1].inputTokens, 100)
  })

  test('exhaustion raises AiUnavailable, alerts admins, and never tries a pricier tier', async ({
    assert,
  }) => {
    const user = await createUser('gw-exhausted@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'down-1', priceTier: '1', priority: 10 })
    await createModel(provider.id, { modelKey: 'down-2', priceTier: '1', priority: 5 })
    await createModel(provider.id, { modelKey: 'pricey-untouched', priceTier: '2', priority: 99 })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['down-1', { generateError: new FakeApiError(429) }],
      ['down-2', { generateError: new FakeApiError(500) }],
      ['pricey-untouched', { text: 'must not run' }],
    ])
    const record: FakeCallerCall[] = []
    const alerts: AiExhaustionAlert[] = []
    const gateway = makeGateway(behaviors, record, alerts)

    await assert.rejects(
      () =>
        gateway.generateText({
          userId: user.id,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      AiUnavailableException
    )

    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['down-1', 'down-2']
    )
    assert.deepEqual(alerts, [{ userId: user.id, capability: 'chat' }])

    const rows = await UsageRecord.query().where('user_id', user.id).orderBy('created_at', 'asc')
    assert.lengthOf(rows, 2)
    assert.isFalse(rows[0].fallbackUsed)
    assert.isTrue(rows[1].fallbackUsed)
  })

  test('a 4xx client error surfaces immediately without fallback', async ({ assert }) => {
    const user = await createUser('gw-client-error@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'bad-request', priceTier: '1', priority: 10 })
    await createModel(provider.id, { modelKey: 'never-tried', priceTier: '1', priority: 5 })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['bad-request', { generateError: new FakeApiError(400) }],
      ['never-tried', { text: 'must not run' }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    await assert.rejects(
      () =>
        gateway.generateText({
          userId: user.id,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      AiRequestRejectedException
    )

    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['bad-request']
    )
  })

  test('stream falls back before the first chunk and reports usage on completion', async ({
    assert,
  }) => {
    const user = await createUser('gw-stream@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'stream-down', priceTier: '1', priority: 10 })
    const backup = await createModel(provider.id, {
      modelKey: 'stream-up',
      priceTier: '1',
      priority: 5,
    })

    const behaviors = new Map<string, FakeModelBehavior>([
      [
        'stream-down',
        {
          streamChunks: ['unreachable'],
          streamError: new FakeApiError(503),
          streamErrorAfterChunks: 0,
        },
      ],
      [
        'stream-up',
        {
          streamChunks: ['hel', 'lo'],
          usage: { inputTokens: 10, outputTokens: 2, cachedTokens: 0 },
        },
      ],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const streamed = await gateway.streamText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })
    const chunks: string[] = []
    for await (const chunk of streamed.textStream) {
      chunks.push(chunk)
    }
    const outcome = await streamed.usage

    assert.deepEqual(chunks, ['hel', 'lo'])
    assert.equal(outcome.modelId, backup.id)
    assert.isTrue(outcome.fallbackUsed)
    assert.equal(outcome.inputTokens, 10)

    const rows = await UsageRecord.query().where('user_id', user.id).orderBy('created_at', 'asc')
    assert.lengthOf(rows, 2)
    assert.isTrue(rows[1].fallbackUsed)
  })

  test('a refused thinking level is tried lower, then remembered (AI-09)', async ({ assert }) => {
    const user = await createUser('gateway-levels@test.local')
    const provider = await createProvider()
    await createModel(provider.id, {
      modelKey: 'thinks',
      capabilities: ['chat', 'reasoning'],
      priority: 2,
    })
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(
      new Map([['thinks', { streamChunks: ['ok'], refusesLevels: ['max'] }]]),
      record
    )
    const ask = async () => {
      const { textStream } = await gateway.streamText({
        userId: user.id,
        messages: [{ role: 'user', content: 'Hi' }],
        thinking: 'max',
      })
      let text = ''
      for await (const chunk of textStream) text += chunk
      return text
    }

    assert.equal(await ask(), 'ok')
    assert.equal(await ask(), 'ok')
    assert.deepEqual(
      record.map(({ thinking }) => thinking),
      ['max', 'high', 'high']
    )
    const rows = await UsageRecord.query().where('userId', user.id)
    assert.lengthOf(rows, 2)
    assert.isFalse(rows.some(({ fallbackUsed }) => fallbackUsed))
  })

  test('embed resolves an embedding model and records embedding usage', async ({ assert }) => {
    const user = await createUser('gw-embed@test.local')
    const provider = await createProvider()
    const embedModel = await createModel(provider.id, {
      modelKey: 'embedder',
      capabilities: ['embedding'],
      priceTier: '1',
      priority: 1,
      embeddingDims: 3,
    })
    await createModel(provider.id, {
      modelKey: 'chat-only',
      capabilities: ['chat'],
      priceTier: '1',
      priority: 99,
    })

    const behaviors = new Map<string, FakeModelBehavior>([['embedder', { embeddingTokens: 7 }]])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.embed({ userId: user.id, texts: ['one', 'two'] })

    assert.equal(result.modelId, embedModel.id)
    assert.equal(result.embeddingDims, 3)
    assert.lengthOf(result.embeddings, 2)
    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['embedder']
    )

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].kind, 'embedding')
    assert.equal(rows[0].inputTokens, 7)
    assert.equal(rows[0].outputTokens, 0)
  })

  test('BYOK override is used for that call only and the stored key is untouched', async ({
    assert,
  }) => {
    const user = await createUser('gw-byok@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'byok-model', priceTier: '1', priority: 1 })

    const behaviors = new Map<string, FakeModelBehavior>([['byok-model', { text: 'byok reply' }]])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
      byok: { providerId: provider.id, apiKey: 'sk-byok-sentinel' },
    })

    assert.equal(result.text, 'byok reply')
    assert.isTrue(result.viaByok)
    assert.equal(record[0].apiKey, 'sk-byok-sentinel')

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.isTrue(rows[0].viaByok)

    const reloaded = await AiProvider.findOrFail(provider.id)
    assert.notEqual(reloaded.apiKeyEncrypted?.toString('utf8') ?? '', 'sk-byok-sentinel')
    assert.notInclude(JSON.stringify(rows[0].toJSON()), 'sk-byok-sentinel')
  })

  test('models marked missing are skipped during resolution', async ({ assert }) => {
    const user = await createUser('gw-missing@test.local')
    const provider = await createProvider()
    await createModel(provider.id, {
      modelKey: 'vanished',
      priceTier: '1',
      priority: 100,
      missingSince: DateTime.now(),
    })
    const present = await createModel(provider.id, {
      modelKey: 'still-here',
      priceTier: '1',
      priority: 1,
    })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['vanished', { text: 'must not run' }],
      ['still-here', { text: 'present reply' }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.modelId, present.id)
    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['still-here']
    )
  })

  test('no usable candidate raises AiUnavailable and alerts', async ({ assert }) => {
    const user = await createUser('gw-no-candidates@test.local')
    const keyless = await createProvider({
      name: 'Keyless',
      apiKeyEncrypted: null,
    })
    await createModel(keyless.id, { modelKey: 'keyless-model', priceTier: '1', priority: 1 })

    const record: FakeCallerCall[] = []
    const alerts: AiExhaustionAlert[] = []
    const gateway = makeGateway(new Map(), record, alerts)

    await assert.rejects(
      () =>
        gateway.generateText({
          userId: user.id,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      AiUnavailableException
    )

    assert.lengthOf(record, 0)
    assert.deepEqual(alerts, [{ userId: user.id, capability: 'chat' }])
  })

  test('BYOK bound to provider A never leaks to provider B during fallback (R2)', async ({
    assert,
  }) => {
    const user = await createUser('gw-byok-bound@test.local')
    const providerA = await createProvider({
      name: 'Provider A',
      apiKeyEncrypted: encryptAiProviderKey('sk-stored-a'),
    })
    const providerB = await createProvider({
      name: 'Provider B',
      apiKeyEncrypted: encryptAiProviderKey('sk-stored-b'),
    })
    const modelA = await createModel(providerA.id, {
      modelKey: 'a-down',
      priceTier: '1',
      priority: 10,
    })
    const modelB = await createModel(providerB.id, {
      modelKey: 'b-up',
      priceTier: '1',
      priority: 5,
    })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['a-down', { generateError: new FakeApiError(503) }],
      ['b-up', { text: 'b reply' }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
      byok: { providerId: providerA.id, apiKey: 'sk-byok-for-a' },
    })

    assert.equal(result.modelId, modelB.id)
    assert.isFalse(result.viaByok)
    assert.isTrue(result.fallbackUsed)
    assert.deepEqual(
      record.map((call) => [call.modelKey, call.apiKey]),
      [
        ['a-down', 'sk-byok-for-a'],
        ['b-up', 'sk-stored-b'],
      ]
    )

    const rows = await UsageRecord.query().where('user_id', user.id).orderBy('created_at', 'asc')
    assert.lengthOf(rows, 2)
    assert.equal(rows[0].modelId, modelA.id)
    assert.isTrue(rows[0].viaByok)
    assert.equal(rows[1].modelId, modelB.id)
    assert.isFalse(rows[1].viaByok)
  })

  test('status-less configuration errors surface immediately with no fallback or alert (R3)', async ({
    assert,
  }) => {
    const user = await createUser('gw-config-error@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'unknown-model', priceTier: '1', priority: 10 })
    await createModel(provider.id, { modelKey: 'never-tried', priceTier: '1', priority: 5 })

    const noSuchModel = new Error('No such model')
    noSuchModel.name = 'NoSuchModelError'
    const behaviors = new Map<string, FakeModelBehavior>([
      ['unknown-model', { generateError: noSuchModel }],
      ['never-tried', { text: 'must not run' }],
    ])
    const record: FakeCallerCall[] = []
    const alerts: AiExhaustionAlert[] = []
    const gateway = makeGateway(behaviors, record, alerts)

    await assert.rejects(
      () =>
        gateway.generateText({
          userId: user.id,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      AiRequestRejectedException
    )

    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['unknown-model']
    )
    assert.lengthOf(alerts, 0)
  })

  test('network-coded errors and 409 fall back within the tier (R3)', async ({ assert }) => {
    const user = await createUser('gw-network@test.local')
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'net-down', priceTier: '1', priority: 10 })
    await createModel(provider.id, { modelKey: 'conflict-down', priceTier: '1', priority: 9 })
    const backup = await createModel(provider.id, {
      modelKey: 'net-backup',
      priceTier: '1',
      priority: 1,
    })

    const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
    const behaviors = new Map<string, FakeModelBehavior>([
      ['net-down', { generateError: reset }],
      ['conflict-down', { generateError: new FakeApiError(409) }],
      ['net-backup', { text: 'recovered' }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.modelId, backup.id)
    assert.deepEqual(
      record.map((call) => call.modelKey),
      ['net-down', 'conflict-down', 'net-backup']
    )
  })

  test('vision capability records usage kind vision (R5)', async ({ assert }) => {
    const user = await createUser('gw-vision@test.local')
    const provider = await createProvider()
    await createModel(provider.id, {
      modelKey: 'vision-model',
      capabilities: ['vision', 'chat'],
      priceTier: '1',
      priority: 1,
    })

    const record: FakeCallerCall[] = []
    const gateway = makeGateway(new Map(), record)

    await gateway.generateText({
      userId: user.id,
      capability: 'vision',
      messages: [{ role: 'user', content: 'look' }],
    })

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].kind, 'vision')
  })

  test('embedding dimension mismatch is a rejected config error with only a zero-token row (R6)', async ({
    assert,
  }) => {
    const user = await createUser('gw-embed-dims@test.local')
    const provider = await createProvider()
    const model = await createModel(provider.id, {
      modelKey: 'dim-model',
      capabilities: ['embedding'],
      priceTier: '1',
      priority: 1,
      embeddingDims: 4,
    })

    const behaviors = new Map<string, FakeModelBehavior>([
      ['dim-model', { embeddings: [[1, 2, 3]], embeddingTokens: 9 }],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    await assert.rejects(
      () => gateway.embed({ userId: user.id, texts: ['x'] }),
      AiRequestRejectedException
    )

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].modelId, model.id)
    assert.equal(rows[0].inputTokens, 0)
    assert.equal(Number(rows[0].providerCostUsd), 0)
  })

  test('embedding resolution skips providers without embedding support (R7b)', async ({
    assert,
  }) => {
    const user = await createUser('gw-embed-anthropic@test.local')
    const anthropic = await createProvider({ name: 'No Embeddings', sdkProvider: 'anthropic' })
    await createModel(anthropic.id, {
      modelKey: 'anthropic-embed',
      capabilities: ['embedding'],
      priceTier: '1',
      priority: 1,
    })

    const record: FakeCallerCall[] = []
    const alerts: AiExhaustionAlert[] = []
    const gateway = makeGateway(new Map(), record, alerts)

    await assert.rejects(
      () => gateway.embed({ userId: user.id, texts: ['x'] }),
      AiUnavailableException
    )

    assert.lengthOf(record, 0)
    assert.deepEqual(alerts, [{ userId: user.id, capability: 'embedding' }])
  })

  test('stream error with rejecting usage still surfaces typed error and writes the failure row (R7a)', async ({
    assert,
  }) => {
    const user = await createUser('gw-stream-usage-reject@test.local')
    const provider = await createProvider()
    const model = await createModel(provider.id, {
      modelKey: 'only-stream',
      priceTier: '1',
      priority: 1,
    })

    const behaviors = new Map<string, FakeModelBehavior>([
      [
        'only-stream',
        {
          streamChunks: ['unreachable'],
          streamError: new FakeApiError(503),
          streamErrorAfterChunks: 0,
        },
      ],
    ])
    const record: FakeCallerCall[] = []
    const gateway = makeGateway(behaviors, record)

    const streamed = await gateway.streamText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    await assert.rejects(async () => {
      for await (const chunk of streamed.textStream) {
        // never reached: the fake errors before the first chunk
        void chunk
      }
    }, AiUnavailableException)
    await assert.rejects(() => streamed.usage, AiUnavailableException)

    const rows = await UsageRecord.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].modelId, model.id)
    assert.equal(rows[0].inputTokens, 0)
  })

  test('each function goes to the provider the admin chose, then to its fallback (AIM-11)', async ({
    assert,
  }) => {
    const user = await createUser('gw-functions@test.local')
    const chat = await createProvider({
      name: 'Chat Co',
      apiKeyEncrypted: encryptAiProviderKey('chat-key'),
    })
    const vectors = await createProvider({
      name: 'Vectors Co',
      apiKeyEncrypted: encryptAiProviderKey('vectors-key'),
    })
    // Both do everything, and the ones not chosen come first in the order.
    const both = { capabilities: ['chat', 'embedding'] }
    await createModel(chat.id, { modelKey: 'first', priority: 9, ...both })
    const main = await createModel(chat.id, { modelKey: 'main', ...both })
    const fallback = await createModel(vectors.id, { modelKey: 'fallback', ...both })
    const embedder = await createModel(vectors.id, { modelKey: 'embedder', ...both })
    await AiFunctionModel.createMany([
      { function: 'chat', modelId: main.id, fallbackModelId: fallback.id },
      { function: 'embedding', modelId: embedder.id, fallbackModelId: null },
    ])

    const record: FakeCallerCall[] = []
    const gateway = makeGateway(
      new Map<string, FakeModelBehavior>([
        ['main', { generateError: new FakeApiError(503) }],
        ['embedder', { embeddings: [new Array<number>(1024).fill(0.1)] }],
      ]),
      record
    )
    await gateway.generateText({ userId: user.id, messages: [{ role: 'user', content: 'hi' }] })
    await gateway.embed({ userId: user.id, texts: ['x'] })

    assert.deepEqual(
      record.map(({ modelKey, apiKey }) => [modelKey, apiKey]),
      [
        ['main', 'chat-key'],
        ['fallback', 'vectors-key'],
        ['embedder', 'vectors-key'],
      ]
    )
  })

  test('the routing stays in memory, and a change reaches the other processes (T300 AI-08)', async ({
    assert,
    cleanup,
  }) => {
    const provider = await createProvider()
    await createModel(provider.id, { modelKey: 'a-first' })
    const second = await createModel(provider.id, { modelKey: 'b-second' })

    // Two tables with a Redis client each stand for two processes.
    const connections = [1, 2].map(() => new RedisConnection('routing-test', REDIS_CONFIG))
    cleanup(async () => {
      await Promise.all(connections.map((connection) => connection.disconnect()))
    })
    let reads = 0
    const [web, worker] = connections.map((connection) => {
      const providers = new AiProviderRepository()
      const listAll = providers.listAll.bind(providers)
      providers.listAll = () => {
        reads += 1
        return listAll()
      }
      return new AiRoutingTable(
        providers,
        new AiModelRepository(),
        new AiFunctionModelRepository(),
        connection
      )
    })
    const until = async (check: () => Promise<boolean>) => {
      const deadline = Date.now() + 5000
      while (!(await check())) {
        if (Date.now() > deadline) throw new Error('Waited too long')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    const readsNothing = async () => {
      const before = reads
      await web.candidates('chat')
      await worker.candidates('chat')
      return reads === before
    }

    await until(readsNothing)
    assert.isTrue(await readsNothing())

    await AiFunctionModel.create({ function: 'chat', modelId: second.id })
    const chosenByWorker = async () => {
      const { chosen } = await worker.candidates('chat')
      return chosen.map(({ model }) => model.modelKey)
    }
    assert.deepEqual(await chosenByWorker(), [])
    await web.changed()
    await until(async () => {
      const chosen = await chosenByWorker()
      return chosen.length > 0
    })
    assert.deepEqual(await chosenByWorker(), ['b-second'])
    await until(readsNothing)
  })
})
