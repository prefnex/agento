import { test } from '@japa/runner'

import testUtils from '@adonisjs/core/services/test_utils'

import { DateTime } from 'luxon'

import User from '#models/user'

import AiModel from '#models/ai_model'

import AiProvider from '#models/ai_provider'

import ActivityLog from '#models/activity_log'

import AiGateway, {
  decryptAiProviderKey,
  encryptAiProviderKey,
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiListProviderModelsInput,
  type AiListedModel,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'

import ModelCatalogService from '#services/ai/model_catalog_service'

import { LiveUpdates } from '#contracts/live_updates'
import ActivityService from '#services/activity/activity_service'

import ActivityLogRepository from '#repositories/activity/activity_log_repository'

import AiRoutingTable from '#integrations/ai/ai_routing_table'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import AiModelRepository from '#repositories/ai/ai_model_repository'

import AiProviderRepository from '#repositories/ai/ai_provider_repository'

import AdminAiProvidersTransformer from '#transformers/admin/ai_providers_transformer'

import AiModelExistsException from '#exceptions/ai/ai_model_exists_exception'
import AiModelFetchFailedException from '#exceptions/ai/ai_model_fetch_failed_exception'

import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'

import ProviderPolicy, {
  type ModelActivationDecision,
  type ModelActivationInput,
  type ProviderCredentialSourceDecision,
  type ProviderCredentialSourceInput,
  type ProviderResponsePolicy,
  type ProviderResponsePolicyInput,
} from '#contracts/extensions/provider_policy'

import ModelActivationRefusedException from '#exceptions/ai/model_activation_refused_exception'

import InstanceProviderPolicy from '#integrations/extensions/defaults/instance_provider_policy'

import { updateAiModelValidator } from '#validators/ai/ai_provider_validators'

import type { Actor } from '#services/actor'

const SECRET = 'sk-catalog-secret-sentinel'

class SilentLiveUpdates extends LiveUpdates {
  conversationDraft() {}
  conversationChanged() {}
  assistantChanged() {}
  assistantExpression(): void {}
}

class StubGateway extends AiGateway {
  listedIds: string[] = []

  listError: unknown = null

  lastListApiKey: string | null = null

  async generateText(_input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    throw new Error('not used in catalog tests')
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('not used in catalog tests')
  }

  async embed(_input: AiEmbedInput): Promise<AiEmbedResult> {
    throw new Error('not used in catalog tests')
  }

  /** When set, the listing carries inferred capabilities per model. */

  listedModels: AiListedModel[] | null = null

  async listProviderModels(input: AiListProviderModelsInput): Promise<AiListedModel[]> {
    if (this.listedModels) {
      this.lastListApiKey = input.apiKey

      return [...this.listedModels]
    }

    return super.listProviderModels(input)
  }

  async listProviderModelIds(input: AiListProviderModelsInput): Promise<string[]> {
    this.lastListApiKey = input.apiKey

    if (this.listError) {
      throw this.listError
    }

    return [...this.listedIds]
  }
}

/** K151 fixture: refuses every activation, keeps instance choices otherwise. */
class RefusingActivationPolicy extends ProviderPolicy {
  async permittedSources(
    _input: ProviderCredentialSourceInput
  ): Promise<ProviderCredentialSourceDecision> {
    return { sources: ['user', 'instance'] }
  }

  async mayActivateModel(_input: ModelActivationInput): Promise<ModelActivationDecision> {
    return { allowed: false, reasonCode: 'fixture.activation_refused' }
  }

  async responsePolicy(_input: ProviderResponsePolicyInput): Promise<ProviderResponsePolicy> {
    return { instructions: [] }
  }
}

function catalogService(gateway: StubGateway, policy?: ProviderPolicy): ModelCatalogService {
  return new ModelCatalogService(
    new AiProviderRepository(),

    new AiModelRepository(),

    new AiFunctionModelRepository(),

    gateway,

    new ActivityService(new ActivityLogRepository(), new SilentLiveUpdates()),

    new AiRoutingTable(
      new AiProviderRepository(),
      new AiModelRepository(),
      new AiFunctionModelRepository()
    ),

    policy ?? new InstanceProviderPolicy()
  )
}

async function createAdmin(email: string): Promise<User> {
  return User.create({
    fullName: 'Catalog Admin',

    email,

    password: 'secret-password',

    role: 'instance_admin',

    status: 'active',

    locale: 'en',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'admin' }
}

test.group('AI model catalog service (K037)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('provider keys are encrypted at rest and round-trip through the shared helper', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-encrypt@test.local')

    const service = catalogService(new StubGateway())

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Encrypted Co',

      sdkProvider: 'openai',

      apiKey: SECRET,

      enabled: true,
    })

    const stored = await AiProvider.findOrFail(provider.id)

    assert.exists(stored.apiKeyEncrypted)

    assert.notEqual(stored.apiKeyEncrypted?.toString('utf8') ?? '', SECRET)

    assert.notInclude(stored.apiKeyEncrypted?.toString('utf8') ?? '', SECRET)

    assert.equal(decryptAiProviderKey(stored.apiKeyEncrypted as Buffer), SECRET)
  })

  test('blank key on update keeps the stored key; a new key replaces it', async ({ assert }) => {
    const admin = await createAdmin('catalog-blank-key@test.local')

    const service = catalogService(new StubGateway())

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Blank Key Co',

      sdkProvider: 'anthropic',

      apiKey: SECRET,

      enabled: true,
    })

    const beforeProvider = await AiProvider.findOrFail(provider.id)

    const before = beforeProvider.apiKeyEncrypted

    await service.updateProvider(actorFor(admin), provider.id, { apiKey: '' })

    const afterBlankProvider = await AiProvider.findOrFail(provider.id)

    const afterBlank = afterBlankProvider.apiKeyEncrypted

    assert.deepEqual(afterBlank, before)

    await service.updateProvider(actorFor(admin), provider.id, { apiKey: 'sk-rotated-secret' })

    const afterRotate = await AiProvider.findOrFail(provider.id)

    assert.equal(decryptAiProviderKey(afterRotate.apiKeyEncrypted as Buffer), 'sk-rotated-secret')
  })

  test('fetch-models sync: new disabled, vanished marked missing, restored cleared, admin fields preserved', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-fetch@test.local')

    const gateway = new StubGateway()

    const service = catalogService(gateway)

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Sync Co',

      sdkProvider: 'openai',

      apiKey: SECRET,

      enabled: true,
    })

    const kept = await AiModel.create({
      providerId: provider.id,

      modelKey: 'kept-model',

      capabilities: ['chat', 'vision'],

      priceTier: '2',

      priority: 7,

      costInputPerMtok: '3.5',

      costOutputPerMtok: '15',

      costCachePerMtok: '0.25',

      costPerMinute: null,

      embeddingDims: 1024,

      enabled: true,

      missingSince: null,
    })

    const vanished = await AiModel.create({
      providerId: provider.id,

      modelKey: 'vanished-model',

      capabilities: ['chat'],

      priceTier: '2',

      priority: 3,

      costInputPerMtok: '1',

      costOutputPerMtok: '2',

      costCachePerMtok: null,

      costPerMinute: null,

      embeddingDims: 1024,

      enabled: true,

      missingSince: null,
    })

    const restored = await AiModel.create({
      providerId: provider.id,

      modelKey: 'restored-model',

      capabilities: ['chat'],

      priceTier: '2',

      priority: 4,

      costInputPerMtok: '1',

      costOutputPerMtok: '2',

      costCachePerMtok: null,

      costPerMinute: null,

      embeddingDims: 1024,

      enabled: false,

      missingSince: DateTime.now().minus({ days: 2 }),
    })

    gateway.listedIds = ['kept-model', 'restored-model', 'brand-new-model']

    const summary = await service.fetchProviderModels(actorFor(admin), provider.id)

    assert.deepEqual(summary, {
      addedCount: 1,

      missingCount: 1,

      restoredCount: 1,

      totalCount: 3,
    })

    // The decrypted key reaches the gateway for this call only.

    assert.equal(gateway.lastListApiKey, SECRET)

    const keptAfter = await AiModel.findOrFail(kept.id)

    assert.equal(keptAfter.priceTier, '2')

    assert.equal(keptAfter.priority, 7)

    assert.equal(Number(keptAfter.costInputPerMtok), 3.5)

    assert.deepEqual(keptAfter.capabilities, ['chat', 'vision'])

    assert.isTrue(keptAfter.enabled)

    assert.isNull(keptAfter.missingSince)

    const vanishedAfter = await AiModel.findOrFail(vanished.id)

    assert.exists(vanishedAfter.missingSince)

    const restoredAfter = await AiModel.findOrFail(restored.id)

    assert.isNull(restoredAfter.missingSince)

    const fresh = await AiModel.query().where('model_key', 'brand-new-model').firstOrFail()

    assert.isFalse(fresh.enabled)

    assert.deepEqual(fresh.capabilities, ['chat'])

    assert.equal(fresh.priceTier, '2')

    assert.equal(fresh.priority, 0)

    assert.equal(Number(fresh.costInputPerMtok), 0)

    assert.isNull(fresh.missingSince)

    // All four rows still exist: fetch never deletes.

    assert.lengthOf(await AiModel.query().where('provider_id', provider.id), 4)
  })

  test('a model added by its ID starts disabled and a fetch never marks it missing (AIM-09)', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-manual@test.local')
    const gateway = new StubGateway()
    const service = catalogService(gateway)
    const provider = await service.createProvider(actorFor(admin), {
      name: 'Manual Co',
      sdkProvider: 'openai',
      apiKey: SECRET,
      enabled: true,
    })

    const added = await service.addModel(actorFor(admin), provider.id, {
      modelKey: 'by-hand',
      capabilities: ['chat', 'tools'],
    })
    assert.isFalse(added.enabled)
    await assert.rejects(
      () =>
        service.addModel(actorFor(admin), provider.id, {
          modelKey: 'by-hand',
          capabilities: ['chat'],
        }),
      AiModelExistsException
    )

    gateway.listedIds = ['listed']
    await service.fetchProviderModels(actorFor(admin), provider.id)
    gateway.listedIds = []
    await service.fetchProviderModels(actorFor(admin), provider.id)
    const kept = await AiModel.findOrFail(added.id)
    assert.isNull(kept.missingSince)
    const listed = await AiModel.query().where('model_key', 'listed').firstOrFail()
    assert.isNotNull(listed.missingSince)

    // An ID that went missing comes back instead of being refused.
    const back = await service.addModel(actorFor(admin), provider.id, {
      modelKey: 'listed',
      capabilities: ['chat'],
    })
    assert.equal(back.id, listed.id)
    assert.isNull(back.missingSince)
  })

  test('fetch-models without a stored key fails honestly', async ({ assert }) => {
    const admin = await createAdmin('catalog-fetch-nokey@test.local')

    const service = catalogService(new StubGateway())

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Keyless Co',

      sdkProvider: 'openai',

      enabled: true,
    })

    await assert.rejects(
      () => service.fetchProviderModels(actorFor(admin), provider.id),

      AiModelFetchFailedException
    )
  })

  test('fetch-models wraps provider failures without leaking key material', async ({ assert }) => {
    const admin = await createAdmin('catalog-fetch-error@test.local')

    const gateway = new StubGateway()

    gateway.listError = new Error(`upstream rejected key ${SECRET}`)

    const service = catalogService(gateway)

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Error Co',

      sdkProvider: 'openai',

      apiKey: SECRET,

      enabled: true,
    })

    const error = await service

      .fetchProviderModels(actorFor(admin), provider.id)

      .catch((caught: unknown) => caught)

    assert.instanceOf(error, AiModelFetchFailedException)

    assert.notInclude((error as Error).message, SECRET)
  })

  test('transformer and activity log never carry the provider key', async ({ assert }) => {
    const admin = await createAdmin('catalog-leak@test.local')

    const service = catalogService(new StubGateway())

    const provider = await service.createProvider(actorFor(admin), {
      name: 'Leak Check Co',

      sdkProvider: 'openai',

      apiKey: SECRET,

      enabled: true,
    })

    await service.updateProvider(actorFor(admin), provider.id, { name: 'Leak Check Co 2' })

    const catalog = await service.listCatalog()

    const resource = AdminAiProvidersTransformer.fromCatalog(catalog, [], 'assistant', true, [])

    const data = new AdminAiProvidersTransformer(resource).toObject()

    const serialized = JSON.stringify(data)

    assert.notInclude(serialized, SECRET)

    assert.notInclude(serialized, 'apiKeyEncrypted')

    assert.isTrue(data.providers[0].hasKey)

    const logs = await ActivityLog.query().where('user_id', admin.id)

    assert.isTrue(logs.length >= 2)

    for (const log of logs) {
      assert.notInclude(JSON.stringify(log.params ?? {}), SECRET)
    }
  })

  test('model update persists admin edits and logs keyed params only', async ({ assert }) => {
    const admin = await createAdmin('catalog-model-edit@test.local')

    const service = catalogService(new StubGateway())

    const editProvider = await AiProvider.create({
      name: 'Edit Co',

      sdkProvider: 'openai',

      apiKeyEncrypted: encryptAiProviderKey(SECRET),

      enabled: true,
    })

    const providerId = editProvider.id

    const model = await AiModel.create({
      providerId,

      modelKey: 'editable',

      capabilities: ['chat'],

      priceTier: '1',

      priority: 0,

      costInputPerMtok: '0',

      costOutputPerMtok: '0',

      costCachePerMtok: null,

      costPerMinute: null,

      embeddingDims: 1024,

      enabled: false,

      missingSince: null,
    })

    const updated = await service.updateModel(actorFor(admin), model.id, {
      capabilities: ['embedding'],

      priceTier: '3',

      priority: 9,

      costInputPerMtok: '1.25',

      costCachePerMtok: null,

      // K043/VEC-32: enabled embedding models must stay at the fixed

      // 1024 width (dims != 1024 with the embedding capability is

      // rejected — covered in tests/unit/memory/memory_store.spec.ts).

      embeddingDims: 1024,

      enabled: true,
    })

    assert.equal(updated.priceTier, '3')

    assert.equal(updated.priority, 9)

    assert.equal(Number(updated.costInputPerMtok), 1.25)

    assert.equal(updated.embeddingDims, 1024)

    assert.isTrue(updated.enabled)
  })

  test('zero capabilities are rejected by validator and service, row unchanged (R9b)', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-zero-cap@test.local')

    const service = catalogService(new StubGateway())

    const editProvider = await AiProvider.create({
      name: 'Zero Cap Co',

      sdkProvider: 'openai',

      apiKeyEncrypted: encryptAiProviderKey(SECRET),

      enabled: true,
    })

    const model = await AiModel.create({
      providerId: editProvider.id,

      modelKey: 'zero-cap',

      capabilities: ['chat'],

      priceTier: '1',

      priority: 0,

      costInputPerMtok: '0',

      costOutputPerMtok: '0',

      costCachePerMtok: null,

      costPerMinute: null,

      embeddingDims: 1024,

      enabled: true,

      missingSince: null,
    })

    await assert.rejects(
      () => updateAiModelValidator.validate({ capabilities: [] }),

      'Validation failure'
    )

    await assert.rejects(
      () => service.updateModel(actorFor(admin), model.id, { capabilities: [] }),

      AiRequestRejectedException
    )

    const reloaded = await AiModel.findOrFail(model.id)

    assert.deepEqual(reloaded.capabilities, ['chat'])
  })

  test('fetch-models capabilities: untouched disabled rows take the inference, admin edits stay, enabled rows only gain tools/reasoning', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-caps@test.local')
    const gateway = new StubGateway()
    const service = catalogService(gateway)
    const provider = await service.createProvider(actorFor(admin), {
      name: 'Caps Co',
      sdkProvider: 'openai',
      apiKey: SECRET,
      enabled: true,
    })
    const row = (modelKey: string, capabilities: string[], enabled: boolean) =>
      AiModel.create({
        providerId: provider.id,
        modelKey,
        capabilities,
        priceTier: '2',
        priority: 0,
        costInputPerMtok: '0',
        costOutputPerMtok: '0',
        costCachePerMtok: null,
        costPerMinute: null,
        embeddingDims: 1024,
        enabled,
        missingSince: null,
      })
    const flux = await row('flux', ['chat'], false)
    const edited = await row('edited', ['vision'], false)
    const live = await row('live', ['chat', 'vision'], true)
    const guessed = await row('gpt-5-text', ['chat', 'vision'], false)
    const blind = await row('blind', ['chat'], true)
    const turnedOff = await row('gpt-5-seen', ['chat'], true)

    gateway.listedModels = [
      { id: 'flux', capabilities: ['image'] },
      { id: 'edited', capabilities: ['chat', 'tools'] },
      { id: 'live', capabilities: ['chat', 'tools', 'reasoning', 'embedding'] },
      {
        id: 'gpt-5-text',
        capabilities: ['chat', 'tools'],
        guessedFromName: ['chat', 'vision', 'tools', 'reasoning'],
      },
      { id: 'blind', capabilities: ['chat', 'vision'], guessedFromName: ['chat'] },
      {
        id: 'gpt-5-seen',
        capabilities: ['chat', 'vision'],
        guessedFromName: ['chat', 'vision'],
      },
    ]
    await service.fetchProviderModels(actorFor(admin), provider.id)

    const [fluxAfter, editedAfter, liveAfter] = await Promise.all([
      AiModel.findOrFail(flux.id),
      AiModel.findOrFail(edited.id),
      AiModel.findOrFail(live.id),
    ])
    // The untouched default is replaced: an image model is no longer "chat".
    assert.deepEqual(fluxAfter.capabilities, ['image'])
    // An admin edit that the inference would remove is kept as is.
    assert.deepEqual(editedAfter.capabilities, ['vision'])
    // An enabled model keeps its set and only gains tools/reasoning.
    assert.deepEqual(liveAfter.capabilities, ['chat', 'vision', 'tools', 'reasoning'])
    // A guess from the name gives way to what the provider says.
    await guessed.refresh()
    assert.deepEqual(guessed.capabilities, ['chat', 'tools'])
    // An enabled model gains vision on the provider's word, never on a guess.
    await Promise.all([blind.refresh(), turnedOff.refresh()])
    assert.deepEqual(blind.capabilities, ['chat', 'vision'])
    assert.deepEqual(turnedOff.capabilities, ['chat'])
  })
  test('fetch-models: a video or 3D model is never stored as a chat model', async ({ assert }) => {
    const admin = await createAdmin('catalog-video@test.local')
    const gateway = new StubGateway()
    const service = catalogService(gateway)
    const provider = await service.createProvider(actorFor(admin), {
      name: 'Video Co',
      sdkProvider: 'openai',
      apiKey: SECRET,
      enabled: true,
    })
    const oldVideo = await AiModel.create({
      providerId: provider.id,
      modelKey: 'old-video',
      capabilities: ['chat'],
      priceTier: '2',
      priority: 0,
      costInputPerMtok: '0',
      costOutputPerMtok: '0',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: false,
      missingSince: null,
    })
    gateway.listedModels = [
      { id: 'old-video', capabilities: [] },
      { id: 'new-3d', capabilities: [] },
    ]

    await service.fetchProviderModels(actorFor(admin), provider.id)

    const created = await AiModel.query().where('model_key', 'new-3d').firstOrFail()
    assert.deepEqual(created.capabilities, [])
    const fixed = await AiModel.findOrFail(oldVideo.id)
    assert.deepEqual(fixed.capabilities, [])
  })

  test('AC3: activation refused on manual update persists nothing (K151)', async ({ assert }) => {
    const admin = await createAdmin('catalog-activation-refused@test.local')
    const service = catalogService(new StubGateway(), new RefusingActivationPolicy())
    const provider = await service.createProvider(actorFor(admin), {
      name: 'Activation Co',
      sdkProvider: 'openai',
      apiKey: SECRET,
      enabled: true,
    })
    const model = await AiModel.create({
      providerId: provider.id,
      modelKey: 'off-model',
      capabilities: ['chat'],
      priceTier: '1',
      priority: 0,
      costInputPerMtok: '0',
      costOutputPerMtok: '0',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: false,
      missingSince: null,
    })

    await assert.rejects(
      () => service.updateModel(actorFor(admin), model.id, { enabled: true }),
      ModelActivationRefusedException
    )

    const after = await AiModel.findOrFail(model.id)
    assert.isFalse(after.enabled)
  })

  test('AC3: activation refused on catalog sync keeps a reappearing model disabled (K151)', async ({
    assert,
  }) => {
    const admin = await createAdmin('catalog-sync-activation@test.local')
    const gateway = new StubGateway()
    const service = catalogService(gateway, new RefusingActivationPolicy())
    const provider = await service.createProvider(actorFor(admin), {
      name: 'Sync Activation Co',
      sdkProvider: 'openai',
      apiKey: SECRET,
      enabled: true,
    })
    const model = await AiModel.create({
      providerId: provider.id,
      modelKey: 'returning-model',
      capabilities: ['chat'],
      priceTier: '1',
      priority: 0,
      costInputPerMtok: '0',
      costOutputPerMtok: '0',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: true,
      missingSince: DateTime.now().minus({ days: 1 }),
    })
    gateway.listedIds = ['returning-model']

    const summary = await service.fetchProviderModels(actorFor(admin), provider.id)

    assert.equal(summary.restoredCount, 1)
    const after = await AiModel.findOrFail(model.id)
    assert.isFalse(after.enabled)
    assert.isNull(after.missingSince)
  })
})
