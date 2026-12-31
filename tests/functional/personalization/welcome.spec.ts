import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import AssistantToolRegistry from '#agent/tools/registry'
import { ProposeAssistantDocumentsTool } from '#agent/tools/welcome_tool'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import { api, apiSignIn } from '../../helpers/api.ts'

async function setup(client: ApiClient, email: string) {
  const user = await User.create({
    fullName: 'New User',
    email,
    locale: 'en',
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  const session = { auth_web: user.id, deviceId }
  return {
    user,
    chat: async () => {
      const page = await client.get('/chats').withSession(session).withInertia()
      page.assertStatus(200)
      const { welcome, history } = page.inertiaProps as Record<string, any>
      return { welcome, messages: history.messages as Record<string, any>[] }
    },
    post: (path: string, json: object) =>
      client.post(path).withSession(session).withCsrfToken().json(json).redirects(0),
  }
}

test.group('The welcome of the first conversation (K132)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('they get to know each other, and only the user saves the draft (ACC-47)', async ({
    assert,
    client,
  }) => {
    const mona = await setup(client, 'welcome-mona@test.local')
    const omar = await setup(client, 'welcome-omar@test.local')
    const documents = await app.container.make(AssistantDocumentService)
    const conversations = await app.container.make(ConversationService)

    const first = await mona.chat()
    assert.deepEqual(first.welcome, { isWaiting: true, canMeet: true })
    await mona.post('/assistant/welcome', { choice: 'writing' })
    const started = await mona.chat()
    assert.isFalse(started.welcome.isWaiting)
    assert.equal(started.messages.at(-1)?.content, "Let's get to know each other")

    const { id: conversationId } = await conversations.getOrProvisionMain(mona.user.id)
    const tool = new ProposeAssistantDocumentsTool()
    const propose = (soul: string, inConversation = conversationId) =>
      tool.execute(
        {
          userId: mona.user.id,
          conversationId: inConversation,
          taskId: randomUUID(),
          signal: AbortSignal.timeout(5000),
        },
        {
          soul,
          style: 'Speak plainly.',
        }
      ) as Promise<{ outcome: string }>
    assert.propertyVal(await propose('Be brave.', randomUUID()), 'outcome', 'not_shown')
    await propose('Be brave.')
    await propose('Be kind.')

    const { messages } = await mona.chat()
    const cards = messages.flatMap(({ card }: any) => card ?? [])
    assert.deepEqual(
      cards.map(({ type, status }: any) => [type, status]),
      [
        ['welcome_draft', 'replaced'],
        ['welcome_draft', 'pending'],
      ]
    )
    assert.deepEqual(cards[1].items, [
      { kind: 'soul', label: 'Be kind.' },
      { kind: 'style', label: 'Speak plainly.' },
    ])
    assert.deepEqual(
      await documents.storedTexts(mona.user.id),
      {},
      'nothing is saved before the yes'
    )

    const save = `/assistant/welcome/drafts/${cards[1].id}`
    const texts = { soul: 'Be kind.', style: 'Speak plainly, and joke.' }
    await omar.chat()
    await omar.post(save, texts)
    await mona.post(`/assistant/welcome/drafts/${cards[0].id}`, texts)
    assert.deepEqual(
      await documents.storedTexts(mona.user.id),
      {},
      'not by another user, nor an old draft'
    )

    await mona.post(save, texts)
    const saved = await documents.list(mona.user.id)
    assert.deepEqual(
      saved.documents.map(({ content, author }) => [content, author]),
      [
        ['Be kind.', 'assistant'],
        ['Speak plainly, and joke.', 'user'],
      ]
    )
    assert.lengthOf(await documents.listVersions(mona.user.id, 'soul'), 1)
    assert.propertyVal(await propose('Again.'), 'outcome', 'not_shown', 'it ends with the yes')
  })

  test('starting work at once sends nothing, and the app has the same welcome', async ({
    assert,
    client,
  }) => {
    const { user, chat } = await setup(client, 'welcome-app@test.local')
    const { token } = await apiSignIn(user)
    const sidebar = await api(client, 'get', '/api/v1/conversations/sidebar', { token })
    assert.isTrue(sidebar.body().data.welcome.isWaiting)
    const answer = (choice: string) =>
      api(client, 'post', '/api/v1/settings/assistant/welcome', { token, json: { choice } })
    await answer('work')
    const page = await chat()
    assert.isFalse(page.welcome.isWaiting)
    assert.lengthOf(page.messages, 0)
    await answer('about')
    const reopened = await chat()
    assert.lengthOf(reopened.messages, 1, 'it opens again later')
    const draft = `/api/v1/settings/assistant/welcome/drafts/${randomUUID()}`
    const missing = await api(client, 'post', draft, { token, json: { soul: 'x', style: 'x' } })
    missing.assertStatus(404)
  })

  test('the documents change only through the draft while the welcome runs', async ({ assert }) => {
    const registry = await app.container.make(AssistantToolRegistry)
    const offered = (isWelcome: boolean) =>
      registry.definitions({ channel: null, isWelcome }).map(({ name }) => name)
    assert.include(offered(true), 'propose_assistant_documents')
    assert.notInclude(offered(true), 'update_assistant_document')
    assert.notInclude(offered(false), 'propose_assistant_documents')
    assert.include(offered(false), 'update_assistant_document')
  })
})
