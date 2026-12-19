import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway from '#contracts/ai_gateway'
import DeviceService from '#services/account/device_service'
import MemoryImportService from '#services/memory/memory_import_service'
import { FakeImportGateway } from '../../unit/memory/fake_import_gateway.ts'

const SENTINEL = 'SENTINEL-PASTE-ONLY-9f3k2'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Memory Import Tester',
    email,
    password: 'secret-password',
  })
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function setupGateway(cleanup: Cleanup): Promise<FakeImportGateway> {
  const provider = await AiProvider.create({
    name: 'Import HTTP Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-import-model',
    capabilities: ['chat', 'embedding'],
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
  const gateway = new FakeImportGateway()
  gateway.modelId = model.id
  gateway.providerId = provider.id
  gateway.classificationText = JSON.stringify([
    { type: 'preference', content: 'Likes tea without sugar', sensitive: false },
    { type: 'fact', content: 'Lives in Cairo', sensitive: false },
    { type: 'commitment', content: 'Dentist appointment on Friday', sensitive: false },
    { type: 'person', content: 'Brother is named Omar', sensitive: false },
    { type: 'fact', content: 'Blood pressure is high', sensitive: true },
  ])
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return gateway
}

test.group('Memory import HTTP (K045)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('GET /memory/import renders the prompt step; guests redirect', async ({
    assert,
    client,
  }) => {
    const guest = await client.get('/memory/import').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')

    const user = await createUser('import-page@test.local')
    const page = await client
      .get('/memory/import')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('memory/import')
    assert.equal(page.inertiaProps.maxChars, 20000)
    assert.isNull(page.inertiaProps.import)
  })

  test('POST paste redirects to review; select saves exactly the picked items', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('import-flow@test.local')
    const session = await authSessionFor(user)

    const posted = await client
      .post('/memory/import')
      .withSession(session)
      .header('referer', '/memory/import')
      .form({ rawText: `other AI answer ${SENTINEL}` })
      .withCsrfToken()
      .redirects(0)
    posted.assertStatus(302)
    const location = posted.response.headers.location as string
    assert.include(location, '/memory/import/')

    // Review page shows candidates only — never the raw paste.
    const review = await client.get(location).withSession(session).withInertia()
    review.assertStatus(200)
    review.assertInertiaComponent('memory/import')
    const importProp = review.inertiaProps.import as {
      id: string
      candidates: Array<{ index: number; type: string; sensitive: boolean }>
    }
    assert.lengthOf(importProp.candidates, 5)
    assert.isTrue(importProp.candidates[4].sensitive)
    assert.notInclude(JSON.stringify(review.inertiaProps), SENTINEL)

    // PRG (K045 nit): confirm redirects to the memory list with a
    // success flash carrying the count — it does not render in place.
    const selected = await client
      .post(`/memory/import/${importProp.id}/select`)
      .withSession(session)
      .header('referer', location)
      .form({ indexes: [0, 1, 2, 3, 4] })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
    selected.assertStatus(302)
    assert.equal(selected.response.headers.location, '/memory')
    assert.equal(selected.flashMessage('success'), '5 items were saved to your memory.')

    const memories = await db.from('memories').where('user_id', user.id).select('source')
    assert.lengthOf(memories, 5)
    for (const memory of memories as Array<{ source: string }>) {
      assert.equal(memory.source, 'import')
    }
    const importRows = await db.from('memory_imports').where('user_id', user.id).select('*')
    assert.equal((importRows[0] as { saved_count: number }).saved_count, 5)
    assert.deepEqual((importRows[0] as { candidates: unknown }).candidates, [])
  })

  test('cancel wipes candidates, saves nothing, and returns to the paste step', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('import-cancel-http@test.local')
    const session = await authSessionFor(user)

    const posted = await client
      .post('/memory/import')
      .withSession(session)
      .header('referer', '/memory/import')
      .form({ rawText: 'paste' })
      .withCsrfToken()
      .redirects(0)
    const location = posted.response.headers.location as string
    const importId = location.split('/').pop() as string

    const cancelled = await client
      .delete(`/memory/import/${importId}`)
      .withSession(session)
      .header('referer', location)
      .withCsrfToken()
      .redirects(0)
    cancelled.assertStatus(302)
    assert.equal(cancelled.response.headers.location, '/memory/import')

    const row = await db.from('memory_imports').where('id', importId).first()
    assert.equal(row.status, 'cancelled')
    assert.deepEqual(row.candidates, [])
    const memories = await db.from('memories').where('user_id', user.id).select('id')
    assert.lengthOf(memories, 0)
  })

  test('foreign and expired import ids 404 on review and select', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupGateway(cleanup)
    const owner = await createUser('import-owner-http@test.local')
    const stranger = await createUser('import-stranger-http@test.local')
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(
      { userId: owner.id, via: 'dashboard' },
      'paste',
      'en'
    )

    const foreignReview = await client
      .get(`/memory/import/${created.id}`)
      .withSession(await authSessionFor(stranger))
      .withInertia()
      .redirects(0)
    foreignReview.assertStatus(404)

    const foreignSelect = await client
      .post(`/memory/import/${created.id}/select`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/memory/import')
      // Two indexes: a one-element form field parses back as a scalar,
      // not an array (the real UI posts JSON, which preserves arrays).
      .form({ indexes: [0, 1] })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
    assert.equal(
      foreignSelect.response.status,
      404,
      'location=' + String(foreignSelect.response.headers.location)
    )

    await db
      .from('memory_imports')
      .where('id', created.id)
      .update({
        expires_at: new Date(Date.now() - 3600_000).toISOString(),
      })
    const expiredReview = await client
      .get(`/memory/import/${created.id}`)
      .withSession(await authSessionFor(owner))
      .withInertia()
      .redirects(0)
    expiredReview.assertStatus(404)

    // K045-R5: a malformed (non-uuid) id never matches the select
    // route's uuid matcher — plain router 404, like its siblings.
    const malformed = await client
      .post('/memory/import/not-a-uuid/select')
      .withSession(await authSessionFor(owner))
      .header('referer', '/memory/import')
      .form({ indexes: [0, 1] })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
    malformed.assertStatus(404)
  })

  test('oversize paste is rejected by validation and classification failure redirects back clean without a row', async ({
    assert,
    cleanup,
    client,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('import-guard-http@test.local')
    const session = await authSessionFor(user)

    // Inertia validation failures redirect back (302) with the
    // localized error bag in the session — never a classification call.
    const oversize = await client
      .post('/memory/import')
      .withSession(session)
      .header('referer', '/memory/import')
      .form({ rawText: 'x'.repeat(20001) })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
    oversize.assertStatus(302)
    assert.lengthOf(gateway.generateInputs, 0)

    gateway.classificationText = 'not json at all'
    const failed = await client
      .post('/memory/import')
      .withSession(session)
      .header('referer', '/memory/import')
      .form({ rawText: 'paste' })
      .withCsrfToken()
      .redirects(0)
    failed.assertStatus(302)
    const rows = await db.from('memory_imports').where('user_id', user.id).select('id')
    assert.lengthOf(rows, 0)
  })
})
