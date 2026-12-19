import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import OutboundDeliveryService, {
  EmptyStreamError,
  InvalidOutboundButtonsError,
  StreamFailedError,
  UnsupportedChannelError,
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import {
  ChannelSender,
  PermanentChannelError,
  TransientChannelError,
  splitMessageText,
  type EditTextOptions,
  type SendTextOptions,
} from '#contracts/channel_sender'
import { outboundChatKey } from '#contracts/outbound_state_store'
import RedisOutboundStateStore from '#integrations/queue/redis_outbound_state_store'
import queueConfig from '#config/queue'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'

interface EnqueueCall {
  jobName: string
  payload: Record<string, unknown>
  options: Record<string, unknown>
}

interface SenderCall {
  method: 'sendText' | 'editText'
  externalChatId: string
  text: string
  externalMessageId?: string
  options?: SendTextOptions | EditTextOptions
  at: number
}

class RecordingSender extends ChannelSender {
  calls: SenderCall[] = []
  now: () => number = () => 0
  /** Transient sendText failures to raise before succeeding. */
  transientSendFailures = 0
  /** When set, every editText throws this error. */
  editError: Error | null = null

  async sendText(externalChatId: string, text: string, options?: SendTextOptions) {
    this.calls.push({ method: 'sendText', externalChatId, text, options, at: this.now() })
    if (this.transientSendFailures > 0) {
      this.transientSendFailures--
      throw new TransientChannelError({ retryAfterMs: 300, code: 429 })
    }
    return { externalMessageId: '77' }
  }

  async editText(
    externalChatId: string,
    externalMessageId: string,
    text: string,
    options?: EditTextOptions
  ) {
    this.calls.push({
      method: 'editText',
      externalChatId,
      text,
      externalMessageId,
      options,
      at: this.now(),
    })
    if (this.editError) {
      throw this.editError
    }
  }

  async sendTyping() {}

  async deleteMessage() {}
}

async function makeIdentity(
  overrides: Partial<{
    notificationsEnabled: boolean
    approvalsEnabled: boolean
    externalId: string
  }> = {}
): Promise<OutboundIdentity> {
  const user = await User.create({
    fullName: 'Outbound User',
    email: `outbound-${Math.random().toString(36).slice(2)}@k036-test.local`,
    password: 'secret-password',
  })
  const identity = await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId: overrides.externalId ?? '555',
    displayName: null,
    notificationsEnabled: overrides.notificationsEnabled ?? true,
    approvalsEnabled: overrides.approvalsEnabled ?? true,
    linkedAt: DateTime.now(),
  })
  return {
    id: identity.id,
    userId: identity.userId,
    channel: identity.channel,
    externalId: identity.externalId,
    notificationsEnabled: identity.notificationsEnabled,
    approvalsEnabled: identity.approvalsEnabled,
  }
}

type Cleanup = (callback: () => void | Promise<void>) => void

/** Records BullMQ enqueues instead of touching Redis (outbox rows still written). */
function recordEnqueues(cleanup: Cleanup) {
  return (async () => {
    const calls: EnqueueCall[] = []
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async (
      jobName: string,
      payload: unknown,
      options?: Record<string, unknown>
    ) => {
      calls.push({
        jobName,
        payload: payload as Record<string, unknown>,
        options: options ?? {},
      })
      // Hermetic: the outbox row is deleted after enqueue, exactly as
      // with the real queue, but nothing reaches Redis.
      return { id: 'recorded-job' } as never
    }) as typeof queue.enqueue
    cleanup(() => {
      queue.enqueue = originalEnqueue
    })
    return calls
  })()
}

async function makeService(cleanup: Cleanup) {
  const sender = new RecordingSender()
  const store = new InMemoryOutboundStateStore()
  app.container.swap(ChannelSender, () => sender)
  app.container.swap(OutboundStateStore, () => store)
  cleanup(() => {
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
  })
  const service = await app.container.make(OutboundDeliveryService)
  return { service, sender, store }
}

test.group('OutboundDeliveryService (K036)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC3: send queues the payload for the resolved chat with bounded attempts', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity()

    const result = await service.send(identity, 'hello there', { kind: 'reply' })

    assert.equal(result.status, 'queued')
    if (result.status === 'queued') {
      assert.isString(result.deliveryKey)
      assert.equal(result.delayMs, 0)
    }
    assert.lengthOf(enqueues, 1)
    assert.equal(enqueues[0].jobName, 'channel.telegram.outbound')
    assert.equal(enqueues[0].payload.channel, 'telegram')
    assert.equal(enqueues[0].payload.externalChatId, '555')
    assert.equal(enqueues[0].payload.text, 'hello there')
    assert.equal(enqueues[0].payload.kind, 'reply')
    assert.equal(enqueues[0].options.attempts, 5)
    assert.equal(enqueues[0].options.delay, 0)
  })

  test('AC3: two sends to the same chat are spaced at least 1s at enqueue', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 10_000
    const restoreClock = service.setClockForTesting(
      () => now,
      async () => {}
    )
    cleanup(restoreClock)

    const first = await service.send(identity, 'one')
    const second = await service.send(identity, 'two')
    now = 11_500
    const third = await service.send(identity, 'three')

    assert.deepEqual(
      [first, second, third].map((result) => (result.status === 'queued' ? result.delayMs : -1)),
      [0, 1000, 500]
    )
    assert.deepEqual(
      enqueues.map((call) => call.options.delay),
      [0, 1000, 500]
    )
  })

  test('AC*: notifications-disabled identity drops notifications but link results still queue', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity({ notificationsEnabled: false })

    const dropped = await service.send(identity, 'broadcast', { kind: 'notification' })
    assert.deepEqual(dropped, { status: 'dropped', reason: 'notifications_disabled' })
    assert.lengthOf(enqueues, 0)

    const sent = await service.send(identity, 'linked!', { kind: 'link_result' })
    assert.equal(sent.status, 'queued')
    assert.lengthOf(enqueues, 1)
    assert.equal(enqueues[0].payload.kind, 'link_result')
  })

  test('approvals seam: respectApprovalsPref drops when approvals are disabled on the channel', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity({ approvalsEnabled: false })

    const dropped = await service.send(identity, 'approve?', {
      kind: 'reply',
      respectApprovalsPref: true,
    })
    assert.deepEqual(dropped, { status: 'dropped', reason: 'approvals_disabled' })
    assert.lengthOf(enqueues, 0)

    const sent = await service.send(identity, 'approve?', { kind: 'reply' })
    assert.equal(sent.status, 'queued')
    assert.lengthOf(enqueues, 1)
  })

  test('AC5: sendTyping queues the typing kind through the outbound pipeline', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity()

    const result = await service.sendTyping(identity)

    assert.isString(result.deliveryKey)
    assert.lengthOf(enqueues, 1)
    assert.equal(enqueues[0].payload.kind, 'typing')
    assert.equal(enqueues[0].payload.externalChatId, '555')
    assert.isUndefined(enqueues[0].payload.text)
  })

  test('R6: invalid buttons throw a typed error at enqueue and queue nothing', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity()

    const invalidButtonSets: Array<{ label: string; callbackData?: string; url?: string }[]> = [
      // label-only: no action
      [{ label: 'Approve' }],
      // both actions
      [{ label: 'Approve', callbackData: 'a', url: 'https://example.test' }],
      // callbackData over 64 bytes (multibyte chars: 33 * 2 bytes)
      [{ label: 'Approve', callbackData: 'é'.repeat(33) }],
      // empty label
      [{ label: ' ', callbackData: 'a' }],
      // too many buttons
      Array.from({ length: 9 }, (_, index) => ({ label: `B${index}`, callbackData: `c${index}` })),
    ]
    for (const buttons of invalidButtonSets) {
      let caught: unknown
      try {
        await service.send(identity, 'hello', { buttons })
      } catch (error) {
        caught = error
      }
      assert.instanceOf(caught, InvalidOutboundButtonsError)
    }
    assert.lengthOf(enqueues, 0)
  })

  test('Q2: send splits >4096 text into sequential chunk jobs with rising reservedAt slots', async ({
    assert,
    cleanup,
  }) => {
    const enqueues = await recordEnqueues(cleanup)
    const { service } = await makeService(cleanup)
    const identity = await makeIdentity()
    const now = 20_000
    const restoreClock = service.setClockForTesting(
      () => now,
      async () => {}
    )
    cleanup(restoreClock)

    const result = await service.send(identity, 'x'.repeat(9000), {
      kind: 'reply',
      buttons: [{ label: 'Approve', callbackData: 'approve:1' }],
      deliveryKey: 'base-key-1',
    })

    assert.equal(result.status, 'queued')
    if (result.status === 'queued') {
      assert.equal(result.chunkCount, 3)
      assert.equal(result.deliveryKey, 'base-key-1')
    }
    assert.lengthOf(enqueues, 3)
    assert.deepEqual(
      enqueues.map((call) => (call.payload.text as string).length),
      [4096, 4096, 808]
    )
    assert.deepEqual(
      enqueues.map((call) => call.payload.deliveryKey),
      ['base-key-1#0', 'base-key-1#1', 'base-key-1#2']
    )
    assert.deepEqual(
      enqueues.map((call) => call.payload.reservedAt),
      [20_000, 21_000, 22_000]
    )
    assert.deepEqual(
      enqueues.map((call) => call.options.delay),
      [0, 1000, 2000]
    )
    // Buttons ride only the last chunk.
    assert.isUndefined(enqueues[0].payload.buttons)
    assert.isUndefined(enqueues[1].payload.buttons)
    assert.deepEqual(enqueues[2].payload.buttons, [{ label: 'Approve', callbackData: 'approve:1' }])
  })

  test('Q2: splitMessageText boundaries — 4096 exact, 4097, 9000, surrogate safety', async ({
    assert,
  }) => {
    assert.deepEqual(
      splitMessageText('x'.repeat(4096)).map((chunk) => chunk.length),
      [4096]
    )
    assert.deepEqual(
      splitMessageText('x'.repeat(4097)).map((chunk) => chunk.length),
      [4096, 1]
    )
    assert.deepEqual(
      splitMessageText('x'.repeat(9000)).map((chunk) => chunk.length),
      [4096, 4096, 808]
    )

    // An astral code point (2 UTF-16 units) never straddles a boundary.
    const text = `${'a'.repeat(4095)}😀${'b'.repeat(10)}`
    const chunks = splitMessageText(text)
    assert.equal(chunks.join(''), text)
    assert.equal(chunks[0].length, 4095)
    assert.ok(chunks[1].startsWith('😀'))
    for (const chunk of chunks) {
      assert.isAtMost(chunk.length, 4096)
      // No lone surrogates in any chunk.
      assert.equal(
        chunk.match(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/),
        null
      )
    }
  })
})

/**
 * R3 smoke: the Redis-backed store against a real Redis (same test
 * Redis the queue specs use). Keys carry a random suffix; the client
 * is disconnected in cleanup.
 */
test.group('RedisOutboundStateStore (K036-R3)', () => {
  test('reserve/claim/stamp/marker/global-window semantics', async ({ assert, cleanup }) => {
    const store = new RedisOutboundStateStore(queueConfig)
    cleanup(() => store.close())
    const suffix = Math.random().toString(36).slice(2)
    const chatKey = outboundChatKey('telegram', `redis-smoke-${suffix}`)
    const now = 1_700_000_000_000

    assert.equal(await store.reserveChatSlot(chatKey, now, 1000), now)
    assert.equal(await store.reserveChatSlot(chatKey, now, 1000), now + 1000)
    assert.deepEqual(await store.claimReservedSlot(chatKey, now + 1000, now, 1000), {
      claimed: false,
      readyAtMs: now + 1000,
    })
    assert.deepEqual(await store.claimReservedSlot(chatKey, now + 1000, now + 1000, 1000), {
      claimed: true,
      atMs: now + 1000,
    })
    // A duplicate claim inside the spacing window defers.
    assert.deepEqual(await store.claimReservedSlot(chatKey, now + 1000, now + 1500, 1000), {
      claimed: false,
      readyAtMs: now + 2000,
    })
    assert.deepEqual(await store.tryReserveChatSlot(chatKey, now + 2000, 1000), {
      reserved: true,
      slotMs: now + 2000,
    })

    await store.setSentMarker(`smoke-${suffix}`, '9911', now, 60_000)
    assert.equal(await store.getSentMarker(`smoke-${suffix}`, now), '9911')

    for (let index = 0; index < 30; index++) {
      assert.equal(await store.acquireGlobalSlot(now, 30, 1000), now)
    }
    // The window key is shared across chats: the 31st token waits.
    const windowStart = Math.floor(now / 1000) * 1000
    assert.equal(await store.acquireGlobalSlot(now, 30, 1000), windowStart + 1000)
  }).timeout(20000)
})

test.group('OutboundDeliveryService streaming (K036)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC4/R7: streamReply sends once, edits the same message at most 1/s, lands the complete final text', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    const sleeps: number[] = []
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        sleeps.push(ms)
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'a'
      now += 1000
      yield 'ab'
      now += 100
      yield 'abc'
      now += 100
      yield 'abcd'
    }

    const result = await service.streamReply(identity, snapshots())

    assert.equal(result.externalMessageId, '77')
    assert.equal(result.chunkCount, 1)
    assert.deepEqual(
      sender.calls.map((call) => call.method),
      ['sendText', 'editText', 'editText', 'editText']
    )
    assert.ok(sender.calls.every((call) => call.externalChatId === '555'))
    const edits = sender.calls.filter((call) => call.method === 'editText')
    assert.ok(edits.every((call) => call.externalMessageId === '77'))
    // Every send/edit is spaced >=1000ms from the previous one (R7a):
    // the producer's fast snapshots wait for their reserved slots.
    assert.deepEqual(
      sender.calls.map((call) => call.at),
      [0, 1000, 2000, 3000]
    )
    assert.deepEqual(
      edits.map((call) => call.text),
      ['ab', 'abc', 'abcd']
    )
    assert.equal(sender.calls[sender.calls.length - 1].text, 'abcd')
    assert.deepEqual(sleeps, [900, 900])
  })

  test('R7a: streaming spaces against queued traffic stamps in the shared store', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender, store } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 5000
    sender.now = () => now
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)
    // A queued send reserved this chat's slot at t=5000.
    await store.reserveChatSlot(outboundChatKey('telegram', identity.externalId), 5000, 1000)

    async function* snapshots() {
      yield 'hello'
    }

    await service.streamReply(identity, snapshots())

    assert.lengthOf(sender.calls, 1)
    assert.isAtLeast(sender.calls[0].at, 6000)
  })

  test('R7b: a full global window makes streaming wait for the next window', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender, store } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)
    for (let index = 0; index < 30; index++) {
      await store.acquireGlobalSlot(0, 30, 1000)
    }

    async function* snapshots() {
      yield 'hello'
    }

    await service.streamReply(identity, snapshots())

    assert.lengthOf(sender.calls, 1)
    assert.equal(sender.calls[0].at, 1000)
  })

  test('R7c: a transient sender failure sleeps retryAfterMs and retries the same send', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    sender.transientSendFailures = 1
    const sleeps: number[] = []
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        sleeps.push(ms)
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'hello'
    }

    const result = await service.streamReply(identity, snapshots())

    assert.equal(result.externalMessageId, '77')
    assert.deepEqual(sleeps, [300])
    assert.lengthOf(sender.calls, 2)
  })

  test('R7d: a failing final edit after a producer throw does not mask StreamFailedError', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    sender.editError = new PermanentChannelError({ code: 400 })
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'a'
      throw new Error('producer died')
    }

    let caught: unknown
    try {
      // Buttons force a final edit after the producer throw; its
      // failure must surface as StreamFailedError, not the edit error.
      await service.streamReply(identity, snapshots(), {
        buttons: [{ label: 'Approve', callbackData: 'approve:1' }],
      })
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, StreamFailedError)
    assert.equal(((caught as StreamFailedError).cause as Error).message, 'producer died')
  })

  test('R8/R9: iterator closes on sender failure; non-telegram identity is rejected before sending', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    sender.editError = new PermanentChannelError({ code: 403 })
    let closed = false

    async function* snapshots() {
      try {
        yield 'a'
        yield 'ab'
      } finally {
        closed = true
      }
    }

    let caught: unknown
    try {
      await service.streamReply(identity, snapshots())
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, PermanentChannelError)
    assert.isTrue(closed)

    const foreign: OutboundIdentity = { ...identity, channel: 'whatsapp' }
    let channelError: unknown
    try {
      await service.streamReply(foreign, snapshots())
    } catch (error) {
      channelError = error
    }
    assert.instanceOf(channelError, UnsupportedChannelError)
  })

  test('Q2: streamReply over 4096 chars streams the first chunk and follows up with the rest', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'x'.repeat(5000)
    }

    const result = await service.streamReply(identity, snapshots())

    assert.equal(result.chunkCount, 2)
    assert.lengthOf(sender.calls, 2)
    assert.equal(sender.calls[0].method, 'sendText')
    assert.equal((sender.calls[0].text as string).length, 4096)
    assert.equal(sender.calls[1].method, 'sendText')
    assert.equal((sender.calls[1].text as string).length, 904)
  })

  test('AC4: buttons attach on the final edit', async ({ assert, cleanup }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'approve this?'
    }

    await service.streamReply(identity, snapshots(), {
      buttons: [{ label: 'Approve', callbackData: 'approve:1' }],
    })

    assert.deepEqual(
      sender.calls.map((call) => call.method),
      ['sendText', 'editText']
    )
    const finalEdit = sender.calls[1]
    assert.equal(finalEdit.text, 'approve this?')
    assert.deepEqual((finalEdit.options as EditTextOptions).buttons, [
      { label: 'Approve', callbackData: 'approve:1' },
    ])
    assert.isAtLeast(finalEdit.at, 1000)
  })

  test('AC4: a producer throw lands the latest snapshot, then raises StreamFailedError', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()
    let now = 0
    sender.now = () => now
    const restoreClock = service.setClockForTesting(
      () => now,
      async (ms) => {
        now += ms
      }
    )
    cleanup(restoreClock)

    async function* snapshots() {
      yield 'a'
      now = 1000
      yield 'ab'
      throw new Error('model died')
    }

    let caught: unknown
    try {
      await service.streamReply(identity, snapshots())
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, StreamFailedError)
    assert.equal(((caught as StreamFailedError).cause as Error).message, 'model died')
    assert.deepEqual(
      sender.calls.map((call) => [call.method, call.text]),
      [
        ['sendText', 'a'],
        ['editText', 'ab'],
      ]
    )
  })

  test('AC4: a producer throw before the first snapshot sends nothing and raises StreamFailedError', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()

    async function* snapshots() {
      throw new Error('instant failure')
    }

    let caught: unknown
    try {
      await service.streamReply(identity, snapshots())
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, StreamFailedError)
    assert.lengthOf(sender.calls, 0)
  })

  test('AC4: an empty stream sends nothing and raises EmptyStreamError', async ({
    assert,
    cleanup,
  }) => {
    const { service, sender } = await makeService(cleanup)
    const identity = await makeIdentity()

    async function* snapshots() {
      yield ''
    }

    let caught: unknown
    try {
      await service.streamReply(identity, snapshots())
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, EmptyStreamError)
    assert.lengthOf(sender.calls, 0)
  })
})
