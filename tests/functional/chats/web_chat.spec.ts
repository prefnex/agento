import { test } from '@japa/runner'
import { existsSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'
import ChatsService from '#services/chats/chats_service'
import ErasureService from '#services/privacy/erasure_service'
import FileUnderstandingService, {
  chatAttachmentTempPath,
} from '#services/vault/file_understanding_service'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Web Chat Tester',
    email,
    password: 'secret-password',
  })
}

async function makeIdentity(user: User, externalId: string): Promise<ChannelIdentity> {
  return ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Work TG',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
}

test.group('Web chat endpoint (K089)', (group) => {
  test('a new side chat opens without a space, and an empty one is opened again (PRV-07)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-new-side@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const start = async () => {
      const response = await client.post('/chats').withSession(session).withCsrfToken().redirects(0)
      response.assertStatus(302)
      return String(response.header('location')).replace('/chats/', '')
    }

    const first = await start()
    const opened = await conversations.getConversationForUser(user.id, first)
    assert.equal(opened.kind, 'side')
    assert.equal(await start(), first)

    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      {
        conversationId: first,
        role: 'assistant',
        inputType: 'text',
        content: 'hello',
      }
    )
    assert.notEqual(await start(), first)
  })

  test('POST file stores a file message with its caption and persists temp bytes (K090)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-file-post@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)

    const response = await client
      .post(`/chats/${main.id}/files`)
      .withSession(await authSessionFor(user))
      .file('file', Buffer.from('file body text'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      })
      .field('caption', 'اقرأ ده')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const messages = await Message.query().where('conversation_id', main.id)
    assert.lengthOf(messages, 1)
    assert.equal(messages[0].inputType, 'file')
    assert.equal(messages[0].content, 'اقرأ ده')
    const summary = (messages[0].attachmentSummary ?? {}) as Record<string, unknown>
    assert.equal(summary.file_name, 'note.txt')
    assert.equal(summary.source, 'upload')

    const chats = await app.container.make(ChatsService)
    const { messages: shown } = await chats.getHistoryPage(user.id, main.id, null)
    assert.deepEqual(shown[0].attachment, {
      name: 'note.txt',
      isImage: false,
      pictureId: null,
    })

    const understanding = await app.container.make(FileUnderstandingService)
    try {
      assert.isTrue(existsSync(chatAttachmentTempPath(messages[0].id)))
    } finally {
      await understanding.cleanupChatAttachmentTemp([messages[0].id])
    }
  })

  test('POST a fake .jpg by content is refused before storing (K090)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-file-fake@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)

    const response = await client
      .post(`/chats/${main.id}/files`)
      .withSession(await authSessionFor(user))
      .file('file', Buffer.from('definitely not a jpeg'), {
        filename: 'صورة.jpg',
        contentType: 'image/jpeg',
      })
      .withCsrfToken()
      .redirects(0)
    // The handler flashes the localized reason and redirects back.
    response.assertStatus(302)

    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
  })

  test('POST a file to a channel conversation is refused (404) (K090)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-file-channel@test.local')
    const conversations = await app.container.make(ConversationService)
    const identity = await makeIdentity(user, 'webchat-file-channel-post-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )

    const response = await client
      .post(`/chats/${channel.id}/files`)
      .withSession(await authSessionFor(user))
      .file('file', Buffer.from('note body'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(404)

    assert.lengthOf(await Message.query().where('conversation_id', channel.id), 0)
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('show page carries canSend=true for main and false for channel conversations', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-props@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const identity = await makeIdentity(user, 'webchat-props-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const session = await authSessionFor(user)

    const mainPage = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
    mainPage.assertStatus(200)
    assert.equal(mainPage.inertiaProps.canSend, true)

    const channelPage = await client.get(`/chats/${channel.id}`).withSession(session).withInertia()
    channelPage.assertStatus(200)
    assert.equal(channelPage.inertiaProps.canSend, false)
  })

  test('after the main chat is erased, /chats opens a new empty main with the composer', async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-erased-main@test.local')
    const conversations = await app.container.make(ConversationService)
    const erasures = await app.container.make(ErasureService)
    const main = await conversations.getOrProvisionMain(user.id)
    const identity = await makeIdentity(user, 'webchat-erased-main-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const session = await authSessionFor(user)

    const preview = await erasures.createPendingPreview(user.id, 'conversation', {
      conversationId: main.id,
    })
    await client
      .post(`/privacy/forget/${preview.deletionRequestId}/confirm`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)

    const page = await client.get('/chats').withSession(session).withInertia()
    page.assertStatus(200)
    assert.equal(page.inertiaProps.conversation.kind, 'main')
    assert.notEqual(page.inertiaProps.conversation.id, main.id)
    assert.deepEqual(page.inertiaProps.history.messages, [])
    assert.equal(page.inertiaProps.canSend, true)
    assert.include(
      page.inertiaProps.chats.map((chat: { id: string }) => chat.id),
      channel.id
    )
  })

  test('POST stores the user message and redirects back', async ({ assert, client }) => {
    const user = await createUser('webchat-post@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)

    const response = await client
      .post(`/chats/${main.id}/messages`)
      .withSession(await authSessionFor(user))
      .form({ text: 'صباح الخير' })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const messages = await Message.query().where('conversation_id', main.id)
    assert.lengthOf(messages, 1)
    assert.equal(messages[0].role, 'user')
    assert.equal(messages[0].content, 'صباح الخير')
    assert.isNull(messages[0].channel)
  })

  test("POST to a channel conversation or another user's conversation is refused (404)", async ({
    assert,
    client,
  }) => {
    const user = await createUser('webchat-post-refused@test.local')
    const other = await createUser('webchat-post-refused-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const identity = await makeIdentity(user, 'webchat-post-refused-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const otherMain = await conversations.getOrProvisionMain(other.id)
    const session = await authSessionFor(user)

    const toChannel = await client
      .post(`/chats/${channel.id}/messages`)
      .withSession(session)
      .form({ text: 'hi' })
      .withCsrfToken()
      .redirects(0)
    toChannel.assertStatus(404)

    const toForeign = await client
      .post(`/chats/${otherMain.id}/messages`)
      .withSession(session)
      .form({ text: 'hi' })
      .withCsrfToken()
      .redirects(0)
    toForeign.assertStatus(404)

    assert.lengthOf(await Message.query().where('user_id', user.id), 0)
  })

  test('empty and over-long messages are rejected by validation', async ({ assert, client }) => {
    const user = await createUser('webchat-post-invalid@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const session = await authSessionFor(user)

    const empty = await client
      .post(`/chats/${main.id}/messages`)
      .withSession(session)
      .form({ text: '   ' })
      .withCsrfToken()
      .redirects(0)
    empty.assertStatus(302)

    const tooLong = await client
      .post(`/chats/${main.id}/messages`)
      .withSession(session)
      .form({ text: 'x'.repeat(4097) })
      .withCsrfToken()
      .redirects(0)
    tooLong.assertStatus(302)

    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
  })

  test("subscribing to another user's live channel is denied; own channel is allowed (RT-02)", async ({
    client,
  }) => {
    const user = await createUser('webchat-subscribe@test.local')
    const other = await createUser('webchat-subscribe-other@test.local')
    const session = await authSessionFor(user)

    const foreign = await client
      .post('/__transmit/subscribe')
      .withSession(session)
      .withCsrfToken()
      .form({ uid: 'webchat-test-uid', channel: `users/${other.id}/live` })
      .redirects(0)
    foreign.assertStatus(400)

    const own = await client
      .post('/__transmit/subscribe')
      .withSession(session)
      .withCsrfToken()
      .form({ uid: 'webchat-test-uid', channel: `users/${user.id}/live` })
      .redirects(0)
    own.assertStatus(204)
  })

  test('the 31st message in a minute is rate limited', async ({ assert, client }) => {
    const user = await createUser('webchat-post-limit@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const session = await authSessionFor(user)

    for (let i = 0; i < 30; i++) {
      const ok = await client
        .post(`/chats/${main.id}/messages`)
        .withSession(session)
        .form({ text: `message ${i}` })
        .withCsrfToken()
        .redirects(0)
      ok.assertStatus(302)
    }
    const blocked = await client
      .post(`/chats/${main.id}/messages`)
      .withSession(session)
      // JSON accept renders the limiter's 429 instead of an Inertia redirect back.
      .header('Accept', 'application/json')
      .form({ text: 'one too many' })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(429)
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 30)
  })
})
