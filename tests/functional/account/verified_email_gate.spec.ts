import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import Space from '#models/space'
import Message from '#models/message'
import FeedItem from '#models/feed_item'
import SpaceItem from '#models/space_item'
import Conversation from '#models/conversation'
import ChannelLinkCode from '#models/channel_link_code'
import DeviceService from '#services/account/device_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import EmailVerificationService from '#services/account/email_verification_service'
import FeedService from '#services/feed/feed_service'
import SpaceService from '#services/spaces/space_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import WebChatService from '#services/conversations/web_chat_service'
import EmailNotVerifiedException from '#exceptions/account/email_not_verified_exception'
import FileUnderstandingService from '#services/vault/file_understanding_service'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const NOTICE_PATH = '/verify-email'

type Session = Record<string, string | number>

async function useMailEnv(
  env: Record<string, string>,
  cleanup: (fn: () => void) => void
): Promise<void> {
  const settings = await app.container.make(MailSettingsService)
  const restoreEnv = settings.setEnvReaderForTesting(() => env)
  settings.clearCache()
  cleanup(restoreEnv)
  cleanup(() => settings.clearCache())
}

/** An unverified user who already owns a main chat, a space and a feed item. */
async function makeUnverifiedUser(email: string, cleanup: (fn: () => Promise<void>) => void) {
  const user = await User.create({
    fullName: 'Unverified User',
    email,
    password: 'secret-password',
  })
  // Accepted file messages leave temp bytes for a worker that never runs here.
  // Test cleanup runs before the group rolls the message rows back.
  cleanup(async () => {
    const files = await Message.query().where('user_id', user.id).where('input_type', 'file')
    const understanding = await app.container.make(FileUnderstandingService)
    await understanding.cleanupChatAttachmentTemp(files.map((message) => message.id))
  })
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  const session: Session = { auth_web: user.id, deviceId }
  const main = await Conversation.create({ userId: user.id, kind: 'main' })
  const space = await Space.create({ userId: user.id, name: 'Trip' })
  const feedItem = await FeedItem.create({
    userId: user.id,
    title: 'Story',
    summary: 'Summary',
    sourceName: 'Example',
    sourceUrl: 'https://example.com/story',
    imageUrl: null,
    dedupeHash: Buffer.alloc(32, 7),
    discussedConversationId: null,
    publishedAt: DateTime.now(),
    fetchedAt: DateTime.now(),
  })
  return { user, session, main, space, feedItem }
}

type Fixture = Awaited<ReturnType<typeof makeUnverifiedUser>>

/** Every site action ACC-14 closes until the email is verified. */
const ACTIONS: Record<string, (client: ApiClient, fixture: Fixture) => Promise<any>> = {
  'text message': async (client, { main, session }) =>
    client
      .post(`/chats/${main.id}/messages`)
      .withSession(session)
      .withCsrfToken()
      .form({ text: 'hello' })
      .redirects(0),
  'file message': async (client, { main, session }) =>
    client
      .post(`/chats/${main.id}/files`)
      .withSession(session)
      .withCsrfToken()
      .file('file', Buffer.from('file body text'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      })
      .redirects(0),
  'space side chat': async (client, { space, session }) =>
    client.post(`/spaces/${space.id}/chats`).withSession(session).withCsrfToken().redirects(0),
  'feed discussion': async (client, { feedItem, session }) =>
    client
      .post(`/feed/items/${feedItem.id}/discuss`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0),
  'telegram link code': async (client, { session }) =>
    client
      .post('/settings/channels/telegram/link-code')
      .withSession(session)
      .withCsrfToken()
      .redirects(0),
}

/** The same actions below HTTP, where the API and any other caller enter (IAM-15). */
const SERVICE_CALLS: Record<string, (fixture: Fixture) => Promise<unknown>> = {
  'text message': async ({ user, main }) => {
    const webChat = await app.container.make(WebChatService)
    return webChat.sendText(actorFor(user), main.id, 'hello')
  },
  'file message': async ({ user, main }) => {
    const webChat = await app.container.make(WebChatService)
    return webChat.sendFile(actorFor(user), main.id, {
      tmpPath: '/nonexistent/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      size: 4,
    })
  },
  'space side chat': async ({ user, space }) => {
    const spaces = await app.container.make(SpaceService)
    return spaces.startSideChat(actorFor(user), space.id)
  },
  'feed discussion': async ({ user, feedItem }) => {
    const feeds = await app.container.make(FeedService)
    return feeds.discussItem(actorFor(user), feedItem.id)
  },
  'telegram link code': async ({ user }) => {
    const channelLinks = await app.container.make(ChannelLinkService)
    return channelLinks.createLinkCode(actorFor(user))
  },
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function storedRows(userId: string) {
  const [messages, sideChats, spaceItems, linkCodes] = await Promise.all([
    Message.query().where('user_id', userId),
    Conversation.query().where('user_id', userId).where('kind', 'side'),
    SpaceItem.query().where('user_id', userId),
    ChannelLinkCode.query().where('user_id', userId),
  ])
  return {
    textMessages: messages.filter((row) => row.role === 'user' && row.inputType === 'text').length,
    fileMessages: messages.filter((row) => row.inputType === 'file').length,
    seedMessages: messages.filter((row) => row.role === 'system').length,
    sideChats: sideChats.length,
    spaceItems: spaceItems.length,
    linkCodes: linkCodes.length,
  }
}

const NOTHING_STORED = {
  textMessages: 0,
  fileMessages: 0,
  seedMessages: 0,
  sideChats: 0,
  spaceItems: 0,
  linkCodes: 0,
}

/** One of each: the two side chats are the space's and the feed's. */
const EVERYTHING_STORED = {
  textMessages: 1,
  fileMessages: 1,
  seedMessages: 1,
  sideChats: 2,
  spaceItems: 1,
  linkCodes: 1,
}

async function assertEveryActionWorks(client: ApiClient, fixture: Fixture, assert: any) {
  for (const [name, act] of Object.entries(ACTIONS)) {
    const response = await act(client, fixture)
    response.assertStatus(302)
    assert.notEqual(response.header('location'), NOTICE_PATH, name)
  }
  assert.deepEqual(await storedRows(fixture.user.id), EVERYTHING_STORED)
}

test.group('Verified email gate (K093, ACC-14)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    try {
      const queue = (await app.container.make('queue')) as any
      for (const name of ['interactive', 'outbound', 'cpu']) {
        await queue.getQueue(name).obliterate({ force: true })
      }
    } catch {
      // Queue may never have been used in this test.
    }
  })

  for (const [name, act] of Object.entries(ACTIONS)) {
    test(`AC1: an unverified user is refused: ${name}`, async ({ assert, client, cleanup }) => {
      await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
      const fixture = await makeUnverifiedUser('gate-refused@test.local', cleanup)

      const response = await act(client, fixture)

      assert.deepEqual(await storedRows(fixture.user.id), NOTHING_STORED)
      response.assertStatus(302)
      response.assertHeader('location', NOTICE_PATH)
    })
  }

  for (const [name, call] of Object.entries(SERVICE_CALLS)) {
    test(`AC1: the service itself refuses an unverified user: ${name}`, async ({
      assert,
      cleanup,
    }) => {
      await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
      const fixture = await makeUnverifiedUser('gate-service@test.local', cleanup)

      const error = await call(fixture).then(
        () => null,
        (caught: unknown) => caught
      )

      assert.instanceOf(error, EmailNotVerifiedException)
      assert.deepEqual(await storedRows(fixture.user.id), NOTHING_STORED)
    })
  }

  test('AC2: opening the verification link opens every action', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const fixture = await makeUnverifiedUser('gate-verified@test.local', cleanup)
    const verification = await app.container.make(EmailVerificationService)
    const link = new URL(await verification.issueFreshVerificationLink(fixture.user.id))
    await client.get(`${link.pathname}${link.search}`).withSession(fixture.session).redirects(0)

    await assertEveryActionWorks(client, fixture, assert)
  })

  test('AC3: without instance mail an unverified user is not refused', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv({}, cleanup)
    const fixture = await makeUnverifiedUser('gate-no-mail@test.local', cleanup)

    await assertEveryActionWorks(client, fixture, assert)
  })
})
