import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import OutboxEntry from '#models/outbox_entry'
import ConversationService from '#services/conversations/conversation_service'

const WEBHOOK_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'
const CHAT_SECRET = 'sk-chat-secret-0123456789abcdef'
const PASSWORD = 'secret-password'

async function makeLinkedUser(email: string, externalId: string): Promise<User> {
  const user = await User.create({
    fullName: 'Chat Secret Tester',
    email,
    password: PASSWORD,
    locale: 'en',
  })
  await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Chat Secret Tester',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  return user
}

/** Keeps outbox rows pending/assertable (telegram_webhook.spec precedent). */
async function holdOutboxRowsPending(): Promise<() => void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  return () => {
    queue.enqueue = originalEnqueue
  }
}

function textUpdate(externalUserId: number, messageId: number, text: string) {
  return {
    update_id: 910000001 + messageId,
    message: {
      message_id: messageId,
      from: { id: externalUserId, is_bot: false, first_name: 'Omar', last_name: 'Test' },
      chat: { id: externalUserId, type: 'private' },
      date: 1797638000,
      text,
    },
  }
}

test.group('Chat secret detection (K041, AC4)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    try {
      const queue = await app.container.make('queue')
      await queue.getQueue('interactive').obliterate({ force: true })
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Redis unreachable: nothing was enqueued either.
    }
  })

  test('a secret-shaped Telegram message is stored redacted and queues the guidance reply', async ({
    assert,
    client,
  }) => {
    const release = await holdOutboxRowsPending()
    try {
      const user = await makeLinkedUser('chat-secret-ac4@test.local', '555001')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(555001, 601, `hi, use my key ${CHAT_SECRET} please`))
        .redirects(0)
      response.assertStatus(200)

      const message = await Message.findByOrFail('externalMessageId', '601')
      assert.equal(message.userId, user.id)
      assert.notInclude(message.content ?? '', CHAT_SECRET)
      assert.include(message.content ?? '', '[redacted]')

      // The outbox job snapshot must not carry the secret either.
      const inbound = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.inbound')
      assert.notInclude(JSON.stringify(inbound.payload), CHAT_SECRET)

      // Guidance reply queued as a transactional security_notice send.
      const guidance = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.outbound')
      const payload = guidance.payload as { kind?: string; text?: string }
      assert.equal(payload.kind, 'security_notice')
      assert.notInclude(payload.text ?? '', CHAT_SECRET)
      assert.include(payload.text ?? '', 'Settings')
    } finally {
      release()
    }
  })

  test('a normal Telegram message is recorded verbatim with no guidance reply', async ({
    assert,
    client,
  }) => {
    const release = await holdOutboxRowsPending()
    try {
      await makeLinkedUser('chat-secret-normal@test.local', '555002')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(555002, 602, 'hello assistant, please summarize my notes'))
        .redirects(0)
      response.assertStatus(200)

      const message = await Message.findByOrFail('externalMessageId', '602')
      assert.equal(message.content, 'hello assistant, please summarize my notes')

      const guidance = await OutboxEntry.query()
        .where('jobName', 'channel.telegram.outbound')
        .first()
      assert.isNull(guidance)
    } finally {
      release()
    }
  })

  test('K041-R7: /start content is screened after code redaction (storage only, no guidance reply)', async ({
    assert,
    client,
  }) => {
    const release = await holdOutboxRowsPending()
    try {
      await makeLinkedUser('chat-secret-start@test.local', '555004')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(555004, 603, `/start hello my key is ${CHAT_SECRET}`))
        .redirects(0)
      response.assertStatus(200)

      const message = await Message.findByOrFail('externalMessageId', '603')
      assert.notInclude(message.content ?? '', CHAT_SECRET)
      assert.include(message.content ?? '', '[redacted]')

      // Storage-only: the only outbound reply is the already-linked
      // link_result — no security_notice guidance on /start paths.
      const notices = await OutboxEntry.query().where('jobName', 'channel.telegram.outbound')
      for (const notice of notices) {
        const payload = notice.payload as { kind?: string }
        assert.notEqual(payload.kind, 'security_notice')
      }
    } finally {
      release()
    }
  })

  test('appendMessage redacts user content but leaves assistant content untouched', async ({
    assert,
  }) => {
    const user = await makeLinkedUser('chat-secret-append@test.local', '555003')
    const conversations = await app.container.make(ConversationService)
    const conversation = await Conversation.findByOrFail('userId', user.id).catch(async () => {
      return conversations.getOrProvisionMain(user.id)
    })
    const actor = { userId: user.id, via: 'dashboard' as const }

    const userMessage = await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: `my api_key is ${CHAT_SECRET}`,
    })
    assert.notInclude(userMessage.content ?? '', CHAT_SECRET)
    assert.include(userMessage.content ?? '', '[redacted]')

    const assistantMessage = await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'assistant',
      inputType: 'text',
      content: `my api_key is ${CHAT_SECRET}`,
    })
    assert.equal(assistantMessage.content, `my api_key is ${CHAT_SECRET}`)
  })
})
