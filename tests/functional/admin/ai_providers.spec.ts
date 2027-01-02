import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import AiFunctionModel from '#models/ai_function_model'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import UsageRecord from '#models/usage_record'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import AiGateway, {
  decryptAiProviderKey,
  encryptAiProviderKey,
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiListProviderModelsInput,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'

const SECRET = 'sk-functional-secret-sentinel'

class StubGateway extends AiGateway {
  listedIds: string[] = []

  async generateText(_input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    throw new Error('not used in functional tests')
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('not used in functional tests')
  }

  async embed(_input: AiEmbedInput): Promise<AiEmbedResult> {
    throw new Error('not used in functional tests')
  }

  async listProviderModelIds(_input: AiListProviderModelsInput): Promise<string[]> {
    return [...this.listedIds]
  }
}

/** Instance admins funnel to 2FA setup under the mandate (ACC-08). */
async function enableTwoFactor(user: User): Promise<void> {
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'AI Admin',
    email,
    password: 'secret-password',
    role: 'instance_admin',
    status: 'active',
    locale: 'en',
  })
  await enableTwoFactor(admin)
  return admin
}

test.group('Admin AI providers (K037)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('regular users get 403 on every AI admin endpoint', async ({ client }) => {
    const regular = await User.create({
      fullName: 'Regular User',
      email: 'ai-regular@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const session = await authSessionFor(regular)
    const providerId = '11111111-1111-7111-8111-111111111111'
    const modelId = '22222222-2222-7222-8222-222222222222'

    const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
    page.assertStatus(403)
    page.assertInertiaComponent('errors/forbidden')

    const attempts: Array<() => Promise<unknown>> = [
      () =>
        client
          .post('/admin/ai-providers')
          .withSession(session)
          .form({ name: 'Nope', sdkProvider: 'openai' })
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .patch(`/admin/ai-providers/${providerId}`)
          .withSession(session)
          .form({ name: 'Nope' })
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .delete(`/admin/ai-providers/${providerId}`)
          .withSession(session)
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .post(`/admin/ai-providers/${providerId}/fetch-models`)
          .withSession(session)
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .post(`/admin/ai-providers/${providerId}/models`)
          .withSession(session)
          .form({ modelKey: 'nope', capabilities: ['chat'] })
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .delete(`/admin/ai-providers/${providerId}/models/${modelId}`)
          .withSession(session)
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .patch(`/admin/ai-providers/${providerId}/models/${modelId}`)
          .withSession(session)
          .form({ enabled: true })
          .withCsrfToken()
          .redirects(0),
      () =>
        client
          .put('/admin/ai-providers/functions/chat')
          .withSession(session)
          .json({ modelId, fallbackModelId: null })
          .withCsrfToken()
          .redirects(0),
    ]
    for (const attempt of attempts) {
      const response = (await attempt()) as { assertStatus: (status: number) => void }
      response.assertStatus(403)
    }
  })

  test('admin creates a provider with encrypted key, sees hasKey only, and fetches models', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('ai-admin@test.local')
    const session = await authSessionFor(admin)

    const created = await client
      .post('/admin/ai-providers')
      .withSession(session)
      .form({ name: 'Functional Co', sdkProvider: 'openai', apiKey: SECRET, enabled: true })
      .withCsrfToken()
      .redirects(0)
    created.assertStatus(302)

    const provider = await AiProvider.query().where('name', 'Functional Co').firstOrFail()
    assert.notEqual(provider.apiKeyEncrypted?.toString('utf8') ?? '', SECRET)
    assert.equal(decryptAiProviderKey(provider.apiKeyEncrypted as Buffer), SECRET)

    const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/ai_providers')
    const props = page.inertiaProps as {
      providers: Array<{ id: string; hasKey: boolean }>
    }
    assert.isTrue(props.providers[0].hasKey)
    assert.notInclude(JSON.stringify(page.inertiaProps), SECRET)
    assert.notInclude(JSON.stringify(page.inertiaProps), 'apiKeyEncrypted')

    const stub = new StubGateway()
    stub.listedIds = ['fetched-one', 'fetched-two']
    app.container.swap(AiGateway, () => stub)

    const fetched = await client
      .post(`/admin/ai-providers/${provider.id}/fetch-models`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    fetched.assertStatus(302)

    const models = await AiModel.query().where('provider_id', provider.id).orderBy('model_key')
    assert.deepEqual(
      models.map((model) => model.modelKey),
      ['fetched-one', 'fetched-two']
    )
    assert.isTrue(models.every((model) => model.enabled === false))

    const model = models[0]
    const updated = await client
      .patch(`/admin/ai-providers/${provider.id}/models/${model.id}`)
      .withSession(session)
      .form({
        capabilities: ['chat', 'vision'],
        priceTier: '1',
        priority: 5,
        costInputPerMtok: 2.5,
        costOutputPerMtok: 7.5,
        enabled: true,
      })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)

    const reloaded = await AiModel.findOrFail(model.id)
    assert.equal(reloaded.priceTier, '1')
    assert.equal(reloaded.priority, 5)
    assert.equal(Number(reloaded.costInputPerMtok), 2.5)
    assert.isTrue(reloaded.enabled)
    assert.deepEqual(reloaded.capabilities, ['chat', 'vision'])
  })

  test('admin adds a model by its ID (AIM-09)', async ({ assert, client }) => {
    const admin = await createAdmin('ai-admin-manual@test.local')
    const session = await authSessionFor(admin)
    const provider = await AiProvider.create({
      name: 'Manual Co',
      sdkProvider: 'openai',
      enabled: true,
    })

    for (const modelKey of ['has a space', 'vendor/by-hand:v1']) {
      const response = await client
        .post(`/admin/ai-providers/${provider.id}/models`)
        .withSession(session)
        .form({ modelKey, capabilities: ['chat', 'vision'] })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
    }

    const models = await AiModel.query().where('provider_id', provider.id)
    assert.deepEqual(
      models.map((model) => [model.modelKey, model.capabilities, model.enabled]),
      [['vendor/by-hand:v1', ['chat', 'vision'], false]]
    )
  })

  test('only an unused model added by hand can be deleted (AIM-10)', async ({ assert, client }) => {
    const admin = await createAdmin('ai-admin-delete@test.local')
    const session = await authSessionFor(admin)
    const provider = await AiProvider.create({
      name: 'Delete Co',
      sdkProvider: 'openai',
      enabled: true,
    })
    const row = { providerId: provider.id, capabilities: ['chat'] }
    const unused = await AiModel.create({ ...row, modelKey: 'unused', addedManually: true })
    const used = await AiModel.create({ ...row, modelKey: 'used', addedManually: true })
    const listed = await AiModel.create({ ...row, modelKey: 'listed' })
    await UsageRecord.create({ userId: admin.id, modelId: used.id, kind: 'chat' })

    for (const model of [unused, used, listed]) {
      await client
        .delete(`/admin/ai-providers/${provider.id}/models/${model.id}`)
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
    }

    const left = await AiModel.query().where('provider_id', provider.id).orderBy('model_key')
    assert.deepEqual(
      left.map((model) => model.modelKey),
      ['listed', 'used']
    )
  })

  test('a deleted provider is gone, and only its used models stay, hidden (AIM-14)', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('ai-admin-delete-provider@test.local')
    const session = await authSessionFor(admin)
    const create = (name: string) =>
      AiProvider.create({
        name,
        sdkProvider: 'openai',
        enabled: true,
        apiKeyEncrypted: encryptAiProviderKey(SECRET),
      })
    const [fresh, worked, kept] = [
      await create('Fresh'),
      await create('Worked'),
      await create('Kept'),
    ]
    const model = (provider: AiProvider, modelKey: string) =>
      AiModel.create({ providerId: provider.id, modelKey, capabilities: ['chat'], enabled: true })
    await model(fresh, 'never-used')
    await model(worked, 'unused')
    const used = await model(worked, 'used')
    const other = await model(kept, 'other')
    await UsageRecord.create({ userId: admin.id, modelId: used.id, kind: 'chat' })
    await AiFunctionModel.create({ function: 'chat', modelId: used.id })
    await AiFunctionModel.create({
      function: 'vision',
      modelId: other.id,
      fallbackModelId: used.id,
    })

    for (const provider of [fresh, worked]) {
      const response = await client
        .delete(`/admin/ai-providers/${provider.id}`)
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
    }

    assert.isNull(await AiProvider.find(fresh.id))
    await worked.refresh()
    assert.isNotNull(worked.deletedAt)
    assert.isNull(worked.apiKeyEncrypted)
    const left = await AiModel.query().where('provider_id', worked.id)
    assert.deepEqual(
      left.map((row) => [row.modelKey, row.enabled]),
      [['used', false]]
    )
    const choices = await AiFunctionModel.all()
    assert.deepEqual(
      choices.map((row) => [row.function, row.modelId, row.fallbackModelId]),
      [['vision', other.id, null]]
    )
    const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
    const names = (page.inertiaProps as { providers: Array<{ name: string }> }).providers.map(
      (provider) => provider.name
    )
    assert.include(names, 'Kept')
    assert.notInclude(names, 'Worked')
  })

  test('blank key on provider update keeps the stored key', async ({ assert, client }) => {
    const admin = await createAdmin('ai-admin-blank@test.local')
    const session = await authSessionFor(admin)

    await client
      .post('/admin/ai-providers')
      .withSession(session)
      .form({ name: 'Blank Co', sdkProvider: 'anthropic', apiKey: SECRET, enabled: true })
      .withCsrfToken()
      .redirects(0)

    const provider = await AiProvider.query().where('name', 'Blank Co').firstOrFail()
    const before = provider.apiKeyEncrypted

    const updated = await client
      .patch(`/admin/ai-providers/${provider.id}`)
      .withSession(session)
      .form({ name: 'Blank Co Renamed', apiKey: '', enabled: true })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)

    const reloaded = await AiProvider.findOrFail(provider.id)
    assert.equal(reloaded.name, 'Blank Co Renamed')
    assert.deepEqual(reloaded.apiKeyEncrypted, before)
  })

  test('clearing optional numeric model fields in the dialog nulls the columns (R9a)', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('ai-admin-clear@test.local')
    const session = await authSessionFor(admin)

    await client
      .post('/admin/ai-providers')
      .withSession(session)
      .form({ name: 'Clear Co', sdkProvider: 'openai', apiKey: SECRET, enabled: true })
      .withCsrfToken()
      .redirects(0)

    const stub = new StubGateway()
    stub.listedIds = ['clearable-model']
    app.container.swap(AiGateway, () => stub)

    const provider = await AiProvider.query().where('name', 'Clear Co').firstOrFail()
    await client
      .post(`/admin/ai-providers/${provider.id}/fetch-models`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)

    const model = await AiModel.query().where('provider_id', provider.id).firstOrFail()

    const priced = await client
      .patch(`/admin/ai-providers/${provider.id}/models/${model.id}`)
      .withSession(session)
      .form({
        capabilities: ['chat'],
        priceTier: '1',
        priority: 1,
        costInputPerMtok: 1,
        costOutputPerMtok: 2,
        costCachePerMtok: 0.5,
        costPerMinute: 0.25,
        enabled: true,
      })
      .withCsrfToken()
      .redirects(0)
    priced.assertStatus(302)
    const withCosts = await AiModel.findOrFail(model.id)
    assert.equal(Number(withCosts.costCachePerMtok), 0.5)
    assert.equal(Number(withCosts.costPerMinute), 0.25)

    // The dialog submits the literal sentinel 'null' for emptied fields.
    const cleared = await client
      .patch(`/admin/ai-providers/${provider.id}/models/${model.id}`)
      .withSession(session)
      .form({
        capabilities: ['chat'],
        priceTier: '1',
        priority: 1,
        costInputPerMtok: 1,
        costOutputPerMtok: 2,
        costCachePerMtok: 'null',
        costPerMinute: 'null',
        enabled: true,
      })
      .withCsrfToken()
      .redirects(0)
    cleared.assertStatus(302)

    const afterClear = await AiModel.findOrFail(model.id)
    assert.isNull(afterClear.costCachePerMtok)
    assert.isNull(afterClear.costPerMinute)
  })

  test('admin chooses the model of a function, and only one that can serve it (AIM-11)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const admin = await createAdmin('ai-functions@test.local')
    const session = await authSessionFor(admin)
    const provider = await AiProvider.create({
      name: 'Functions Co',
      sdkProvider: 'openai',
      apiKeyEncrypted: encryptAiProviderKey(SECRET),
      enabled: true,
    })
    const createModel = (modelKey: string, overrides: Partial<AiModel> = {}) =>
      AiModel.create({
        providerId: provider.id,
        modelKey,
        capabilities: ['embedding'],
        priceTier: '1',
        priority: 0,
        costInputPerMtok: '0',
        costOutputPerMtok: '0',
        embeddingDims: 1024,
        enabled: true,
        ...overrides,
      })
    const main = await createModel('main')
    const fallback = await createModel('fallback')
    const pricier = await createModel('pricier', { priceTier: '2' })
    const chat = await createModel('chat', { capabilities: ['chat'] })
    const queue = await app.container.make('queue')
    cleanup(() => queue.getQueue('maintenance').obliterate({ force: true }))
    const sweeps = async () => {
      const jobs = await queue.getQueue('maintenance').getJobs(['wait'])
      return jobs.filter((job) => job.name === 'maintenance.sweepEmbeddingDrift').length
    }
    const before = await sweeps()
    const choose = (modelId: string | null, fallbackModelId: string | null) =>
      client
        .put('/admin/ai-providers/functions/embedding')
        .withSession(session)
        .json({ modelId, fallbackModelId })
        .withCsrfToken()
        .redirects(0)

    await choose(chat.id, null)
    await choose(main.id, pricier.id)
    assert.isNull(await AiFunctionModel.find('embedding'))

    const saved = await choose(main.id, fallback.id)
    saved.assertStatus(302)
    const row = await AiFunctionModel.findOrFail('embedding')
    assert.deepEqual([row.modelId, row.fallbackModelId], [main.id, fallback.id])
    // What is stored moves to the new model now, not at the daily sweep.
    assert.equal(await sweeps(), before + 1)

    const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
    const { functions } = page.inertiaProps as {
      functions: Array<{ name: string; modelId: string | null; options: Array<{ id: string }> }>
    }
    const embedding = functions.find((entry) => entry.name === 'embedding')
    assert.equal(embedding?.modelId, main.id)
    assert.notInclude(embedding?.options.map((option) => option.id) ?? [], chat.id)

    await choose(null, null)
    assert.isNull(await AiFunctionModel.find('embedding'))
  })
  test('admin chooses who does the work in a voice conversation, and it is logged (K129)', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('ai-worker@test.local')
    const session = await authSessionFor(admin)
    const choose = (worker: string) =>
      client
        .put('/admin/ai-providers/voice-worker')
        .withSession(session)
        .json({ worker })
        .withCsrfToken()
        .redirects(0)
    const shown = async () => {
      const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
      return (page.inertiaProps as { voiceWorker: string }).voiceWorker
    }

    assert.equal(await shown(), 'assistant')
    await choose('anyone')
    assert.equal(await shown(), 'assistant')
    await choose('direct')
    assert.equal(await shown(), 'direct')
    const logged = await ActivityLog.query().where('action', 'voice_worker.updated')
    assert.deepEqual(
      logged.map(({ userId, params }) => [userId, params]),
      [[admin.id, { worker: 'direct' }]]
    )
  })

  test('admin chooses a voice model and one of the voices it has (K125)', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('ai-voice@test.local')
    const session = await authSessionFor(admin)
    const provider = await AiProvider.create({
      name: 'Voice Co',
      sdkProvider: 'openai_compatible',
      preset: 'pollinations',
      apiKeyEncrypted: encryptAiProviderKey(SECRET),
      enabled: true,
    })
    const createModel = (modelKey: string, capabilities: string[], voices: string[]) =>
      AiModel.create({
        providerId: provider.id,
        modelKey,
        capabilities,
        priceTier: '1',
        priority: 0,
        costInputPerMtok: '0',
        costOutputPerMtok: '0',
        embeddingDims: 1024,
        enabled: true,
        voices,
      })
    const live = await createModel('live', ['realtime'], ['cedar', 'marin'])
    const unlisted = await createModel('unlisted', ['speech'], [])
    const choose = (name: string, modelId: string, voice: string | null) =>
      client
        .put(`/admin/ai-providers/functions/${name}`)
        .withSession(session)
        .json({ modelId, fallbackModelId: null, voice })
        .withCsrfToken()
        .redirects(0)

    await choose('realtime', live.id, 'onyx')
    assert.isNull(await AiFunctionModel.find('realtime'))
    await choose('realtime', live.id, 'cedar')
    const savedLive = await AiFunctionModel.findOrFail('realtime')
    assert.equal(savedLive.voice, 'cedar')
    await choose('speech', unlisted.id, 'any-name')
    const savedSpeech = await AiFunctionModel.findOrFail('speech')
    assert.equal(savedSpeech.voice, 'any-name')

    const page = await client.get('/admin/ai-providers').withSession(session).withInertia()
    const { functions } = page.inertiaProps as {
      functions: Array<{
        name: string
        voice: string | null
        options: Array<{ id: string; voices: string[] }>
      }>
    }
    const entry = (name: string) => functions.find((item) => item.name === name)
    assert.equal(entry('realtime')?.voice, 'cedar')
    assert.deepEqual(entry('realtime')?.options[0].voices, ['cedar', 'marin'])
    assert.lengthOf(entry('chat')?.options ?? [null], 0)
  })
})
