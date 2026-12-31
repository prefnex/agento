import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import Memory from '#models/memory'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'
import MemoryService from '#services/memory/memory_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import PersonalizationService from '#services/personalization/personalization_service'
import { api, apiSignIn } from '../../helpers/api.ts'

const FILES = '/assistant/files'

async function setup(client: ApiClient, email: string) {
  const user = await User.create({
    fullName: 'Files Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  const actor = { userId: user.id, via: 'dashboard' as const }
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  const session = { auth_web: user.id, deviceId }
  const memories = await app.container.make(MemoryService)
  return {
    user,
    actor,
    memories,
    open: async (file: string) => {
      const page = await client.get(`${FILES}/${file}`).withSession(session).withInertia()
      page.assertStatus(200)
      page.assertInertiaComponent('assistant/files')
      return page.inertiaProps as Record<string, any>
    },
    send: (method: 'put' | 'post', path: string, json: object = {}) =>
      client[method](`${FILES}${path}`)
        .withSession(session)
        .withCsrfToken()
        .json(json)
        .redirects(0),
  }
}

test.group("The assistant's files (K131)", (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('SOUL and STYLE open, save, and go back to an older version, for their owner only (ACC-45, ACC-46)', async ({
    assert,
    client,
  }) => {
    const guest = await client.get(`${FILES}/soul`).redirects(0)
    guest.assertHeader('location', '/login')
    const mona = await setup(client, 'files-mona@test.local')
    const omar = await setup(client, 'files-omar@test.local')

    for (const [index, kind] of ['soul', 'style'].entries()) {
      const before = await mona.open(kind)
      assert.equal(before.documents[index].author, 'default')
      const saved = await mona.send('put', `/${kind}`, { content: `# ${kind}\n\nHonest.` })
      saved.assertStatus(302)
      const after = await mona.open(kind)
      assert.include(after.documents[index], { content: `# ${kind}\n\nHonest.`, author: 'user' })
      assert.equal(after.versions[0].content, before.documents[index].content)

      const restore = `/${kind}/versions/${after.versions[0].id}/restore`
      await omar.send('post', restore)
      const untouched = await mona.open(kind)
      assert.equal(untouched.documents[index].author, 'user')
      await mona.send('post', restore)
      const restored = await mona.open(kind)
      assert.equal(restored.documents[index].content, before.documents[index].content)
    }
    const omars = await omar.open('soul')
    assert.equal(omars.documents[0].author, 'default')
  })

  test("a new user's profile is made once, however many places ask for it at the same time", async ({
    assert,
  }) => {
    const user = await User.create({ email: 'files-new@test.local', password: 'secret-password' })
    const personalization = await app.container.make(PersonalizationService)
    const profiles = await Promise.all(
      Array.from({ length: 4 }, () => personalization.getOrProvisionProfile(user.id))
    )
    assert.lengthOf(new Set(profiles.map(({ userId }) => userId)), 1)
  })

  test('MEMORY forgets a removed line with what was learned with it, corrects, adds, and keeps what came meanwhile (MEM-10, FGT-05)', async ({
    assert,
    client,
  }) => {
    const mona = await setup(client, 'files-memory@test.local')
    const omar = await setup(client, 'files-memory-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(mona.user.id)
    const { id: sourceMessageId } = await conversations.appendMessage(mona.actor, {
      conversationId: main.id,
      role: 'user',
      inputType: 'text',
      content: 'I live in Giza near my brother',
    })
    const learn = (content: string) =>
      mona.memories.create(mona.actor, { type: 'fact', content, source: 'chat', sourceMessageId })
    const home = await learn('Lives in Giza')
    const brother = await learn('Lives near a brother')
    const work = await mona.memories.create(mona.actor, {
      type: 'fact',
      content: 'Works from home',
      source: 'dashboard',
    })
    const foreign = await omar.memories.create(omar.actor, {
      type: 'fact',
      content: 'Plays chess',
      source: 'dashboard',
    })

    const page = await mona.open('memory')
    assert.lengthOf(page.memories, 3)
    assert.deepEqual(
      page.derivedByMemoryId[home.id].map(({ id }: { id: string }) => id),
      [brother.id],
      'shown before anything is forgotten'
    )
    // Learned while the editor is open.
    await mona.memories.create(mona.actor, { type: 'person', content: 'Omar', source: 'chat' })

    const saved = await mona.send('put', '/memory', {
      added: [{ type: 'preference', content: 'Short replies' }],
      changed: [
        { id: work.id, content: 'Works from an office' },
        { id: foreign.id, content: 'Hacked' },
      ],
      removed: [home.id, brother.id, foreign.id],
    })
    saved.assertStatus(302)
    const left = await mona.memories.listSaved(mona.user.id)
    assert.sameMembers(
      left.map(({ content }) => content),
      ['Omar', 'Short replies', 'Works from an office']
    )
    const omars = await Memory.findOrFail(foreign.id)
    assert.equal(omars.content, 'Plays chess')
  })

  test('the app saves MEMORY the same way, and the chat shows a line of each file', async ({
    assert,
    client,
  }) => {
    const { user, actor, memories } = await setup(client, 'files-app@test.local')
    const { token } = await apiSignIn(user)
    const old = await memories.create(actor, { type: 'fact', content: 'Old', source: 'dashboard' })
    const documents = await app.container.make(AssistantDocumentService)
    await documents.save(actor, 'soul', { content: '# من أنت\n\n- قل **الحقيقة** بلطف' })

    const call = (json: object) => api(client, 'post', '/api/v1/memories/changes', { token, json })
    const added = [{ type: 'fact', content: 'New' }]
    const saved = await call({ added, changed: [], removed: [old.id] })
    saved.assertStatus(204)
    const refused = await call({ added: [{ type: 'x' }], changed: [], removed: [] })
    refused.assertStatus(422)
    const left = await memories.listSaved(user.id)
    assert.deepEqual(
      left.map(({ content }) => content),
      ['New']
    )

    const sidebar = await api(client, 'get', '/api/v1/conversations/sidebar', { token })
    const [soul, style] = sidebar.body().data.assistantDocuments
    assert.include(soul, { kind: 'soul', excerpt: 'قل الحقيقة بلطف', author: 'user' })
    assert.include(style, { kind: 'style', author: 'default' })
  })
})
