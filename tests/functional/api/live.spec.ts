import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import transmit from '@adonisjs/transmit/services/main'
import transmitConfig from '#config/transmit'
import AiGateway, { type AiStreamTextResult } from '#contracts/ai_gateway'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { liveChannelForUser } from '#contracts/live_updates'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import { assistantTurnJob } from '#jobs/conversations/assistant_turn_job'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import ChannelMessageService from '#services/conversations/channel_message_service'
import ConversationService from '#services/conversations/conversation_service'
import LiveSessionService from '#services/live/live_session_service'
import PersonalizationService from '#services/personalization/personalization_service'
import { api, apiSignIn } from '#tests/helpers/api'
import { listenLive, openLive, waitUntil } from '#tests/helpers/live'

const LIVE = '/api/v1/live'
const openStreams = () => transmit.getManager().getAllSubscribers().size
const timers = () => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length

async function setup(email: string) {
  const user = await User.create({
    fullName: 'App Live Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  const conversations = await app.container.make(ConversationService)
  const main = await conversations.getOrProvisionMain(user.id)
  const { token, deviceId } = await apiSignIn(user)
  return { user, main, token, deviceId, channel: liveChannelForUser(user.id) }
}

/** Streams the given chunks, slowly enough to pass the 250 ms draft throttle. */
class SlowGateway extends AiGateway {
  constructor(
    private chunks: string[],
    private beforeLast: () => Promise<void> = async () => {}
  ) {
    super()
  }

  async streamText(): Promise<AiStreamTextResult> {
    const { chunks, beforeLast } = this
    async function* textStream() {
      for (const [index, chunk] of chunks.entries()) {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, 300))
        if (index === chunks.length - 1) await beforeLast()
        yield chunk
      }
    }
    return {
      textStream: textStream(),
      usage: Promise.resolve({
        inputTokens: 1,
        outputTokens: 1,
        cachedTokens: 0,
        modelId: 'fake-model',
        providerId: 'fake-provider',
        providerCostUsd: 0,
        viaByok: false,
        fallbackUsed: false,
      }),
      toolCalls: Promise.resolve([]),
    }
  }

  async generateText(): Promise<never> {
    throw new Error('generateText is not used here')
  }

  async embed(): Promise<never> {
    throw new Error('embed is not used here')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

test.group('API live stream (K098, T109)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    const queue = await app.container.make('queue')
    const original = queue.enqueue.bind(queue)
    queue.enqueue = (async () => ({ id: 'recorded-job' })) as unknown as typeof queue.enqueue
    app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
    return () => {
      queue.enqueue = original
      app.container.restore(ConversationLockStore)
      app.container.restore(AiGateway)
      app.container.restore(LiveSessionService)
    }
  })

  /** Checks a live connection every few milliseconds instead of every 30 seconds. */
  async function watchEvery(intervalMs: number) {
    const sessions = await app.container.make(LiveSessionService)
    sessions.setIntervalForTesting(intervalMs)
    app.container.swap(LiveSessionService, () => sessions)
  }

  /** Runs the turn a sent message queued, with the typing pause already over. */
  async function runTurn(userId: string, conversationId: string, messageId: string) {
    await Message.query()
      .where('id', messageId)
      .update({ createdAt: DateTime.now().minus({ seconds: 5 }).toJSDate() })
    await assistantTurnJob.handle(
      { userId, conversationId, triggerMessageId: messageId },
      { version: 1 }
    )
  }

  test('AC1: the reply grows on the stream, then is stored whole (OVR-41)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, main, token } = await setup('live-reply@test.local')
    app.container.swap(AiGateway, () => new SlowGateway(['صباح ', 'الخير ', 'يا أحمد']))
    const live = await listenLive(client, token, user.id)
    cleanup(live.disconnect)
    assert.equal(live.headers['content-type'], 'text/event-stream')
    assert.include(String(live.headers['cache-control']), 'no-transform')
    assert.isUndefined(live.headers['set-cookie'])

    const sent = await api(client, 'post', `/api/v1/conversations/${main.id}/messages`, {
      token,
      json: { text: 'صباح الخير', clientMessageId: randomUUID() },
    })
    await waitUntil(() => live.events.length === 1)
    await runTurn(user.id, main.id, sent.body().data.id)
    await waitUntil(() => live.events.at(-1).type === 'conversation.changed')

    const drafts = live.events.filter((event) => event.type === 'conversation.draft')
    assert.deepEqual(
      drafts.map((draft) => draft.text),
      ['صباح ', 'صباح الخير ', 'صباح الخير يا أحمد']
    )
    assert.lengthOf([...new Set(drafts.map((draft) => draft.taskId))], 1)

    const page = await api(client, 'get', `/api/v1/conversations/${main.id}/messages`, { token })
    const reply = page.body().data.messages.at(-1)
    assert.equal(reply.role, 'assistant')
    assert.equal(reply.content, 'صباح الخير يا أحمد')
  })

  test('AC2: a Telegram message and a new assistant name arrive (K091)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, token } = await setup('live-elsewhere@test.local')
    const live = await listenLive(client, token, user.id)
    cleanup(live.disconnect)

    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'live-api-tg',
      displayName: 'Live TG',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const channels = await app.container.make(ChannelMessageService)
    await channels.recordChannelMessage({
      userId: user.id,
      channelIdentityId: identity.id,
      message: {
        channel: 'telegram',
        externalUserId: 'live-api-tg',
        externalChatId: 'live-api-chat',
        externalMessageId: '1',
        kind: 'text',
        text: 'من تيليجرام',
      },
    })
    await waitUntil(() => live.events.length === 1)

    const personalization = await app.container.make(PersonalizationService)
    await personalization.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { assistantName: 'سارة' }
    )
    await waitUntil(() => live.events.length === 3)
    assert.sameDeepMembers(live.events.slice(1), [
      { type: 'assistant.changed' },
      { type: 'account.changed', area: 'assistant' },
    ])
  })

  test('AC3: an event published by another process arrives through Redis (RT-05)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, token, channel } = await setup('live-redis@test.local')
    const live = await listenLive(client, token, user.id)
    cleanup(live.disconnect)

    // What a worker does: it publishes to Redis and holds no stream itself.
    const publisher = (transmitConfig.transport!.driver as () => any)()
    cleanup(() => publisher.disconnect())
    publisher.setId('another-process')
    await publisher.publish('transmit::broadcast', {
      type: 1,
      channel,
      payload: { type: 'assistant.changed' },
    })
    await waitUntil(() => live.events.length === 1)
    assert.deepEqual(live.events, [{ type: 'assistant.changed' }])
  })

  test('AC4: no token, no stream; and nobody reaches another user (RT-02)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const owner = await setup('live-owner@test.local')
    const other = await setup('live-other@test.local')
    const live = await listenLive(client, owner.token, owner.user.id)
    // Another user opens a stream with the very same uid.
    const sameUid = await openLive(other.token, live.uid)
    cleanup(() => {
      live.disconnect()
      sameUid.disconnect()
    })

    const uid = randomUUID()
    for (const [method, path] of [
      ['get', `${LIVE}?uid=${uid}`],
      ['post', `${LIVE}/subscribe`],
      ['post', `${LIVE}/unsubscribe`],
    ] as const) {
      const json = method === 'post' ? { uid, channel: owner.channel } : undefined
      const response = await api(client, method, path, { json })
      response.assertStatus(401)
    }
    const badUid = await api(client, 'get', `${LIVE}?uid=1`, { token: owner.token })
    badUid.assertStatus(422)

    for (const action of ['subscribe', 'unsubscribe']) {
      for (const channel of [owner.channel, 'users/live', 'anything']) {
        const refused = await api(client, 'post', `${LIVE}/${action}`, {
          token: other.token,
          json: { uid: live.uid, channel },
        })
        refused.assertStatus(403)
        assert.equal(refused.body().errors[0].code, 'E_AUTHORIZATION_FAILURE')
      }
    }

    // Their own channel on the owner's uid changes only their own stream.
    const json = { uid: live.uid, channel: other.channel }
    await api(client, 'post', `${LIVE}/subscribe`, { token: other.token, json })
    transmit.broadcast(other.channel, { type: 'assistant.changed' })
    transmit.broadcast(owner.channel, { type: 'conversation.changed', conversationId: uid })
    await waitUntil(() => live.events.length > 0 && sameUid.events.length > 0)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(live.events, [{ type: 'conversation.changed', conversationId: uid }])
    assert.deepEqual(sameUid.events, [{ type: 'assistant.changed' }])

    // And the owner can stop listening.
    await api(client, 'post', `${LIVE}/unsubscribe`, {
      token: owner.token,
      json: { uid: live.uid, channel: owner.channel },
    })
    assert.lengthOf(transmit.getSubscribersFor(owner.channel), 0)
  })

  test('AC5: signing the device out closes its stream only (API-31)', async ({
    assert,
    client,
    cleanup,
  }) => {
    await watchEvery(50)
    const { user, token, deviceId } = await setup('live-revoked@test.local')
    const second = await apiSignIn(user)
    const revoked = await listenLive(client, token, user.id)
    const kept = await listenLive(client, second.token, user.id)
    cleanup(kept.disconnect)
    await waitUntil(() => revoked.pings() >= 2)
    assert.isFalse(revoked.isClosed())

    const devices = await app.container.make(DeviceService)
    await devices.revokeDevice({ userId: user.id, via: 'dashboard' }, deviceId, null)
    await waitUntil(() => revoked.isClosed())
    const pings = kept.pings()
    await waitUntil(() => kept.pings() >= pings + 2)
    assert.isFalse(kept.isClosed())
    await assert.rejects(() => openLive(token), 'the stream answered 401')
  })

  test('AC6: after a drop in the middle of a reply, the app reads it whole (API-32)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, main, token } = await setup('live-dropped@test.local')
    const first = await listenLive(client, token, user.id)
    let second: Awaited<ReturnType<typeof listenLive>> | undefined
    cleanup(() => second?.disconnect())
    const reconnect = async () => {
      first.disconnect()
      await waitUntil(() => openStreams() === 0)
      second = await listenLive(client, token, user.id)
    }
    app.container.swap(AiGateway, () => new SlowGateway(['one ', 'two ', 'three'], reconnect))

    const sent = await api(client, 'post', `/api/v1/conversations/${main.id}/messages`, {
      token,
      json: { text: 'count', clientMessageId: randomUUID() },
    })
    await runTurn(user.id, main.id, sent.body().data.id)
    await waitUntil(() => second!.events.at(-1)?.type === 'conversation.changed')
    assert.equal(
      second!.events.find((event) => event.type === 'conversation.draft').text,
      'one two three'
    )
    const page = await api(client, 'get', `/api/v1/conversations/${main.id}/messages`, { token })
    assert.equal(page.body().data.messages.at(-1).content, 'one two three')
  })

  test('AC8: 100 connections leave no stream and no timer behind', async ({ assert, client }) => {
    const { user, token } = await setup('live-leak@test.local')
    const warmUp = await listenLive(client, token, user.id)
    warmUp.disconnect()
    await waitUntil(() => openStreams() === 0)
    const before = timers()

    for (let round = 0; round < 10; round++) {
      const streams = await Promise.all(Array.from({ length: 10 }, () => openLive(token)))
      assert.equal(openStreams(), 10)
      assert.isAtLeast(timers(), 10)
      for (const stream of streams) stream.disconnect()
      await waitUntil(() => openStreams() === 0)
    }
    await waitUntil(() => timers() <= before)
  })
})
