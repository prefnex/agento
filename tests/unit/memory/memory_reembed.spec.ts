import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, { encryptAiProviderKey } from '#contracts/ai_gateway'
import VectorStore from '#contracts/vector_store'
import ActivityLog from '#models/activity_log'
import MemoryService from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import EmbeddingService from '#services/memory/embedding_service'
import ReembedService from '#services/memory/reembed_service'
import EmbeddingDriftService, { reembedJobId } from '#services/memory/embedding_drift_service'
import type { Actor } from '#services/actor'
import { reembedJob } from '#jobs/memory/reembed_job'
import { sweepEmbeddingDriftJob } from '#jobs/maintenance/sweep_embedding_drift_job'
import { FakeEmbeddingGateway } from './fake_embedding_gateway.ts'

const MODEL_A_KEY = 'fake-embedding-model-a'
const MODEL_B_KEY = 'fake-embedding-model-b'

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Reembed Tester', email, password: 'secret-password' })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

/**
 * Two enabled 1024-wide embedding models on one provider; A wins
 * resolution (higher priority) and the fake gateway serves A.
 * Switching = flip priority + serving model, so the catalog resolver
 * genuinely returns B afterwards.
 */
async function setupTwoModels(
  cleanup: (callback: () => void | Promise<void>) => void,
  options: { modelBKey?: string } = {}
): Promise<{ gateway: FakeEmbeddingGateway; modelA: AiModel; modelB: AiModel }> {
  const provider = await AiProvider.create({
    name: 'Reembed Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const createModel = (modelKey: string, priority: number) =>
    AiModel.create({
      providerId: provider.id,
      modelKey,
      capabilities: ['embedding'],
      priceTier: '1',
      priority,
      costInputPerMtok: '1',
      costOutputPerMtok: '1',
      costCachePerMtok: null,
      costPerMinute: null,
      embeddingDims: 1024,
      enabled: true,
      missingSince: null,
    })
  const modelA = await createModel(MODEL_A_KEY, 10)
  const modelB = await createModel(options.modelBKey ?? MODEL_B_KEY, 0)
  const gateway = new FakeEmbeddingGateway()
  gateway.modelId = modelA.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return { gateway, modelA, modelB }
}

async function switchToModelB(gateway: FakeEmbeddingGateway, modelB: AiModel): Promise<void> {
  modelB.priority = 20
  await modelB.save()
  gateway.modelId = modelB.id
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

async function embeddingModelsFor(userId: string): Promise<string[]> {
  const rows = await rawRows(
    'SELECT model FROM memory_embeddings WHERE user_id = ? ORDER BY memory_id',
    [userId]
  )
  return rows.map((row) => String(row.model))
}

async function reembedActivity(userId: string): Promise<ActivityLog | undefined> {
  return (
    (await ActivityLog.query()
      .where('user_id', userId)
      .where('action', 'memory.reembedded')
      .orderBy('occurred_at', 'desc')
      .first()) ?? undefined
  )
}

async function queuedReembedJobs() {
  const queue = await app.container.make('queue')
  const jobs = await queue
    .getQueue('background')
    .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'active'])
  return jobs.filter((job) => job.name === 'memory.reembed')
}

async function queuedJobById(jobId: string) {
  const queue = await app.container.make('queue')
  return queue.getQueue('background').getJob(jobId)
}

test.group('Embedding model switch re-embed (K061)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    try {
      const queue = await app.container.make('queue')
      await queue.getQueue('background').obliterate({ force: true })
      await queue.getQueue('maintenance').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC1/AC4: sweep enqueues only the drifted user; job migrates every memory (incl. pending) to model B, aligned user untouched', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const drifted = await createUser('reembed-drifted@test.local')
    const aligned = await createUser('reembed-aligned@test.local')

    // Under model A: the drifted user (one memory still pending).
    const first = await memories.create(actorFor(drifted), {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })
    await memories.create(actorFor(drifted), {
      type: 'fact',
      content: 'The user drinks mint tea every morning at breakfast',
      source: 'dashboard',
    })
    const pending = await memories.create(actorFor(drifted), {
      type: 'fact',
      content: 'The user keeps a pending note about train timetables',
      source: 'dashboard',
      confirmed: false,
    })
    assert.deepEqual(await embeddingModelsFor(drifted.id), [MODEL_A_KEY, MODEL_A_KEY, MODEL_A_KEY])

    // Admin switch: B becomes the resolved candidate; the aligned
    // user's memories are created under B.
    await switchToModelB(gateway, modelB)
    const alignedContent = 'The aligned user already lives under the new model'
    await memories.create(actorFor(aligned), {
      type: 'fact',
      content: alignedContent,
      source: 'dashboard',
    })
    const alignedRowBefore = await rawRows(
      'SELECT model, embedding::text AS vector_text FROM memory_embeddings WHERE user_id = ?',
      [aligned.id]
    )

    await sweepEmbeddingDriftJob.handle({}, { version: 1 })

    const jobId = reembedJobId(drifted.id, MODEL_B_KEY)
    assert.isNotNull(await queuedJobById(jobId), 'drifted user must be enqueued')
    assert.isUndefined(
      await queuedJobById(reembedJobId(aligned.id, MODEL_B_KEY)),
      'aligned user must not be enqueued'
    )
    assert.lengthOf(await queuedReembedJobs(), 1)

    // A second sweep dedupes on the same BullMQ jobId.
    await sweepEmbeddingDriftJob.handle({}, { version: 1 })
    assert.lengthOf(await queuedReembedJobs(), 1)

    gateway.embedCalls = 0
    const embedTextsBeforeJob = gateway.embedTexts.length
    await reembedJob.handle({ userId: drifted.id }, { version: 1 })
    assert.equal(gateway.embedCalls, 1, 'one chunk embeds in a single gateway call')
    // R6: the job never sent the aligned user's content to the gateway…
    const textsDuringJob = gateway.embedTexts.slice(embedTextsBeforeJob)
    assert.notInclude(textsDuringJob, alignedContent)
    assert.isFalse(
      textsDuringJob.some((text) => text.includes('aligned user already lives')),
      'no aligned-user content may appear in any embed call during the job'
    )
    // …and never touched the aligned user's embedding row.
    const alignedRowAfter = await rawRows(
      'SELECT model, embedding::text AS vector_text FROM memory_embeddings WHERE user_id = ?',
      [aligned.id]
    )
    assert.deepEqual(alignedRowAfter, alignedRowBefore)

    assert.deepEqual(await embeddingModelsFor(drifted.id), [MODEL_B_KEY, MODEL_B_KEY, MODEL_B_KEY])
    assert.deepEqual(await embeddingModelsFor(aligned.id), [MODEL_B_KEY])

    const activity = await reembedActivity(drifted.id)
    assert.isDefined(activity)
    assert.equal(activity!.result, 'success')
    assert.deepInclude(activity!.params, { total: 3, done: 3, failed: 0 })
    assert.isUndefined(await reembedActivity(aligned.id))

    // Semantic recall works under the new model after migration.
    const recall = await app.container.make(MemoryRecallService)
    const hits = await recall.recall(
      drifted.id,
      'Which foods must the user avoid because of an allergy?',
      // Fewer than there are, so they are searched and not all given back.
      { limit: 1 }
    )
    assert.isTrue(hits.length >= 1)
    assert.equal(hits[0].id, first.id)
    assert.notEqual(hits[0].id, pending.id)
  })

  test('AC2: mid-transition keyword recall finds the still-unmigrated memory', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-transition@test.local')

    const migrated = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The user collects vintage stamps from Norway',
      source: 'dashboard',
    })
    const unmigrated = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The quokka photography excursion leaves at dawn',
      source: 'dashboard',
    })

    await switchToModelB(gateway, modelB)
    const recall = await app.container.make(MemoryRecallService)

    // Nothing migrated yet: semantic search filters to model B, so
    // only the keyword half can surface the quokka memory.
    let hits = await recall.recall(user.id, 'quokka photography excursion dawn', { limit: 1 })
    assert.isTrue(
      hits.some((hit) => hit.id === unmigrated.id),
      'keyword recall must find the unmigrated memory at transition start'
    )

    // Simulate mid-job: the stamps memory is re-embedded under B,
    // the quokka memory still carries its model-A vector.
    const embeddingService = await app.container.make(EmbeddingService)
    const vectorStore = await app.container.make(VectorStore)
    const embedded = await embeddingService.embedText(user.id, migrated.content)
    assert.equal(embedded.model, MODEL_B_KEY)
    await vectorStore.store({
      table: 'memory_embeddings',
      recordId: migrated.id,
      ownerId: user.id,
      model: embedded.model,
      vector: embedded.vector,
    })
    const modelsMidTransition = await embeddingModelsFor(user.id)
    assert.deepEqual(modelsMidTransition.sort(), [MODEL_A_KEY, MODEL_B_KEY])

    // One more than the limit, so they are searched and not all given back.
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The user drinks mint tea in the evening',
      source: 'dashboard',
    })
    hits = await recall.recall(user.id, 'quokka photography excursion dawn', { limit: 2 })
    assert.isTrue(
      hits.some((hit) => hit.id === unmigrated.id),
      'keyword recall must keep finding the unmigrated memory mid-transition'
    )
  })

  test('AC3: per-memory embed failure keeps the old vector, counts it, and does not abort the job', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-partial-failure@test.local')

    const good = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'The user waters the balcony basil every Sunday',
      source: 'dashboard',
    })
    const badContent = 'The user collects brass telescopes from flea markets'
    const bad = await memories.create(actorFor(user), {
      type: 'fact',
      content: badContent,
      source: 'dashboard',
    })

    await switchToModelB(gateway, modelB)
    gateway.rejectTexts = [badContent]

    const service = await app.container.make(ReembedService)
    const counts = await service.reembedUser(user.id)
    assert.deepEqual(counts, { total: 2, done: 1, failed: 1 })

    const rows = await rawRows(
      'SELECT memory_id, model FROM memory_embeddings WHERE user_id = ? ORDER BY memory_id',
      [user.id]
    )
    const modelByMemory = new Map(rows.map((row) => [String(row.memory_id), String(row.model)]))
    assert.equal(modelByMemory.get(good.id), MODEL_B_KEY)
    assert.equal(modelByMemory.get(bad.id), MODEL_A_KEY, 'failed memory keeps its old vector')

    const activity = await reembedActivity(user.id)
    assert.isDefined(activity)
    assert.equal(activity!.result, 'failed')
    assert.deepInclude(activity!.params, { total: 2, done: 1, failed: 1 })
  })

  test('AC4: sweep is a no-op when stored models match the candidate; both jobs are registered', async ({
    assert,
    cleanup,
  }) => {
    await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-aligned-only@test.local')
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Everything already matches the resolved model',
      source: 'dashboard',
    })

    const queue = await app.container.make('queue')
    assert.isDefined(queue.getDefinition('memory.reembed'))
    assert.isDefined(queue.getDefinition('maintenance.sweepEmbeddingDrift'))

    await sweepEmbeddingDriftJob.handle({}, { version: 1 })
    assert.lengthOf(await queuedReembedJobs(), 0)
    assert.deepEqual(await embeddingModelsFor(user.id), [MODEL_A_KEY])
  })

  test('sweep no-ops when no embedding model is eligible', async ({ assert, cleanup }) => {
    const { modelA, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-no-model@test.local')
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Stored under a model that is about to disappear',
      source: 'dashboard',
    })

    for (const model of [modelA, modelB]) {
      model.enabled = false
      await model.save()
    }

    await sweepEmbeddingDriftJob.handle({}, { version: 1 })
    assert.lengthOf(await queuedReembedJobs(), 0)
    assert.deepEqual(await embeddingModelsFor(user.id), [MODEL_A_KEY])
  })

  test('Q1/R2: a chunk where batch and every fallback fail throws at job level and records the failure activity', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-all-fail@test.local')
    const first = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'First memory the gateway will reject outright',
      source: 'dashboard',
    })
    const second = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Second memory the gateway will reject outright',
      source: 'dashboard',
    })

    await switchToModelB(gateway, modelB)
    gateway.rejectTexts = [first.content, second.content]

    let thrown: unknown = null
    try {
      await reembedJob.handle({ userId: user.id }, { version: 1 })
    } catch (error) {
      thrown = error
    }
    assert.isNotNull(thrown, 'all-fail chunk must throw for BullMQ bounded retries')

    assert.deepEqual(await embeddingModelsFor(user.id), [MODEL_A_KEY, MODEL_A_KEY])

    const activity = await reembedActivity(user.id)
    assert.isDefined(activity)
    assert.equal(activity!.result, 'failed')
    assert.deepInclude(activity!.params, { total: 2, done: 0, failed: 2 })
  })

  test('Q2: a memory saved unembedded enqueues on the next sweep once a model appears and gets embedded', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelA, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-unembedded@test.local')

    for (const model of [modelA, modelB]) {
      model.enabled = false
      await model.save()
    }
    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Saved while no embedding model was eligible at all',
      source: 'dashboard',
    })
    assert.deepEqual(await embeddingModelsFor(user.id), [], 'memory starts unembedded')

    await switchToModelB(gateway, modelB)
    modelB.enabled = true
    await modelB.save()

    const drift = await app.container.make(EmbeddingDriftService)
    const swept = await drift.sweep()
    assert.deepInclude(swept.enqueuedUserIds, user.id)
    assert.isNotNull(await queuedJobById(reembedJobId(user.id, MODEL_B_KEY)))

    await reembedJob.handle({ userId: user.id }, { version: 1 })
    const rows = await rawRows('SELECT model FROM memory_embeddings WHERE memory_id = ?', [
      saved.id,
    ])
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].model, MODEL_B_KEY)
  })

  test('R3: sweep survives provider-verbatim model keys containing colons', async ({
    assert,
    cleanup,
  }) => {
    const colonKey = 'nomic-embed-text:latest'
    const { gateway, modelB } = await setupTwoModels(cleanup, { modelBKey: colonKey })
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-colon-key@test.local')
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Embedded under A before the colon-keyed model wins',
      source: 'dashboard',
    })

    await switchToModelB(gateway, modelB)

    const jobId = reembedJobId(user.id, colonKey)
    assert.isFalse(jobId.includes(':'), 'jobId must contain no colons')
    assert.isFalse(jobId.includes('nomic'), 'jobId must not embed the verbatim model key')
    assert.match(jobId, new RegExp(`^reembed-${user.id}-[0-9a-f]{12}$`))

    const drift = await app.container.make(EmbeddingDriftService)
    const swept = await drift.sweep()
    assert.deepEqual(swept.enqueuedUserIds, [user.id])
    assert.isNotNull(await queuedJobById(jobId))
  })

  test('R1: a completed job does not burn the jobId — the next sweep re-enqueues the user', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, modelB } = await setupTwoModels(cleanup)
    const memories = await app.container.make(MemoryService)
    const user = await createUser('reembed-burned-jobid@test.local')
    await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Embedded under A; migrates cleanly under B',
      source: 'dashboard',
    })
    const badContent = 'Embedded under A; the gateway rejects it under B'
    await memories.create(actorFor(user), {
      type: 'fact',
      content: badContent,
      source: 'dashboard',
    })
    await switchToModelB(gateway, modelB)
    // The job completes with one per-memory failure, so drift remains
    // for the rejected memory — exactly the case R1 must recover.
    gateway.rejectTexts = [badContent]

    const drift = await app.container.make(EmbeddingDriftService)
    const first = await drift.sweep()
    assert.deepEqual(first.enqueuedUserIds, [user.id])

    // Still waiting: dedupe holds, nothing new enqueued.
    const second = await drift.sweep()
    assert.deepEqual(second.enqueuedUserIds, [])

    // Run a real worker until the job completes (removeOnComplete
    // drops its hash), then stop it so no later test is affected.
    const queue = await app.container.make('queue')
    const background = queue.getQueue('background')
    const jobId = reembedJobId(user.id, MODEL_B_KEY)
    queue.startWorkers(['background'])
    try {
      const deadline = Date.now() + 15_000
      for (;;) {
        const job = await background.getJob(jobId)
        if (!job || (await job.getState()) === 'completed') {
          break
        }
        if (Date.now() > deadline) {
          throw new Error('re-embed job did not complete in time')
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    } finally {
      await queue.stopWorkers()
    }

    // The rejected memory kept its model-A row, so drift persists —
    // and the completed job must not have burned the jobId.
    const modelsAfterWorkerRun = await embeddingModelsFor(user.id)
    assert.deepEqual(modelsAfterWorkerRun.sort(), [MODEL_A_KEY, MODEL_B_KEY])
    gateway.rejectTexts = []
    const third = await drift.sweep()
    assert.deepEqual(third.enqueuedUserIds, [user.id])
    assert.lengthOf(await queuedReembedJobs(), 1)
  })
})
