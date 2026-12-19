import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import UsageRecord from '#models/usage_record'
import { encryptAiProviderKey } from '#contracts/ai_gateway'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import UserSecretService from '#services/secrets/user_secret_service'
import {
  fakeCallerFactory,
  type FakeCallerCall,
  type FakeModelBehavior,
} from '../ai/fake_ai_caller.js'

const INSTANCE_KEY = 'sk-instance-provider-key'
const USER_BYOK_KEY = 'sk-user-byok-sentinel-value'

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'BYOK Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
}

async function createProvider(name: string): Promise<AiProvider> {
  return AiProvider.create({
    name,
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey(INSTANCE_KEY),
    enabled: true,
  })
}

async function createModel(providerId: string, modelKey: string): Promise<AiModel> {
  return AiModel.create({
    providerId,
    modelKey,
    capabilities: ['chat'],
    priceTier: '1',
    priority: 1,
    costInputPerMtok: '2',
    costOutputPerMtok: '10',
    costCachePerMtok: '0.5',
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
}

/** Gateway wired exactly like the provider binding (real secrets resolver). */
async function makeGateway(
  behaviors: Map<string, FakeModelBehavior>,
  record: FakeCallerCall[]
): Promise<AiSdkGateway> {
  const secrets = await app.container.make(UserSecretService)
  return new AiSdkGateway(
    new AiProviderRepository(),
    new AiModelRepository(),
    new UsageRecordRepository(),
    fakeCallerFactory(behaviors, record),
    null,
    ({ userId, providerId, providerHost }) =>
      secrets.resolveByokForProvider(userId, providerId, providerHost)
  )
}

test.group('BYOK gateway wiring (K041, AC3)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('gateway uses the stored BYOK secret only for its provider and stamps viaByok', async ({
    assert,
  }) => {
    const user = await createUser('byok-gw-main@test.local')
    const provider = await createProvider('Main')
    const otherProvider = await createProvider('Other')
    await createModel(provider.id, 'byok-main-model')
    await createModel(otherProvider.id, 'byok-other-model')

    const secrets = await app.container.make(UserSecretService)
    await secrets.create(
      { userId: user.id, via: 'dashboard' },
      {
        label: 'My key',
        kind: 'byok',
        allowedHost: 'api.openai.com',
        aiProviderId: provider.id,
        value: USER_BYOK_KEY,
      }
    )

    const record: FakeCallerCall[] = []
    const gateway = await makeGateway(
      new Map([
        ['byok-main-model', { text: 'main reply' }],
        ['byok-other-model', { text: 'other reply' }],
      ]),
      record
    )

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.viaByok, true)
    assert.equal(record[0].apiKey, USER_BYOK_KEY)

    const rows = await UsageRecord.query().where('userId', user.id)
    assert.lengthOf(rows, 1)
    assert.isTrue(rows[0].viaByok)
    assert.notInclude(JSON.stringify(rows[0].toJSON()), USER_BYOK_KEY)
  })

  test('wrong-host BYOK secret is ignored and the instance key applies', async ({ assert }) => {
    const user = await createUser('byok-gw-wronghost@test.local')
    const provider = await createProvider('Main')
    await createModel(provider.id, 'byok-wronghost-model')

    const secrets = await app.container.make(UserSecretService)
    await secrets.create(
      { userId: user.id, via: 'dashboard' },
      {
        label: 'Wrong host key',
        kind: 'byok',
        allowedHost: 'evil.example.com',
        aiProviderId: provider.id,
        value: USER_BYOK_KEY,
      }
    )

    const record: FakeCallerCall[] = []
    const gateway = await makeGateway(
      new Map([['byok-wronghost-model', { text: 'fallback reply' }]]),
      record
    )

    const result = await gateway.generateText({
      userId: user.id,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.viaByok, false)
    assert.equal(record[0].apiKey, INSTANCE_KEY)
  })

  test('an explicit byok override wins over the stored secret (K037 contract unchanged)', async ({
    assert,
  }) => {
    const user = await createUser('byok-gw-override@test.local')
    const provider = await createProvider('Main')
    await createModel(provider.id, 'byok-override-model')

    const secrets = await app.container.make(UserSecretService)
    await secrets.create(
      { userId: user.id, via: 'dashboard' },
      {
        label: 'My key',
        kind: 'byok',
        allowedHost: 'api.openai.com',
        aiProviderId: provider.id,
        value: USER_BYOK_KEY,
      }
    )

    const record: FakeCallerCall[] = []
    const gateway = await makeGateway(
      new Map([['byok-override-model', { text: 'override reply' }]]),
      record
    )

    const result = await gateway.generateText({
      userId: user.id,
      byok: { providerId: provider.id, apiKey: 'sk-explicit-override-key' },
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.isTrue(result.viaByok)
    assert.equal(record[0].apiKey, 'sk-explicit-override-key')
  })
})
