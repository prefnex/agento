import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApiResponse } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import limiter from '@adonisjs/limiter/services/main'
import testUtils from '@adonisjs/core/services/test_utils'
import AiGateway from '#contracts/ai_gateway'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import InstanceSetting from '#models/instance_setting'
import Memory from '#models/memory'
import Message from '#models/message'
import User from '#models/user'
import VaultFile from '#models/vault_file'
import DeviceService from '#services/account/device_service'
import type { Actor } from '#services/actor'
import ConversationService from '#services/conversations/conversation_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import MemoryService from '#services/memory/memory_service'
import VaultService, {
  VAULT_MANAGED_QUOTA_SETTING_KEY,
  VAULT_MAX_FILE_SIZE_SETTING_KEY,
} from '#services/vault/vault_service'
import { api, apiSignIn } from '#tests/helpers/api'
import { FakeImportGateway } from '../../unit/memory/fake_import_gateway.ts'

const V1 = '/api/v1'
const MISSING = '01890000-0000-7000-8000-000000000000'
const ARABIC_NAME = 'تقرير "٢٠٢٦".pdf'

async function signedIn(email: string) {
  const user = await User.create({
    fullName: 'App User',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    locale: 'en',
  })
  const { token } = await apiSignIn(user)
  const actor: Actor = { userId: user.id, via: 'app' }
  return { user, token, actor }
}

async function siteSession(user: User) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function fakeAi(cleanup: (callback: () => void) => void): Promise<FakeImportGateway> {
  const provider = await AiProvider.create({
    name: 'API Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-api-model',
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
  ])
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return gateway
}

/** Every file under a folder, so a test can see that nothing was stored. */
function storedFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
}

/** What a successful answer carries. */
async function dataOf(answer: Promise<ApiResponse>) {
  const response = await answer
  return response.body().data
}

async function until(condition: () => boolean) {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test.group('API memory, forgetting and vault (K100)', (group) => {
  let root = ''
  group.each.setup(() => {
    const before = process.env.VAULT_STORAGE_DIR
    root = mkdtempSync(join(tmpdir(), 'vault-k100-'))
    process.env.VAULT_STORAGE_DIR = root
    return () => {
      if (before === undefined) delete process.env.VAULT_STORAGE_DIR
      else process.env.VAULT_STORAGE_DIR = before
      rmSync(root, { recursive: true, force: true })
    }
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(() => limiter.clear())

  test('a corrected memory is what the assistant recalls, and imports are reviewed first', async ({
    assert,
    client,
    cleanup,
  }) => {
    await fakeAi(cleanup)
    const { user, token, actor } = await signedIn('api-memory@test.local')
    const memories = await app.container.make(MemoryService)
    const saved = await memories.create(actor, {
      type: 'fact',
      content: 'Lives in Alexandria',
      source: 'dashboard',
    })
    const [kept, dropped] = await Promise.all(
      ['Takes insulin', 'Has asthma'].map((content) =>
        memories.create(actor, {
          type: 'fact',
          content,
          sensitive: true,
          source: 'chat',
          confirmed: false,
        })
      )
    )

    const corrected = await api(client, 'patch', `${V1}/memories/${saved.id}`, {
      token,
      json: { content: 'Lives in Aswan' },
    })
    assert.equal(corrected.body().data.content, 'Lives in Aswan')
    const recall = await app.container.make(MemoryRecallService)
    const recalled = JSON.stringify(await recall.recall(user.id, 'Lives in Aswan'))
    assert.include(recalled, 'Lives in Aswan')
    assert.notInclude(recalled, 'Alexandria')

    const pending = `${V1}/memories/pending`
    const confirm = await api(client, 'patch', `${pending}/${kept.id}/confirm`, { token })
    confirm.assertStatus(204)
    const dismiss = await api(client, 'delete', `${pending}/${dropped.id}`, { token })
    dismiss.assertStatus(204)
    const auto = await api(client, 'patch', `${V1}/memories/auto`, {
      token,
      json: { autoMemory: false },
    })
    auto.assertStatus(204)

    const imported = await api(client, 'post', `${V1}/memory-imports`, {
      token,
      json: { rawText: 'What the other assistant knows about me' },
    })
    imported.assertStatus(201)
    const { id, candidates } = imported.body().data
    assert.lengthOf(candidates, 2)
    assert.isEmpty(await Memory.query().where('source', 'import'))
    const shown = await api(client, 'get', `${V1}/memory-imports/${id}`, { token })
    assert.deepEqual(shown.body().data.candidates, candidates)
    const selected = await api(client, 'post', `${V1}/memory-imports/${id}/select`, {
      token,
      json: { indexes: [1] },
    })
    assert.equal(selected.body().data.savedCount, 1)
    const second = await api(client, 'post', `${V1}/memory-imports`, {
      token,
      json: { rawText: 'Once more' },
    })
    const cancelled = await api(client, 'delete', `${V1}/memory-imports/${second.body().data.id}`, {
      token,
    })
    cancelled.assertStatus(204)

    const removed = await api(client, 'delete', `${V1}/memories/${kept.id}`, { token })
    removed.assertStatus(204)
    const screen = await dataOf(api(client, 'get', `${V1}/memories`, { token }))
    assert.sameMembers(
      screen.memories.map((memory: { content: string }) => memory.content),
      ['Lives in Aswan', 'Lives in Cairo']
    )
    assert.isEmpty(screen.pending)
    assert.isFalse(screen.autoMemory)
    const searched = await api(client, 'get', `${V1}/memories?type=fact&q=Aswan`, { token })
    assert.lengthOf(searched.body().data.memories, 1)
  })

  test('forgetting shows what goes first, and takes what came from it on the confirm', async ({
    assert,
    client,
  }) => {
    const { user, token, actor } = await signedIn('api-forget@test.local')
    const conversations = await app.container.make(ConversationService)
    const { id: conversationId } = await conversations.getOrProvisionMain(user.id)
    const message = await Message.create({
      conversationId,
      userId: user.id,
      role: 'user',
      content: 'My sister is called Mona',
      inputType: 'text',
      channel: 'app',
    })
    const memories = await app.container.make(MemoryService)
    const derived = await memories.create(actor, {
      type: 'person',
      content: 'Sister is called Mona',
      source: 'chat',
      sourceMessageId: message.id,
    })

    const sibling = await memories.create(actor, {
      type: 'fact',
      content: 'Mona lives in Aswan',
      source: 'chat',
      sourceMessageId: message.id,
    })
    const screen = await dataOf(api(client, 'get', `${V1}/memories`, { token }))
    const together = screen.derived.find(
      (entry: { memoryId: string }) => entry.memoryId === derived.id
    )
    assert.deepEqual(
      together.memories.map((memory: { id: string }) => memory.id),
      [sibling.id]
    )
    await memories.delete(actor, sibling.id)

    const start = () =>
      api(client, 'post', `${V1}/erasures`, {
        token,
        json: { scope: 'conversation', conversationId },
      })
    const cancelled = await dataOf(start())
    assert.includeMembers(
      cancelled.preview.items.map((item: { id: string }) => item.id),
      [derived.id]
    )
    const cancel = await api(client, 'post', `${V1}/erasures/${cancelled.id}/cancel`, { token })
    cancel.assertStatus(204)
    assert.isNotNull(await Memory.find(derived.id))

    const { id } = await dataOf(start())
    const shown = await api(client, 'get', `${V1}/erasures/${id}`, { token })
    assert.equal(shown.body().data.preview.counts.memories, 1)
    assert.isNotNull(await Memory.find(derived.id))
    const confirmed = await api(client, 'post', `${V1}/erasures/${id}/confirm`, { token })
    assert.equal(confirmed.body().data.counts.memories, 1)
    assert.isNull(await Memory.find(derived.id))
    assert.isNull(await Message.find(message.id))
    const late = await api(client, 'post', `${V1}/erasures/${id}/cancel`, { token })
    assert.equal(late.body().errors[0].code, 'INVALID_ERASURE_REQUEST')
  })

  test('erasing everything needs the word and a confirmed identity', async ({ assert, client }) => {
    const { token, actor } = await signedIn('api-everything@test.local')
    const memories = await app.container.make(MemoryService)
    const memory = await memories.create(actor, {
      type: 'fact',
      content: 'Something',
      source: 'dashboard',
    })
    const i18n = await app.container.make('i18n')
    const word = i18n.locale('en').t('settings.privacy.erase.word')
    const start = (confirmationWord: string) =>
      api(client, 'post', `${V1}/erasures`, {
        token,
        headers: { 'accept-language': 'en' },
        json: { scope: 'everything', confirmationWord },
      })

    const wrong = await start('nope')
    assert.equal(wrong.body().errors[0].code, 'INVALID_ERASE_CONFIRMATION')
    const stale = await start(word)
    stale.assertStatus(423)
    assert.equal(stale.body().errors[0].code, 'REAUTH_REQUIRED')

    const reauth = await api(client, 'post', `${V1}/auth/reauth`, {
      token,
      json: { password: 'secret-password' },
    })
    assert.isBelow(reauth.status(), 300)
    const { id } = await dataOf(start(word))
    assert.isNotNull(await Memory.find(memory.id))
    const confirmed = await api(client, 'post', `${V1}/erasures/${id}/confirm`, { token })
    confirmed.assertStatus(200)
    assert.isNull(await Memory.find(memory.id))
  })

  test('a file is the same bytes and name in the app and on the site', async ({
    assert,
    client,
  }) => {
    const { user, token } = await signedIn('api-files@test.local')
    const contents = Buffer.from(Array.from({ length: 200_000 }, (_, index) => index % 251))
    const folder = await api(client, 'post', `${V1}/vault/folders`, {
      token,
      json: { name: 'أوراق' },
    })
    const folderId = folder.body().data.id
    const uploaded = await api(client, 'post', `${V1}/vault/files`, {
      token,
      file: { contents, name: 'report.pdf', type: 'application/pdf' },
      fields: { folderId },
    })
    uploaded.assertStatus(201)
    const { id } = uploaded.body().data
    assert.equal(uploaded.body().data.mimeType, 'application/pdf')
    const renamed = await api(client, 'patch', `${V1}/vault/files/${id}`, {
      token,
      json: { name: ARABIC_NAME },
    })
    renamed.assertStatus(204)

    const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
    const bytes = (path: string) => client.get(path).redirects(0)
    const fromApp = await bytes(`${V1}/vault/files/${id}/download`).header(
      'Authorization',
      `Bearer ${token}`
    )
    const fromSite = await bytes(`/vault/files/${id}/download`).withSession(await siteSession(user))
    fromApp.assertStatus(200)
    fromSite.assertStatus(200)
    assert.equal(hash(fromApp.body()), hash(contents))
    assert.equal(hash(fromSite.body()), hash(contents))
    const disposition = fromApp.header('content-disposition')
    assert.equal(disposition, fromSite.header('content-disposition'))
    assert.include(disposition, `filename*=UTF-8''${encodeURIComponent(ARABIC_NAME)}`)
    const notImage = await api(client, 'get', `${V1}/vault/files/${id}/preview`, { token })
    notImage.assertStatus(404)

    const screen = (query = '') => dataOf(api(client, 'get', `${V1}/vault${query}`, { token }))
    const inFolder = await screen(`?folderId=${folderId}`)
    assert.equal(inFolder.files[0].name, ARABIC_NAME)
    for (const [method, path, json] of [
      ['post', `files/${id}/move`, { folderId: null }],
      ['patch', `folders/${folderId}`, { name: 'Papers' }],
      ['delete', `folders/${folderId}`, undefined],
      ['patch', 'deep-search', { enabled: true }],
      ['delete', `files/${id}`, undefined],
    ] as const) {
      const done = await api(client, method, `${V1}/vault/${path}`, { token, json })
      done.assertStatus(204)
    }
    const [live, trash] = [await screen(), await screen('?view=trash')]
    assert.isEmpty(live.files)
    assert.lengthOf(trash.files, 1)
    const restored = await api(client, 'post', `${V1}/vault/files/${id}/restore`, { token })
    restored.assertStatus(204)
    const retried = await api(client, 'post', `${V1}/vault/files/${id}/understand-retry`, { token })
    retried.assertStatus(202)
    const after = await screen()
    assert.lengthOf(after.files, 1)
    assert.isEmpty(after.folders)
    assert.isTrue(after.deepFileSearch)
  })

  test('a file over the limit or the quota is refused and not stored', async ({
    assert,
    client,
  }) => {
    const { token } = await signedIn('api-limits@test.local')
    const upload = () =>
      api(client, 'post', `${V1}/vault/files`, {
        token,
        file: { contents: Buffer.alloc(2048, 1), name: 'big.txt', type: 'text/plain' },
      })
    const vault = await app.container.make(VaultService)

    await InstanceSetting.create({ key: VAULT_MAX_FILE_SIZE_SETTING_KEY, value: { bytes: 1024 } })
    assert.equal(await vault.maxFileSizeBytes(), 1024)
    const tooLarge = await upload()
    tooLarge.assertStatus(413)
    assert.equal(tooLarge.body().errors[0].code, 'VAULT_FILE_TOO_LARGE')

    await InstanceSetting.query().where('key', VAULT_MAX_FILE_SIZE_SETTING_KEY).delete()
    await InstanceSetting.create({ key: VAULT_MANAGED_QUOTA_SETTING_KEY, value: { bytes: 1024 } })
    const full = await upload()
    full.assertStatus(413)
    assert.equal(full.body().errors[0].code, 'VAULT_QUOTA_EXCEEDED')

    assert.isEmpty(storedFiles(root))
    assert.isEmpty(await VaultFile.all())
  })

  test('a download of everything that is cut off leaves no archive behind', async ({
    assert,
    client,
  }) => {
    const { user, token, actor } = await signedIn('api-archive@test.local')
    const vault = await app.container.make(VaultService)
    const contents = Buffer.from(
      Array.from({ length: 8_000_000 }, () => Math.floor(Math.random() * 256))
    )
    await vault.upload(actor, {
      name: 'large.bin',
      mimeType: 'application/octet-stream',
      declaredSizeBytes: contents.length,
      source: (async function* () {
        yield contents
      })(),
    })

    const prepared = await api(client, 'post', `${V1}/vault/download-all`, { token })
    prepared.assertStatus(202)
    const path = `${V1}/vault/download-all/${prepared.body().data.token}`
    const status = async () => {
      const { status: now } = await dataOf(api(client, 'get', `${path}/status`, { token }))
      return now
    }
    assert.equal(await status(), 'pending')
    const archiveKey = createHash('sha256').update(prepared.body().data.token).digest('hex')
    await vault.buildDownloadAll(user.id, archiveKey)
    assert.equal(await status(), 'ready')
    const archive = app.makePath('storage', 'vault-downloads', `${archiveKey}.zip`)
    assert.isTrue(existsSync(archive))

    await new Promise<void>((resolve, reject) => {
      const download = httpRequest(
        {
          host: process.env.HOST,
          port: process.env.PORT,
          path,
          headers: { authorization: `Bearer ${token}` },
        },
        (response) => {
          response.once('data', () => {
            response.destroy()
            resolve()
          })
        }
      )
      download.once('error', reject)
      download.end()
    })
    await until(() => !existsSync(archive))
    assert.isFalse(existsSync(archive))
    const again = await api(client, 'get', path, { token })
    assert.equal(again.body().errors[0].code, 'VAULT_FILE_NOT_FOUND')
  })

  test("another user's data is not found, and bad input is named", async ({
    assert,
    client,
    cleanup,
  }) => {
    await fakeAi(cleanup)
    const owner = await signedIn('api-owner@test.local')
    const stranger = await signedIn('api-stranger@test.local')
    const memories = await app.container.make(MemoryService)
    const vault = await app.container.make(VaultService)
    const memory = await memories.create(owner.actor, {
      type: 'fact',
      content: 'Private',
      source: 'dashboard',
    })
    const pending = await memories.create(owner.actor, {
      type: 'fact',
      content: 'Private too',
      sensitive: true,
      source: 'chat',
      confirmed: false,
    })
    const folder = await vault.createFolder(owner.actor, { name: 'Private' })
    const file = await vault.upload(owner.actor, {
      name: 'private.txt',
      mimeType: 'text/plain',
      declaredSizeBytes: 7,
      source: (async function* () {
        yield Buffer.from('private')
      })(),
    })
    const location = await vault.defaultLocationFor(owner.user.id)
    const imported = await api(client, 'post', `${V1}/memory-imports`, {
      token: owner.token,
      json: { rawText: 'Mine' },
    })
    const importId = imported.body().data.id
    const erasure = await api(client, 'post', `${V1}/erasures`, {
      token: owner.token,
      json: { scope: 'file', fileId: file.id },
    })
    const erasureId = erasure.body().data.id

    const calls: Array<[method: 'get' | 'post' | 'patch' | 'delete', path: string, json?: object]> =
      [
        ['patch', `memories/${memory.id}`, { content: 'Changed' }],
        ['delete', `memories/${memory.id}`],
        ['patch', `memories/pending/${pending.id}/confirm`],
        ['delete', `memories/pending/${pending.id}`],
        ['get', `memory-imports/${importId}`],
        ['post', `memory-imports/${importId}/select`, { indexes: [0] }],
        ['delete', `memory-imports/${importId}`],
        ['post', 'erasures', { scope: 'item', memoryId: memory.id }],
        ['post', 'erasures', { scope: 'file', fileId: file.id }],
        ['get', `erasures/${erasureId}`],
        ['post', `erasures/${erasureId}/confirm`],
        ['post', `erasures/${erasureId}/cancel`],
        ['get', `vault/files/${file.id}/download`],
        ['get', `vault/files/${file.id}/preview`],
        ['patch', `vault/files/${file.id}`, { name: 'x' }],
        ['post', `vault/files/${file.id}/move`, { folderId: null }],
        ['post', `vault/files/${file.id}/restore`],
        ['post', `vault/files/${file.id}/transfer`, { locationId: location.id }],
        ['post', `vault/files/${file.id}/understand-retry`],
        ['delete', `vault/files/${file.id}`],
        ['post', 'vault/folders', { name: 'x', parentId: folder.id }],
        ['patch', `vault/folders/${folder.id}`, { name: 'x' }],
        ['post', `vault/folders/${folder.id}/move`, { parentId: null }],
        ['delete', `vault/folders/${folder.id}`],
        ['post', `vault/locations/${location.id}/default`],
        ['post', `vault/locations/${location.id}/disconnect`, { mode: 'abandon' }],
        ['get', 'vault/download-all/unknown-token'],
      ]
    for (const [method, path, json] of calls) {
      const response = await api(client, method, `${V1}/${path}`, { token: stranger.token, json })
      assert.equal(response.status(), 404, `${method} ${path}`)
    }
    const resumed = await api(client, 'post', `${V1}/vault/transfers/${MISSING}/resume`, {
      token: stranger.token,
    })
    assert.equal(resumed.body().errors[0].code, 'VAULT_INVALID_OPERATION')
    const mine = await dataOf(api(client, 'get', `${V1}/vault`, { token: owner.token }))
    assert.lengthOf(mine.files, 1)
    assert.lengthOf(mine.folders, 1)
    assert.isNotNull(await Memory.find(memory.id))

    const invalid: typeof calls = [
      ['patch', `memories/${memory.id}`, { content: '' }],
      ['patch', 'memories/auto', {}],
      ['get', 'memories?type=nope'],
      ['post', 'memory-imports', {}],
      ['post', `memory-imports/${importId}/select`, { indexes: ['x'] }],
      ['post', 'erasures', { scope: 'item' }],
      ['post', 'erasures', { scope: 'topic' }],
      ['post', 'erasures', { scope: 'everything' }],
      ['get', 'vault?type=nope'],
      ['patch', 'vault/deep-search', { enabled: 'yes' }],
      ['patch', `vault/files/${file.id}`, {}],
      ['post', `vault/files/${file.id}/transfer`, { locationId: 'x' }],
      ['post', 'vault/folders', {}],
      ['patch', `vault/folders/${folder.id}`, {}],
      ['post', `vault/folders/${folder.id}/move`, { parentId: 'x' }],
      ['post', 'vault/locations', {}],
      ['post', `vault/locations/${location.id}/disconnect`, { mode: 'nope' }],
    ]
    for (const [method, path, json] of invalid) {
      const response = await api(client, method, `${V1}/${path}`, { token: owner.token, json })
      assert.equal(response.status(), 422, `${method} ${path}`)
      assert.equal(response.body().errors[0].code, 'E_VALIDATION_ERROR', `${method} ${path}`)
    }
    const empty = await api(client, 'post', `${V1}/vault/files`, {
      token: owner.token,
      fields: { folderId: folder.id },
    })
    assert.equal(empty.body().errors[0].code, 'VAULT_FILE_REQUIRED')
  })
})
