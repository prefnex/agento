import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, { encryptAiProviderKey } from '#contracts/ai_gateway'
import VectorStore from '#contracts/vector_store'
import MemoryService from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import EmbeddingService from '#services/memory/embedding_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import SystemHealthService from '#services/system/system_health_service'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import ModelCatalogService from '#services/ai/model_catalog_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import type { Actor } from '#services/actor'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'
import EmbeddingDimsMismatchException from '#exceptions/ai/embedding_dims_mismatch_exception'
import { FakeEmbeddingGateway } from './fake_embedding_gateway.ts'

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Memory Tester', email, password: 'secret-password' })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

/** An enabled 1024-wide embedding model + the fake gateway serving it. */
async function setupEmbeddingModel(
  cleanup: (callback: () => void | Promise<void>) => void
): Promise<FakeEmbeddingGateway> {
  const provider = await AiProvider.create({
    name: 'Memory Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-embedding-model',
    capabilities: ['embedding'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: null,
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  const gateway = new FakeEmbeddingGateway()
  gateway.modelId = model.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return gateway
}

async function rawRows(
  sql: string,
  bindings: string[] = []
): Promise<Array<Record<string, unknown>>> {
  const result: unknown = await db.connection().rawQuery(sql, bindings)
  let rows: unknown = []
  if (Array.isArray(result)) {
    rows = result
  } else if (result && typeof result === 'object' && 'rows' in result) {
    rows = result.rows
  }
  return (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>
}

test.group('Memory store + recall (K043)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('migration installs pgvector and the halfvec(1024) column', async ({ assert }) => {
    const extensions = await rawRows("SELECT extname FROM pg_extension WHERE extname = 'vector'")
    assert.lengthOf(extensions, 1)

    const columns = await rawRows(
      `SELECT format_type(atttypid, atttypmod) AS type
       FROM pg_attribute
       WHERE attrelid = 'memory_embeddings'::regclass AND attname = 'embedding'`
    )
    assert.equal(columns[0]?.type, 'halfvec(1024)')

    const tsv = await rawRows(
      `SELECT format_type(atttypid, atttypmod) AS type
       FROM pg_attribute
       WHERE attrelid = 'memories'::regclass AND attname = 'content_tsv'`
    )
    assert.equal(tsv[0]?.type, 'tsvector')
  })

  test('create embeds at 1024 with the model recorded; semantic recall finds the paraphrase', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-semantic@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const saved = await memories.create(actorFor(user), {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })
    const tea = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The user drinks mint tea every morning at breakfast',
      source: 'dashboard',
    })

    const embeddings = await rawRows(
      'SELECT memory_id, model, pg_typeof(embedding)::text AS type FROM memory_embeddings WHERE memory_id = ?',
      [saved.id]
    )
    assert.lengthOf(embeddings, 1)
    assert.equal(embeddings[0].model, 'fake-embedding-model')
    assert.equal(embeddings[0].type, 'halfvec')

    const hits = await recall.recall(
      user.id,
      'Which foods must the user avoid because of an allergy?',
      { limit: 1 }
    )
    assert.isTrue(hits.length >= 1)
    assert.equal(hits[0].id, saved.id)
    assert.notEqual(hits[0].id, tea.id)
  })

  test('keyword recall finds the exact term', async ({ assert, cleanup }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-keyword@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The kayak trip to the fjords is booked',
      source: 'chat',
    })
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Quarterly budget spreadsheet reviewed on Tuesday',
      source: 'chat',
    })

    const hits = await recall.recall(user.id, 'kayak', { limit: 1 })
    assert.equal(hits[0].id, saved.id)

    // The keyword half on its own is exact: only the kayak memory matches.
    const vectorStore = await app.container.make(VectorStore)
    const keywordHits = await vectorStore.searchByKeyword({
      table: 'memory_embeddings',
      ownerId: user.id,
      query: 'kayak',
      limit: 8,
    })
    assert.deepEqual(
      keywordHits.map((hit) => hit.recordId),
      [saved.id]
    )
  })

  test('hybrid merge is deterministic: semantic rank first, keyword-only hits still surface', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-hybrid@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const semanticTop = await memories.create(actorFor(user), {
      type: 'preference',
      content: 'allergy peanut oranges daily routine',
      source: 'dashboard',
    })
    const keywordOnly = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'zucchini soup recipe for friday dinner',
      source: 'dashboard',
    })
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'meeting notes about office rent contract',
      source: 'dashboard',
    })

    const limit = { limit: 2 }
    const first = await recall.recall(user.id, 'allergy peanut zucchini', limit)
    const second = await recall.recall(user.id, 'allergy peanut zucchini', limit)
    assert.deepEqual(first, second)
    assert.equal(first[0].id, semanticTop.id)
    assert.include(
      first.map((hit) => hit.id),
      keywordOnly.id
    )
  })

  test('the reply waits for no provider when all memories fit, and not for long when they do not', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-fast@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)
    for (const content of ['likes strong coffee', 'works in a bakery', 'plays kayak on friday']) {
      await memories.create(actorFor(user), { type: 'fact', content, source: 'dashboard' })
    }
    const saving = gateway.embedCalls

    const all = await recall.recall(user.id, 'something else', { limit: 3 })
    assert.deepEqual(
      all.map(({ content }) => content),
      ['plays kayak on friday', 'works in a bakery', 'likes strong coffee']
    )
    assert.equal(gateway.embedCalls, saving)

    gateway.embed = () => new Promise(() => {})
    recall.setSemanticTimeoutForTesting(20)
    const found = await recall.recall(user.id, 'kayak', { limit: 2 })
    assert.deepEqual(
      found.map(({ content }) => content),
      ['plays kayak on friday']
    )
  })

  test('cross-user isolation: other users memories are never listed or recalled', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const owner = await createUser('mem-owner@test.local')
    const stranger = await createUser('mem-stranger@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const saved = await memories.create(actorFor(owner), {
      type: 'preference',
      content: 'The user is allergic to peanuts',
      source: 'dashboard',
    })

    assert.deepEqual(await memories.listSaved(stranger.id), [])
    assert.deepEqual(await recall.recall(stranger.id, 'peanuts allergy avoid'), [])
    await assert.rejects(() => memories.getForUser(stranger.id, saved.id), MemoryNotFoundException)
    await assert.rejects(
      () => memories.updateContent(actorFor(stranger), saved.id, 'tampered'),
      MemoryNotFoundException
    )
    await assert.rejects(
      () => memories.delete(actorFor(stranger), saved.id),
      MemoryNotFoundException
    )
  })

  test('pending (confirmed_at null) memories are excluded from recall and saved lists', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-pending@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    await memories.create(actorFor(user), {
      type: 'fact',
      sensitive: true,
      content: 'pendingsecretmedicaldetail',
      source: 'chat',
      confirmed: false,
    })

    assert.deepEqual(await recall.recall(user.id, 'pendingsecretmedicaldetail'), [])
    assert.deepEqual(await memories.listSaved(user.id), [])
  })

  test('correction replaces content in place and re-embeds; the old text is gone', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-correct@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const saved = await memories.create(actorFor(user), {
      type: 'preference',
      content: 'The user likes peanuts',
      source: 'dashboard',
    })
    const before = await rawRows(
      'SELECT embedding::text AS vector FROM memory_embeddings WHERE memory_id = ?',
      [saved.id]
    )

    const corrected = await memories.updateContent(
      actorFor(user),
      saved.id,
      'The user likes almond butter'
    )
    assert.equal(corrected.content, 'The user likes almond butter')

    const listed = await memories.listSaved(user.id)
    assert.deepEqual(
      listed.map((memory) => memory.content),
      ['The user likes almond butter']
    )
    const afterHits = await recall.recall(user.id, 'peanuts')
    assert.isTrue(afterHits.every((hit) => !hit.content.includes('peanuts')))

    const after = await rawRows(
      'SELECT embedding::text AS vector FROM memory_embeddings WHERE memory_id = ?',
      [saved.id]
    )
    assert.lengthOf(after, 1)
    assert.notEqual(after[0].vector, before[0].vector)
  })

  test('delete cascades the embedding (VEC-06)', async ({ assert, cleanup }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-delete@test.local')
    const memories = await app.container.make(MemoryService)

    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Temporary kayak plan',
      source: 'dashboard',
    })
    await memories.delete(actorFor(user), saved.id)

    const embeddings = await rawRows(
      'SELECT memory_id FROM memory_embeddings WHERE memory_id = ?',
      [saved.id]
    )
    assert.lengthOf(embeddings, 0)
    assert.deepEqual(await memories.listSaved(user.id), [])
  })

  test('missing embedding model: create succeeds unembedded and keyword recall still works', async ({
    assert,
  }) => {
    const user = await createUser('mem-nomodel@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)

    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The kayak trip is booked for June',
      source: 'dashboard',
    })
    assert.equal(saved.confirmedAt !== null, true)

    const embeddings = await rawRows(
      'SELECT memory_id FROM memory_embeddings WHERE memory_id = ?',
      [saved.id]
    )
    assert.lengthOf(embeddings, 0)

    const hits = await recall.recall(user.id, 'kayak')
    assert.deepEqual(
      hits.map((hit) => hit.id),
      [saved.id]
    )
  })

  test('VEC-32: enabling the embedding capability at dims != 1024 is rejected in the catalog', async ({
    assert,
  }) => {
    const user = await createUser('mem-dims@test.local')
    const catalog = await app.container.make(ModelCatalogService)
    const actor = actorFor(user)
    const provider = await AiProvider.create({
      name: 'Dims Provider',
      sdkProvider: 'openai',
      apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
      enabled: true,
    })
    const narrow = await AiModel.create({
      providerId: provider.id,
      modelKey: 'narrow-embedder',
      capabilities: ['chat'],
      priceTier: '1',
      priority: 0,
      costInputPerMtok: '1',
      costOutputPerMtok: '1',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 768,
      enabled: false,
      missingSince: null,
    })

    await assert.rejects(
      () =>
        catalog.updateModel(actor, narrow.id, {
          capabilities: ['chat', 'embedding'],
          enabled: true,
        }),
      EmbeddingDimsMismatchException
    )

    const widened = await catalog.updateModel(actor, narrow.id, {
      capabilities: ['chat', 'embedding'],
      embeddingDims: 1024,
      enabled: true,
    })
    assert.equal(widened.embeddingDims, 1024)

    await assert.rejects(
      () => catalog.updateModel(actor, narrow.id, { embeddingDims: 512 }),
      EmbeddingDimsMismatchException
    )
  })

  test('K043-R3: an anthropic-only embedding model resolves nowhere (resolver null, health missing)', async ({
    assert,
  }) => {
    const provider = await AiProvider.create({
      name: 'Anthropic Only',
      sdkProvider: 'anthropic',
      apiKeyEncrypted: encryptAiProviderKey('sk-ant-test'),
      enabled: true,
    })
    await AiModel.create({
      providerId: provider.id,
      modelKey: 'claude-embedding-wannabe',
      capabilities: ['embedding'],
      priceTier: '1',
      priority: 0,
      costInputPerMtok: '1',
      costOutputPerMtok: '1',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: true,
      missingSince: null,
    })

    const catalog = await app.container.make(ModelCatalogService)
    assert.isNull(await catalog.resolveEmbeddingCandidate())

    // Real embedding probe (default deps) against the same catalog:
    // every other probe stubbed fast so only the embedding check runs live.
    const health = new SystemHealthService({
      extensionState: async () => ({ created: [], available: [] }),
      pingRedis: async () => {},
      probeQueues: async () => ({ waiting: 0, oldestWaitingAt: null }),
      masterKeyConfigured: async () => true,
      countChatReadyProviders: async () => 1,
      telegramConfigured: async () => true,
      mailConfigured: async () => true,
      diskWarnPercent: async () => 10,
      readDiskFreePercent: async () => 50,
    })
    const results = await health.runChecks()
    const checks = new Map(results.map((check) => [check.key, check]))
    assert.equal(checks.get('embedding_model')?.status, 'missing')
    assert.equal(checks.get('embedding_model')?.actionRoute, 'admin.aiProviders.show')
  })

  test('K043-R3: a served different-but-valid model is trusted and persisted under the served key', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupEmbeddingModel(cleanup)
    const servedProvider = await AiProvider.create({
      name: 'Served Provider',
      sdkProvider: 'openai',
      apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
      enabled: true,
    })
    const served = await AiModel.create({
      providerId: servedProvider.id,
      modelKey: 'fake-served-embedding-model',
      capabilities: ['embedding'],
      priceTier: '1',
      priority: -5,
      costInputPerMtok: '1',
      costOutputPerMtok: '1',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: true,
      missingSince: null,
    })
    gateway.servedModelId = served.id

    const user = await createUser('mem-served@test.local')
    const embedding = await app.container.make(EmbeddingService)
    const embedded = await embedding.embedText(user.id, 'serve me under the served model')
    assert.equal(embedded.model, 'fake-served-embedding-model')

    const memories = await app.container.make(MemoryService)
    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Persisted under the served model key',
      source: 'dashboard',
    })
    const rows = await rawRows('SELECT model FROM memory_embeddings WHERE memory_id = ?', [
      saved.id,
    ])
    assert.equal(rows[0]?.model, 'fake-served-embedding-model')
  })

  test('K043-R7: wrong dims, wrong length, and empty vectors are typed failures, nothing persisted', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-reject@test.local')
    const embedding = await app.container.make(EmbeddingService)
    const memories = await app.container.make(MemoryService)

    gateway.servedDims = 768
    await assert.rejects(
      () => embedding.embedText(user.id, 'wrong dims'),
      AiRequestRejectedException
    )

    gateway.servedDims = null
    gateway.embeddingsOverride = [new Array<number>(512).fill(0)]
    await assert.rejects(
      () => embedding.embedText(user.id, 'wrong length'),
      AiRequestRejectedException
    )

    gateway.embeddingsOverride = []
    await assert.rejects(() => embedding.embedText(user.id, 'empty'), AiRequestRejectedException)
    gateway.embeddingsOverride = null

    // Through the write path the same failures degrade: memory saved, no vector row.
    gateway.servedDims = 768
    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Saved despite the broken embedder',
      source: 'dashboard',
    })
    const rows = await rawRows('SELECT memory_id FROM memory_embeddings WHERE memory_id = ?', [
      saved.id,
    ])
    assert.lengthOf(rows, 0)
  })

  test('K043-R6: memory_recall_max shapes — default 8, invalid falls back, over-cap clamps to 50, 0 disables', async ({
    assert,
  }) => {
    const recall = await app.container.make(MemoryRecallService)
    const store = await app.container.make(InstanceSettingStoreService)
    const setMax = async (value: Record<string, unknown>) => {
      await store.upsert('memory_recall_max', value, null)
    }

    assert.equal(await recall.recallMax(), 8)
    await setMax({ max: 'x' })
    assert.equal(await recall.recallMax(), 8)
    await setMax({ max: -3 })
    assert.equal(await recall.recallMax(), 8)
    await setMax({ max: 999 })
    assert.equal(await recall.recallMax(), 50)
    await setMax({ max: 3 })
    assert.equal(await recall.recallMax(), 3)
    await setMax({ max: 0 })
    assert.equal(await recall.recallMax(), 0)
  })

  test('prompt assembler renders the memory block and omits it when empty', async ({ assert }) => {
    const assembler = new PromptAssembler()
    const base = {
      assistantName: 'Agento',
      locale: 'en',
      timezone: 'UTC',
    }
    const withMemory = assembler.assemble({
      ...base,
      memories: [{ type: 'preference', content: 'Prefers oat milk' }],
    })
    assert.include(withMemory, 'Prefers oat milk')
    assert.include(withMemory, 'preference')

    const without = assembler.assemble({ ...base, memories: [] })
    assert.notInclude(without, 'Prefers oat milk')
  })
})
