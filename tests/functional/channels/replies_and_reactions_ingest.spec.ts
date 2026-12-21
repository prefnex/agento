import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import MessageReaction from '#models/message_reaction'
import OutboxEntry from '#models/outbox_entry'
import {
  ChannelSender,
  type EditTextOptions,
  type SendTextOptions,
} from '#contracts/channel_sender'
import AssistantRunService from '#services/conversations/assistant_run_service'
import ConversationService from '#services/conversations/conversation_service'
import MessageReactionService from '#services/conversations/message_reaction_service'
import ChatsService from '#services/chats/chats_service'

/**
 * K083 / K084 / K085 through the real Telegram webhook, the real
 * repositories and the database: replies are linked or quoted, inbound
 * reactions replace the user's set, nothing crosses users, and the
 * assistant's reaction is stored once per message and mirrored through
 * the outbound queue.
 */

const WEBHOOK_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'

type Cleanup = (callback: () => void | Promise<void>) => void

async function makeLinkedUser(email: string, externalId: string): Promise<User> {
  const user = await User.create({
    fullName: 'Reply User',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Reply User',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  return user
}

/**
 * Keeps ingested outbox rows pending and assertable (the real enqueue
 * deletes each row once queued, QL-20) and records every enqueue.
 */
async function holdQueue(cleanup: Cleanup) {
  const calls: Array<{ jobName: string; payload: Record<string, unknown> }> = []
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = (async (jobName: string, payload: unknown) => {
    calls.push({ jobName, payload: payload as Record<string, unknown> })
    throw new Error('test hold: keep the outbox row pending')
  }) as typeof queue.enqueue
  cleanup(() => {
    queue.enqueue = originalEnqueue
  })
  return calls
}

let updateSeq = 910_000_000

function textUpdate(
  externalUserId: number,
  messageId: number,
  text: string,
  replyTo?: { messageId: number; text: string; quote?: string }
) {
  const chat = { id: externalUserId, type: 'private' }
  const from = { id: externalUserId, is_bot: false, first_name: 'Omar' }
  return {
    update_id: ++updateSeq,
    message: {
      message_id: messageId,
      from,
      chat,
      date: 1797638000,
      text,
      ...(replyTo?.quote ? { quote: { text: replyTo.quote, position: 0 } } : {}),
      ...(replyTo
        ? {
            reply_to_message: {
              message_id: replyTo.messageId,
              from,
              chat,
              date: 1797637900,
              text: replyTo.text,
            },
          }
        : {}),
    },
  }
}

function reactionUpdate(
  externalUserId: number,
  messageId: number,
  reactions: Array<
    { type: 'emoji'; emoji: string } | { type: 'custom_emoji'; custom_emoji_id: string }
  >,
  updateId = ++updateSeq
) {
  return {
    update_id: updateId,
    message_reaction: {
      chat: { id: externalUserId, type: 'private' },
      message_id: messageId,
      user: { id: externalUserId, is_bot: false, first_name: 'Omar' },
      date: 1797638100,
      old_reaction: [],
      new_reaction: reactions,
    },
  }
}

async function postUpdate(client: any, update: unknown) {
  const response = await client
    .post('/telegram/webhook')
    .header(SECRET_HEADER, WEBHOOK_SECRET)
    .json(update)
    .redirects(0)
  response.assertStatus(200)
}

/** A stored assistant message that was delivered to Telegram as `externalId`. */
async function storeAssistantMessage(user: User, content: string, externalId: string) {
  const conversation = await Conversation.query()
    .where('userId', user.id)
    .where('kind', 'channel')
    .firstOrFail()
  return Message.create({
    userId: user.id,
    conversationId: conversation.id,
    role: 'assistant',
    inputType: 'text',
    channel: 'telegram',
    content,
    externalMessageId: externalId,
    attachmentSummary: null,
  })
}

function reactionsOf(messageId: string) {
  return MessageReaction.query().where('messageId', messageId).orderBy('createdAt', 'asc')
}

class ReactionSender extends ChannelSender {
  reactions: Array<{ chatId: string; messageId: string; emoji: string | null }> = []
  async sendText(_chatId: string, _text: string, _options?: SendTextOptions) {
    return { externalMessageId: '1' }
  }
  async editText(_c: string, _m: string, _t: string, _o?: EditTextOptions) {}
  async sendTyping(_chatId: string) {}
  async deleteMessage(_chatId: string, _messageId: string) {}
  async setReaction(chatId: string, messageId: string, emoji: string | null) {
    this.reactions.push({ chatId, messageId, emoji })
  }
  allowedReactions() {
    return ['👍', '❤', '🔥']
  }
}

test.group('Replies and reactions ingest (K083/K084)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('K083 AC1: a reply to a stored user or assistant message links reply_to_message_id', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const user = await makeLinkedUser('k083-ac1@test.local', '830001')
    await postUpdate(client, textUpdate(830001, 10, 'ممكن نربط تيليجرام بدون دومين؟'))
    const original = await Message.findByOrFail('externalMessageId', '10')
    const assistant = await storeAssistantMessage(user, 'أيوه ممكن', '11')

    await postUpdate(
      client,
      textUpdate(830001, 12, 'ازاي', { messageId: 10, text: 'ممكن نربط تيليجرام بدون دومين؟' })
    )
    await postUpdate(client, textUpdate(830001, 13, 'وضح', { messageId: 11, text: 'أيوه ممكن' }))

    const toUser = await Message.findByOrFail('externalMessageId', '12')
    assert.equal(toUser.replyToMessageId, original.id)
    assert.isNull(toUser.replyQuote)
    const toAssistant = await Message.findByOrFail('externalMessageId', '13')
    assert.equal(toAssistant.replyToMessageId, assistant.id)
  })

  test("K083 AC2: a reply to an unknown message keeps Telegram's excerpt in reply_quote", async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    await makeLinkedUser('k083-ac2@test.local', '830002')
    await postUpdate(
      client,
      textUpdate(830002, 20, 'اشرح ده', {
        messageId: 5,
        text: 'a long message nobody stored here',
        quote: 'nobody stored',
      })
    )

    const reply = await Message.findByOrFail('externalMessageId', '20')
    assert.isNull(reply.replyToMessageId)
    assert.equal(reply.replyQuote, 'nobody stored')
  })

  test('K083 AC6: reply lookups never cross users with identical external IDs', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const userA = await makeLinkedUser('k083-ac6a@test.local', '830061')
    const userB = await makeLinkedUser('k083-ac6b@test.local', '830062')
    await postUpdate(client, textUpdate(830061, 30, 'A original'))
    await postUpdate(client, textUpdate(830062, 30, 'B original'))
    await postUpdate(client, textUpdate(830062, 31, 'reply', { messageId: 30, text: 'B original' }))

    const bOriginal = await Message.query()
      .where('userId', userB.id)
      .where('externalMessageId', '30')
      .firstOrFail()
    const aOriginal = await Message.query()
      .where('userId', userA.id)
      .where('externalMessageId', '30')
      .firstOrFail()
    const reply = await Message.query()
      .where('userId', userB.id)
      .where('externalMessageId', '31')
      .firstOrFail()
    assert.equal(reply.replyToMessageId, bOriginal.id)
    assert.notEqual(reply.replyToMessageId, aOriginal.id)
  })

  test('K084 AC1/AC4: a reaction stores the set, a later update replaces it, removal clears it, and nothing is queued', async ({
    assert,
    client,
    cleanup,
  }) => {
    const enqueues = await holdQueue(cleanup)
    const user = await makeLinkedUser('k084-ac1@test.local', '840001')
    await postUpdate(client, textUpdate(840001, 40, 'hello'))
    const assistant = await storeAssistantMessage(user, 'hi there', '41')
    const outboxBefore = await OutboxEntry.query().count('* as total')
    const messagesBefore = await Message.query().count('* as total')
    const enqueuesBefore = enqueues.length

    await postUpdate(client, reactionUpdate(840001, 41, [{ type: 'emoji', emoji: '👍' }]))
    let rows = await reactionsOf(assistant.id)
    assert.deepEqual(
      rows.map((r) => [r.actor, r.emoji]),
      [['user', '👍']]
    )

    await postUpdate(
      client,
      reactionUpdate(840001, 41, [
        { type: 'emoji', emoji: '🔥' },
        { type: 'emoji', emoji: '❤' },
      ])
    )
    rows = await reactionsOf(assistant.id)
    assert.sameMembers(
      rows.map((r) => r.emoji),
      ['🔥', '❤']
    )

    await postUpdate(client, reactionUpdate(840001, 41, []))
    rows = await reactionsOf(assistant.id)
    assert.lengthOf(rows, 0)

    // AC4: no assistant run, nothing sent: no outbox row, no new message.
    const outboxAfter = await OutboxEntry.query().count('* as total')
    const messagesAfter = await Message.query().count('* as total')
    assert.equal(outboxAfter[0].$extras.total, outboxBefore[0].$extras.total)
    assert.equal(messagesAfter[0].$extras.total, messagesBefore[0].$extras.total)
    assert.equal(enqueues.length, enqueuesBefore)
  })

  test('K084 AC2: a custom emoji reaction is stored with custom_emoji_id and a fallback', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    await makeLinkedUser('k084-ac2@test.local', '840002')
    await postUpdate(client, textUpdate(840002, 50, 'hello'))
    const target = await Message.findByOrFail('externalMessageId', '50')

    await postUpdate(
      client,
      reactionUpdate(840002, 50, [{ type: 'custom_emoji', custom_emoji_id: '5368324170671202286' }])
    )
    const [row] = await reactionsOf(target.id)
    assert.isNull(row.emoji)
    assert.equal(row.customEmojiId, '5368324170671202286')
    assert.isNotEmpty(row.fallback)
  })

  test('K084 AC3: the same update_id delivered twice changes nothing the second time', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    await makeLinkedUser('k084-ac3@test.local', '840003')
    await postUpdate(client, textUpdate(840003, 60, 'hello'))
    const target = await Message.findByOrFail('externalMessageId', '60')

    const first = reactionUpdate(840003, 60, [{ type: 'emoji', emoji: '👍' }], 920_000_001)
    await postUpdate(client, first)
    // A newer reaction, then the first update redelivered: the stale
    // redelivery must not bring 👍 back.
    await postUpdate(client, reactionUpdate(840003, 60, [{ type: 'emoji', emoji: '🔥' }]))
    await postUpdate(client, first)

    const rows = await reactionsOf(target.id)
    assert.deepEqual(
      rows.map((r) => r.emoji),
      ['🔥']
    )
  })

  test("K084 AC7: a reaction from an unlinked account or on another user's message stores nothing", async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    await makeLinkedUser('k084-ac7a@test.local', '840071')
    await makeLinkedUser('k084-ac7b@test.local', '840072')
    await postUpdate(client, textUpdate(840071, 70, 'A message'))

    // Unlinked Telegram account reacting to message 70.
    await postUpdate(client, reactionUpdate(849999, 70, [{ type: 'emoji', emoji: '👍' }]))
    // User B reacting to an ID that only exists for user A.
    await postUpdate(client, reactionUpdate(840072, 70, [{ type: 'emoji', emoji: '🔥' }]))

    const total = await MessageReaction.query().count('* as total')
    assert.equal(Number(total[0].$extras.total), 0)
  })

  test('K084 AC9: deleting the conversation or the account deletes its reactions', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const userA = await makeLinkedUser('k084-ac9a@test.local', '840091')
    const userB = await makeLinkedUser('k084-ac9b@test.local', '840092')
    await postUpdate(client, textUpdate(840091, 90, 'A'))
    await postUpdate(client, textUpdate(840092, 90, 'B'))
    await postUpdate(client, reactionUpdate(840091, 90, [{ type: 'emoji', emoji: '👍' }]))
    await postUpdate(client, reactionUpdate(840092, 90, [{ type: 'emoji', emoji: '👍' }]))
    assert.lengthOf(await MessageReaction.query(), 2)

    const conversations = await app.container.make(ConversationService)
    const conversationA = await Conversation.query().where('userId', userA.id).firstOrFail()
    await db.transaction((trx) =>
      conversations.deleteConversationsInTransaction(userA.id, [conversationA.id], trx)
    )
    assert.lengthOf(await MessageReaction.query().where('userId', userA.id), 0)
    assert.lengthOf(await MessageReaction.query().where('userId', userB.id), 1)

    await userB.delete()
    assert.lengthOf(await MessageReaction.query().where('userId', userB.id), 0)
  })

  test('K084-R2: deleting messages (erasure, feed seed) deletes their reactions in the same transaction', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const user = await makeLinkedUser('k084-r2@test.local', '840095')
    await postUpdate(client, textUpdate(840095, 95, 'erase me'))
    await postUpdate(client, textUpdate(840095, 96, 'keep me'))
    const erased = await Message.findByOrFail('externalMessageId', '95')
    const kept = await Message.findByOrFail('externalMessageId', '96')
    await postUpdate(client, reactionUpdate(840095, 95, [{ type: 'emoji', emoji: '👍' }]))
    await postUpdate(client, reactionUpdate(840095, 96, [{ type: 'emoji', emoji: '🔥' }]))

    const conversations = await app.container.make(ConversationService)
    await db.transaction((trx) =>
      conversations.deleteMessagesInTransaction(user.id, [erased.id], trx)
    )

    assert.lengthOf(await reactionsOf(erased.id), 0)
    assert.lengthOf(await reactionsOf(kept.id), 1)
  })

  test('K083 AC4 / K084 AC5: the model history carries the reply block and the reaction marker', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const user = await makeLinkedUser('k083-ac4@test.local', '830004')
    await postUpdate(client, textUpdate(830004, 100, 'ممكن نربط تيليجرام بدون دومين؟'))
    const assistant = await storeAssistantMessage(user, 'أيوه، بالـpolling', '101')
    await postUpdate(
      client,
      textUpdate(830004, 102, 'ازاي', { messageId: 100, text: 'ممكن نربط تيليجرام بدون دومين؟' })
    )
    await postUpdate(client, reactionUpdate(830004, 101, [{ type: 'emoji', emoji: '👍' }]))

    const runs = await app.container.make(AssistantRunService)
    const conversation = await Conversation.findByOrFail('id', assistant.conversationId)
    const messages = (await (runs as any).buildMessages(
      user.id,
      conversation.id,
      conversation.kind,
      ''
    )) as Array<{ role: string; content: unknown }>
    const texts = messages.map((m) => (typeof m.content === 'string' ? m.content : ''))

    const replyTurn = texts.find((t) => t.includes('ازاي') && t.includes('In reply to'))
    assert.exists(replyTurn, 'the reply turn carries the "In reply to" block')
    assert.include(replyTurn!, 'ممكن نربط تيليجرام بدون دومين؟')

    const reactedTurn = texts.find((t) => t.includes('أيوه، بالـpolling'))
    assert.include(reactedTurn!, '[user reacted: 👍]')
  })

  test('K083 AC5 / K084 AC6 / K085 AC6: the web chat page carries the quote and reaction chips by actor', async ({
    assert,
    client,
    cleanup,
  }) => {
    await holdQueue(cleanup)
    const user = await makeLinkedUser('k083-ac5@test.local', '830005')
    await postUpdate(client, textUpdate(830005, 110, 'السؤال الأول'))
    const original = await Message.findByOrFail('externalMessageId', '110')
    await postUpdate(
      client,
      textUpdate(830005, 111, 'ازاي', { messageId: 110, text: 'السؤال الأول' })
    )
    await postUpdate(client, reactionUpdate(830005, 110, [{ type: 'emoji', emoji: '🔥' }]))
    await db.transaction(async (trx) => {
      await MessageReaction.create(
        {
          userId: user.id,
          conversationId: original.conversationId,
          messageId: original.id,
          messageCreatedAt: original.createdAt,
          channel: 'telegram',
          actor: 'assistant',
          emoji: '👍',
          customEmojiId: null,
          fallback: '👍',
        },
        { client: trx }
      )
    })

    const chats = await app.container.make(ChatsService)
    const page = await chats.getHistoryPage(user.id, original.conversationId)
    const first = page.messages.find((m) => m.id === original.id)!
    const reply = page.messages.find((m) => m.content === 'ازاي')!

    assert.isNull(first.replyTo, 'a normal message has no quote')
    assert.deepEqual(reply.replyTo, { id: original.id, role: 'user', excerpt: 'السؤال الأول' })
    assert.sameDeepMembers(first.reactions, [
      { actor: 'user', emoji: '🔥', fallback: '🔥' },
      { actor: 'assistant', emoji: '👍', fallback: '👍' },
    ])
    assert.deepEqual(reply.reactions, [])
  })
})

test.group('Assistant reactions storage (K085)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  async function setup(client: any, cleanup: Cleanup, email: string, externalId: number) {
    const enqueues = await holdQueue(cleanup)
    const sender = new ReactionSender()
    app.container.swap(ChannelSender, () => sender)
    cleanup(() => app.container.restore(ChannelSender))
    const user = await makeLinkedUser(email, String(externalId))
    await postUpdate(client, textUpdate(externalId, 200, 'صباح الخير'))
    const target = await Message.findByOrFail('externalMessageId', '200')
    const service = await app.container.make(MessageReactionService)
    const actor = { userId: user.id, via: 'channel' as const }
    return { enqueues, user, target, service, actor }
  }

  test('K085 AC1: the assistant reaction is stored as actor assistant and queued for the channel', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { enqueues, target, service, actor } = await setup(
      client,
      cleanup,
      'k085-ac1@test.local',
      850001
    )
    const before = enqueues.length

    const result = await service.reactAsAssistant(actor, target.conversationId, null, '👍')

    assert.equal(result.outcome, 'reacted')
    const rows = await reactionsOf(target.id)
    assert.deepEqual(
      rows.map((r) => [r.actor, r.emoji]),
      [['assistant', '👍']]
    )
    const queued = enqueues.slice(before)
    assert.lengthOf(queued, 1)
    assert.equal(queued[0].payload.kind, 'reaction')
    assert.equal(queued[0].payload.editMessageId, '200')
    assert.equal(queued[0].payload.reactionEmoji, '👍')
  })

  test('K085 AC2: an emoji outside the allowed list returns not_allowed and stores or queues nothing', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { enqueues, target, service, actor } = await setup(
      client,
      cleanup,
      'k085-ac2@test.local',
      850002
    )
    const before = enqueues.length

    const result = await service.reactAsAssistant(actor, target.conversationId, null, '👋')

    assert.equal(result.outcome, 'not_allowed')
    assert.lengthOf(await reactionsOf(target.id), 0)
    assert.equal(enqueues.length, before)
  })

  test('K085 AC3: a second assistant reaction replaces the first', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { target, service, actor } = await setup(client, cleanup, 'k085-ac3@test.local', 850003)

    await service.reactAsAssistant(actor, target.conversationId, null, '👍')
    await service.reactAsAssistant(actor, target.conversationId, null, '🔥')

    const rows = await reactionsOf(target.id)
    assert.deepEqual(
      rows.map((r) => [r.actor, r.emoji]),
      [['assistant', '🔥']]
    )
  })
})
