import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import MessageDedupeKey from '#models/message_dedupe_key'
import OutboxEntry from '#models/outbox_entry'
import ChannelMessageService from '#services/conversations/channel_message_service'
import env from '#start/env'

const WEBHOOK_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'
const PASSWORD = 'secret-password'

async function makeLinkedUser(email: string, externalId: string): Promise<User> {
  const user = await User.create({
    fullName: 'Webhook User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
  await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Webhook User',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  return user
}

/**
 * Holds the after-commit enqueue so ingested outbox rows stay pending and
 * assertable: with a reachable queue `OutboxService` deletes each row as
 * soon as the job is enqueued (QL-20), which is correct in production but
 * leaves nothing to assert here. A throwing enqueue is exactly the
 * designed "row stays pending until the reconciler runs" state (QL-21).
 * Returns the restore function.
 */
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

function textUpdate(externalUserId: number, messageId: number, text = 'hello assistant') {
  return {
    update_id: 900000001,
    message: {
      message_id: messageId,
      from: { id: externalUserId, is_bot: false, first_name: 'Omar', last_name: 'Test' },
      chat: { id: externalUserId, type: 'private' },
      date: 1797638000,
      text,
    },
  }
}

test.group('Telegram webhook ingest (K034)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  // The ingest transaction's after-commit hook enqueues the real job;
  // clear the test Redis queue so no job leaks into other suites.
  group.each.teardown(async () => {
    try {
      const queue = await app.container.make('queue')
      await queue.getQueue('interactive').obliterate({ force: true })
    } catch {
      // Redis unreachable: nothing was enqueued either.
    }
  })

  test('AC1: a valid text update returns 200 fast and writes message, dedupe, conversation and outbox rows', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const user = await makeLinkedUser('webhook-ac1@test.local', '424242')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(424242, 501))
        .redirects(0)

      response.assertStatus(200)

      const identity = await ChannelIdentity.findByOrFail('externalId', '424242')
      const conversation = await Conversation.findByOrFail('channelIdentityId', identity.id)
      assert.equal(conversation.kind, 'channel')
      assert.equal(conversation.userId, user.id)
      assert.isNotNull(conversation.lastMessageAt)

      const message = await Message.findByOrFail('externalMessageId', '501')
      assert.equal(message.userId, user.id)
      assert.equal(message.conversationId, conversation.id)
      assert.equal(message.role, 'user')
      assert.equal(message.channel, 'telegram')
      assert.equal(message.inputType, 'text')
      assert.equal(message.content, 'hello assistant')

      const dedupe = await MessageDedupeKey.findByOrFail('externalMessageId', '501')
      assert.equal(dedupe.channel, 'telegram')
      assert.equal(dedupe.userId, user.id)
      assert.equal(dedupe.conversationId, conversation.id)
      assert.equal(dedupe.messageId, message.id)

      const outbox = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.inbound')
      assert.equal(outbox.userId, user.id)
      assert.equal(outbox.queue, 'interactive')
      assert.equal(outbox.payloadVersion, 1)
      assert.equal(outbox.payload.kind, 'text')
      assert.equal(outbox.payload.text, 'hello assistant')
      assert.equal(outbox.payload.channel, 'telegram')
      assert.equal(outbox.payload.externalUserId, '424242')
      assert.equal(outbox.payload.externalMessageId, '501')
      assert.equal(outbox.payload.conversationId, conversation.id)
      assert.equal(outbox.payload.messageId, message.id)
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC2: replaying the identical update returns 200 and writes no second message', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      await makeLinkedUser('webhook-ac2@test.local', '515151')
      const update = textUpdate(515151, 601)

      const first = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(update)
        .redirects(0)
      first.assertStatus(200)

      const replay = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(update)
        .redirects(0)
      replay.assertStatus(200)

      const messages = await Message.query()
      const dedupeKeys = await MessageDedupeKey.query()
      const outboxRows = await OutboxEntry.query()
      const conversations = await Conversation.query()
      assert.equal(messages.length, 1)
      assert.equal(dedupeKeys.length, 1)
      assert.equal(outboxRows.length, 1)
      assert.equal(conversations.length, 1)
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC3: a wrong or missing secret token gets 401 and writes nothing', async ({
    assert,
    client,
  }) => {
    await makeLinkedUser('webhook-ac3@test.local', '616161')
    const update = textUpdate(616161, 701)

    const wrong = await client
      .post('/telegram/webhook')
      .header(SECRET_HEADER, 'not-the-secret')
      .json(update)
      .redirects(0)
    wrong.assertStatus(401)

    const missing = await client.post('/telegram/webhook').json(update).redirects(0)
    missing.assertStatus(401)

    const messages = await Message.query()
    const dedupeKeys = await MessageDedupeKey.query()
    const conversations = await Conversation.query()
    const outboxRows = await OutboxEntry.query()
    assert.equal(messages.length, 0)
    assert.equal(dedupeKeys.length, 0)
    assert.equal(conversations.length, 0)
    assert.equal(outboxRows.length, 0)
  })

  test('AC4: a message from an unlinked account returns 200 and writes nothing (K035: an invalid /start code queues only the failure reply)', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(999999, 801, '/start some-code'))
        .redirects(0)

      response.assertStatus(200)

      const messages = await Message.query()
      const dedupeKeys = await MessageDedupeKey.query()
      const conversations = await Conversation.query()
      const outboxRows = await OutboxEntry.query()
      assert.equal(messages.length, 0)
      assert.equal(dedupeKeys.length, 0)
      assert.equal(conversations.length, 0)
      // K035: `/start <invalid-code>` from an unlinked sender queues the
      // generic failure outbound reply and nothing else; a non-/start
      // unlinked message still writes zero rows (covered in K035 spec).
      assert.equal(outboxRows.length, 1)
      assert.equal(outboxRows[0].jobName, 'channel.telegram.outbound')
      assert.equal(outboxRows[0].payload.kind, 'link_result')
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC5: a persistence failure gets 500 so Telegram redelivers, with nothing queued in memory', async ({
    assert,
    client,
    swap,
  }) => {
    await makeLinkedUser('webhook-ac5@test.local', '717171')

    const failingRecorder = {
      recordChannelMessage: async () => {
        throw new Error('simulated persistence failure')
      },
    }
    swap(ChannelMessageService, failingRecorder as unknown as ChannelMessageService)

    const update = textUpdate(717171, 901)
    const response = await client
      .post('/telegram/webhook')
      .header(SECRET_HEADER, WEBHOOK_SECRET)
      .json(update)
      .redirects(0)

    response.assertStatus(500)
    const messages = await Message.query()
    const outboxRows = await OutboxEntry.query()
    assert.equal(messages.length, 0)
    assert.equal(outboxRows.length, 0)
  })

  test('R1: the same external_message_id in two chats is stored twice (dedupe key includes the chat)', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      await makeLinkedUser('webhook-r1@test.local', '111111')
      await makeLinkedUser('webhook-r1-other@test.local', '222222')

      // Telegram message ids are unique per chat only (CH-11): both chats
      // legitimately send message_id 501.
      for (const externalUserId of [111111, 222222]) {
        const response = await client
          .post('/telegram/webhook')
          .header(SECRET_HEADER, WEBHOOK_SECRET)
          .json(textUpdate(externalUserId, 501, 'same id, different chat'))
          .redirects(0)
        response.assertStatus(200)
      }

      const messages = await Message.query()
      const dedupeKeys = await MessageDedupeKey.query()
      const outboxRows = await OutboxEntry.query()
      const conversations = await Conversation.query()
      assert.equal(messages.length, 2)
      assert.equal(dedupeKeys.length, 2)
      assert.equal(outboxRows.length, 2)
      assert.equal(conversations.length, 2)
      assert.deepEqual(dedupeKeys.map((key) => key.externalChatId).sort(), ['111111', '222222'])
    } finally {
      releaseOutboxHold()
    }
  })

  test('R5a: a callback update returns 200, writes no message row, and enqueues the callback payload', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const user = await makeLinkedUser('webhook-r5a@test.local', '333333')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json({
          update_id: 900000002,
          callback_query: {
            id: 'callback-900',
            from: { id: 333333, is_bot: false, first_name: 'Omar' },
            chat_instance: 'instance-1',
            data: 'approval:approve:42',
            message: {
              message_id: 777,
              from: { id: 999, is_bot: true, first_name: 'Agento' },
              chat: { id: 333333, type: 'private' },
              date: 1797638100,
              text: 'Approve?',
            },
          },
        })
        .redirects(0)

      response.assertStatus(200)

      const messages = await Message.query()
      assert.equal(messages.length, 0)

      // The dedupe row keys on the callback id (globally unique) and
      // carries the originating chat id in `external_chat_id`.
      const dedupe = await MessageDedupeKey.findByOrFail('externalMessageId', 'callback-900')
      assert.equal(dedupe.externalChatId, '333333')
      assert.equal(dedupe.userId, user.id)
      assert.isNull(dedupe.messageId)

      const outbox = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.inbound')
      assert.equal(outbox.payload.kind, 'callback')
      assert.equal(outbox.payload.callbackData, 'approval:approve:42')
      assert.equal(outbox.payload.callbackId, 'callback-900')
      assert.equal(outbox.payload.externalMessageId, '777')
      assert.isUndefined(outbox.payload.messageId)
    } finally {
      releaseOutboxHold()
    }
  })

  test('R3: a document update stores file identity in attachment_summary', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      await makeLinkedUser('webhook-r3@test.local', '444444')

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json({
          update_id: 900000003,
          message: {
            message_id: 1001,
            from: { id: 444444, is_bot: false, first_name: 'Omar' },
            chat: { id: 444444, type: 'private' },
            date: 1797638200,
            caption: 'the rental contract',
            document: {
              file_id: 'doc-file-id',
              file_unique_id: 'doc-unique-id',
              file_name: 'contract.pdf',
              mime_type: 'application/pdf',
              file_size: 999,
            },
          },
        })
        .redirects(0)

      response.assertStatus(200)

      const message = await Message.findByOrFail('externalMessageId', '1001')
      assert.equal(message.inputType, 'file')
      assert.equal(message.content, 'the rental contract')
      assert.deepEqual(message.attachmentSummary, {
        file_name: 'contract.pdf',
        mime_type: 'application/pdf',
        file_id: 'doc-file-id',
        file_unique_id: 'doc-unique-id',
      })
    } finally {
      releaseOutboxHold()
    }
  })

  test('R5b: an unconfigured webhook secret fails closed with 503 and writes nothing', async ({
    assert,
    client,
  }) => {
    await makeLinkedUser('webhook-r5b@test.local', '555555')

    const configuredSecret = env.get('TELEGRAM_WEBHOOK_SECRET')
    try {
      // `env.set(key, undefined)` alone would leave the string "undefined"
      // in `process.env`, which `env.get` then returns unconverted — delete
      // the process value too so the lookup is genuinely unset.
      env.set('TELEGRAM_WEBHOOK_SECRET', undefined)
      delete process.env.TELEGRAM_WEBHOOK_SECRET

      const response = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, WEBHOOK_SECRET)
        .json(textUpdate(555555, 1101))
        .redirects(0)

      response.assertStatus(503)
    } finally {
      env.set('TELEGRAM_WEBHOOK_SECRET', configuredSecret)
    }

    const messages = await Message.query()
    const dedupeKeys = await MessageDedupeKey.query()
    const conversations = await Conversation.query()
    const outboxRows = await OutboxEntry.query()
    assert.equal(messages.length, 0)
    assert.equal(dedupeKeys.length, 0)
    assert.equal(conversations.length, 0)
    assert.equal(outboxRows.length, 0)
  })
})
