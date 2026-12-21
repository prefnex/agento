import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import OutboxEntry from '#models/outbox_entry'
import ConversationService from '#services/conversations/conversation_service'
import WebChatService from '#services/conversations/web_chat_service'
import { webChatTextValidator } from '#validators/conversations/web_chat'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'

const PASSWORD = 'secret-password'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Web Chat Tester',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

interface EnqueueCall {
  jobName: string
  payload: Record<string, unknown>
  options: Record<string, unknown>
}

/**
 * Records real queue enqueues (the outbox row deletes itself after a
 * successful enqueue, so the dispatch is asserted at the queue seam —
 * the assistant_run.spec.ts pattern).
 */
async function recordEnqueues(): Promise<{ calls: EnqueueCall[]; restore: () => void }> {
  const calls: EnqueueCall[] = []
  const queue = await app.container.make('queue')
  const original = queue.enqueue.bind(queue)
  queue.enqueue = (async (jobName: string, payload: unknown, options?: Record<string, unknown>) => {
    calls.push({ jobName, payload: payload as Record<string, unknown>, options: options ?? {} })
    return { id: 'recorded-job' } as never
  }) as typeof queue.enqueue
  return {
    calls,
    restore: () => {
      queue.enqueue = original
    },
  }
}

async function waitForEnqueue(calls: EnqueueCall[]): Promise<void> {
  for (let attempt = 0; attempt < 200 && calls.length === 0; attempt++) {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 5)
    await promise
  }
}

async function makeIdentity(user: User, externalId: string): Promise<ChannelIdentity> {
  return ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Web Chat TG',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
}

test.group('WebChatService (K089)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('main conversation: text is stored and the turn is enqueued with the burst debounce', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-main@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendText(actorFor(user), main.id, 'ذكرني بعد 5 دقايق')
      await waitForEnqueue(recorder.calls)

      assert.equal(message.role, 'user')
      assert.equal(message.inputType, 'text')
      assert.isNull(message.channel)
      assert.equal(message.content, 'ذكرني بعد 5 دقايق')

      assert.lengthOf(recorder.calls, 1)
      assert.equal(recorder.calls[0].jobName, 'assistant.turn')
      assert.equal(recorder.calls[0].payload.userId, user.id)
      assert.equal(recorder.calls[0].payload.conversationId, main.id)
      assert.equal(recorder.calls[0].payload.triggerMessageId, message.id)
      assert.equal(recorder.calls[0].options.delay, 2000)
    } finally {
      recorder.restore()
    }
  })

  test('side conversation: text is stored and enqueued the same way', async ({ assert }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-side@test.local')
    const side = await conversations.createSideConversation(actorFor(user), { title: 'Trip' })
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendText(actorFor(user), side.id, 'ابعته')
      await waitForEnqueue(recorder.calls)

      assert.equal(message.conversationId, side.id)
      assert.lengthOf(recorder.calls, 1)
      assert.equal(recorder.calls[0].jobName, 'assistant.turn')
      assert.lengthOf(await Message.query().where('conversation_id', side.id), 1)
    } finally {
      recorder.restore()
    }
  })

  test('channel and temporary conversations refuse web text as not-found, storing nothing', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-refused@test.local')
    const actor = actorFor(user)

    const identity = await makeIdentity(user, 'webchat-refused-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const temporary = await conversations.createTemporaryConversation(actor)

    await assert.rejects(
      () => service.sendText(actor, channel.id, 'hi'),
      ConversationNotFoundException
    )
    await assert.rejects(
      () => service.sendText(actor, temporary.id, 'hi'),
      ConversationNotFoundException
    )
    assert.lengthOf(await Message.query().where('user_id', user.id), 0)
    assert.lengthOf(await OutboxEntry.query().where('user_id', user.id), 0)
  })

  test("another user's conversation is refused as not-found", async ({ assert }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const owner = await makeUser('webchat-owner@test.local')
    const stranger = await makeUser('webchat-stranger@test.local')
    const main = await conversations.getOrProvisionMain(owner.id)

    await assert.rejects(
      () => service.sendText(actorFor(stranger), main.id, 'hi'),
      ConversationNotFoundException
    )
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
    assert.lengthOf(await OutboxEntry.query().where('user_id', stranger.id), 0)
  })

  test('validator: empty, whitespace-only and over-4096 texts are rejected; valid text is trimmed', async ({
    assert,
  }) => {
    await assert.rejects(() => webChatTextValidator.validate({ text: '' }))
    await assert.rejects(() => webChatTextValidator.validate({ text: '   ' }))
    await assert.rejects(() => webChatTextValidator.validate({ text: 'x'.repeat(4097) }))
    const ok = await webChatTextValidator.validate({ text: '  hello  ' })
    assert.equal(ok.text, 'hello')
    const atLimit = await webChatTextValidator.validate({ text: 'x'.repeat(4096) })
    assert.lengthOf(atLimit.text, 4096)
  })
})
