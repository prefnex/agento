import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, { encryptAiProviderKey } from '#contracts/ai_gateway'
import MemoryService from '#services/memory/memory_service'
import ThemeService from '#services/appearance/theme_service'
import DeviceService from '#services/account/device_service'
import { FakeEmbeddingGateway } from '../../unit/memory/fake_embedding_gateway.ts'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Memory Dashboard Tester',
    email,
    password: 'secret-password',
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function setupEmbeddingModel(cleanup: Cleanup): Promise<void> {
  const provider = await AiProvider.create({
    name: 'Dashboard Fake Provider',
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
}

test.group('Memory dashboard (K043)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('GET /memory lists owner memories with type filter, search, source and date; guests redirect', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-dash-list@test.local')
    const memories = await app.container.make(MemoryService)
    const preference = await memories.create(actorFor(user), {
      type: 'preference',
      content: 'Prefers oat milk in coffee',
      source: 'dashboard',
    })
    const person = await memories.create(actorFor(user), {
      type: 'person',
      content: 'Khaled is the user brother and lives in Giza',
      source: 'chat',
    })

    const guest = await client.get('/memory').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')

    const page = await client
      .get('/memory')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('memory/index')
    assert.equal(page.inertiaProps.autoMemory, true)
    const all = page.inertiaProps.memories as Array<Record<string, unknown>>
    assert.deepEqual(all.map((memory) => memory.id).sort(), [preference.id, person.id].sort())
    const prefRow = all.find((memory) => memory.id === preference.id)
    assert.equal(prefRow?.type, 'preference')
    assert.equal(prefRow?.source, 'dashboard')
    assert.isString(prefRow?.createdAt)

    const typed = await client
      .get('/memory?type=person')
      .withSession(await authSessionFor(user))
      .withInertia()
    const typedRows = typed.inertiaProps.memories as Array<Record<string, unknown>>
    assert.deepEqual(
      typedRows.map((memory) => memory.id),
      [person.id]
    )
    assert.equal(typed.inertiaProps.selectedType, 'person')

    const searched = await client
      .get('/memory?q=oat')
      .withSession(await authSessionFor(user))
      .withInertia()
    const searchedRows = searched.inertiaProps.memories as Array<Record<string, unknown>>
    assert.deepEqual(
      searchedRows.map((memory) => memory.id),
      [preference.id]
    )
    assert.equal(searched.inertiaProps.search, 'oat')
  })

  test('edit replaces content in place; foreign edit/delete 404', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-dash-edit@test.local')
    const stranger = await createUser('mem-dash-stranger@test.local')
    const memories = await app.container.make(MemoryService)
    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Old kayak plan',
      source: 'dashboard',
    })

    const foreignPatch = await client
      .patch(`/memory/${saved.id}`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/memory')
      .form({ content: 'tampered' })
      .withCsrfToken()
      .redirects(0)
    foreignPatch.assertStatus(404)

    const foreignDelete = await client
      .delete(`/memory/${saved.id}`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    foreignDelete.assertStatus(404)

    const response = await client
      .patch(`/memory/${saved.id}`)
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .form({ content: 'New canoe plan' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/memory')

    const stored = await memories.getForUser(user.id, saved.id)
    assert.equal(stored.content, 'New canoe plan')
  })

  test('delete removes the memory and its embedding row', async ({ assert, cleanup, client }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-dash-delete@test.local')
    const memories = await app.container.make(MemoryService)
    const saved = await memories.create(actorFor(user), {
      type: 'fact',
      content: 'Forgettable ferry timetable',
      source: 'dashboard',
    })

    const before: unknown = await db
      .connection()
      .rawQuery('SELECT memory_id FROM memory_embeddings WHERE memory_id = ?', [saved.id])
    const beforeRows: unknown = Array.isArray(before)
      ? before
      : before && typeof before === 'object' && 'rows' in before
        ? before.rows
        : []
    assert.lengthOf(beforeRows as unknown[], 1)

    const response = await client
      .delete(`/memory/${saved.id}`)
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const after: unknown = await db
      .connection()
      .rawQuery('SELECT memory_id FROM memory_embeddings WHERE memory_id = ?', [saved.id])
    const afterRows: unknown = Array.isArray(after)
      ? after
      : after && typeof after === 'object' && 'rows' in after
        ? after.rows
        : []
    assert.lengthOf(afterRows as unknown[], 0)
    assert.deepEqual(await memories.listSaved(user.id), [])
  })

  test('the auto-save switch flips the one auto_memory preference both ways', async ({
    assert,
    client,
  }) => {
    const user = await createUser('mem-dash-switch@test.local')
    const theme = await app.container.make(ThemeService)
    assert.equal(await theme.isAutoMemoryEnabled(user.id), true)

    const off = await client
      .patch('/memory/auto-memory')
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .form({ autoMemory: false })
      .withCsrfToken()
      .redirects(0)
    off.assertStatus(302)
    assert.equal(await theme.isAutoMemoryEnabled(user.id), false)

    const page = await client
      .get('/memory')
      .withSession(await authSessionFor(user))
      .withInertia()
    assert.equal(page.inertiaProps.autoMemory, false)

    const on = await client
      .patch('/memory/auto-memory')
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .form({ autoMemory: true })
      .withCsrfToken()
      .redirects(0)
    on.assertStatus(302)
    assert.equal(await theme.isAutoMemoryEnabled(user.id), true)
  })
})
