import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, { encryptAiProviderKey } from '#contracts/ai_gateway'
import MemoryService from '#services/memory/memory_service'
import DeviceService from '#services/account/device_service'
import { FakeEmbeddingGateway } from '../../unit/memory/fake_embedding_gateway.ts'

type Cleanup = (callback: () => void | Promise<void>) => void

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Pending Tester', email, password: 'secret-password' })
}

async function setupEmbeddingModel(cleanup: Cleanup): Promise<void> {
  const provider = await AiProvider.create({
    name: 'Pending Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-pending-model',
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

test.group('Memory pending confirmation endpoints (K044)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('GET /memory carries the pending section; confirm endpoint confirms; foreign confirm/dismiss 404', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-pending-confirm@test.local')
    const stranger = await createUser('mem-pending-stranger@test.local')
    const memories = await app.container.make(MemoryService)
    const pending = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'The user has diabetes',
        sensitive: true,
        source: 'chat',
        confirmed: false,
      }
    )

    const page = await client
      .get('/memory')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    const pendingRows = page.inertiaProps.pendingMemories as Array<Record<string, unknown>>
    assert.deepEqual(
      pendingRows.map((memory) => memory.id),
      [pending.id]
    )
    const savedRows = page.inertiaProps.memories as Array<Record<string, unknown>>
    assert.lengthOf(savedRows, 0)

    const foreignConfirm = await client
      .patch(`/memory/pending/${pending.id}/confirm`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    foreignConfirm.assertStatus(404)

    const foreignDismiss = await client
      .delete(`/memory/pending/${pending.id}`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    foreignDismiss.assertStatus(404)

    const response = await client
      .patch(`/memory/pending/${pending.id}/confirm`)
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const stored = await memories.getForUser(user.id, pending.id)
    assert.isNotNull(stored.confirmedAt)
    assert.lengthOf(await memories.listPending(user.id), 0)
  })

  test('dismiss endpoint deletes the pending row; late dismiss after confirm keeps the memory', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('mem-pending-dismiss@test.local')
    const memories = await app.container.make(MemoryService)
    const pending = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'The user earns a high salary',
        sensitive: true,
        source: 'chat',
        confirmed: false,
      }
    )

    const dismiss = await client
      .delete(`/memory/pending/${pending.id}`)
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    dismiss.assertStatus(302)
    assert.lengthOf(await memories.listPending(user.id), 0)
    assert.lengthOf(await memories.listSaved(user.id), 0)

    // A late dismiss press on an already-confirmed memory is a no-op.
    const confirmed = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'The user has asthma',
        sensitive: true,
        source: 'chat',
        confirmed: false,
      }
    )
    await memories.confirmPending({ userId: user.id, via: 'dashboard' }, confirmed.id)
    const lateDismiss = await client
      .delete(`/memory/pending/${confirmed.id}`)
      .withSession(await authSessionFor(user))
      .header('referer', '/memory')
      .withCsrfToken()
      .redirects(0)
    lateDismiss.assertStatus(302)
    const kept = await memories.getForUser(user.id, confirmed.id)
    assert.isNotNull(kept.confirmedAt)
  })
})
