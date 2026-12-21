import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import logger from '@adonisjs/core/services/logger'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import { sendOutboundJob } from '#jobs/channels/send_outbound_job'
import { DeferredJobError, PermanentJobError, type JobContext } from '#jobs/define_job'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import ActivityService from '#services/activity/activity_service'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import { DateTime } from 'luxon'
import {
  ChannelSender,
  PermanentChannelError,
  TransientChannelError,
  type EditTextOptions,
  type SendTextOptions,
} from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'

const CONTEXT: JobContext = { version: 1, attempt: 1, maxAttempts: 5, isFinalAttempt: false }
const MESSAGE_TEXT = 'your linking code worked'

interface SenderCall {
  method: 'sendText' | 'editText' | 'sendTyping' | 'deleteMessage' | 'setReaction'
  externalChatId: string
  text?: string
  externalMessageId?: string
  options?: SendTextOptions | EditTextOptions
  at: number
}

class FakeSender extends ChannelSender {
  calls: SenderCall[] = []
  nextMessageId = 9911
  sendError: Error | null = null

  async sendText(externalChatId: string, text: string, options?: SendTextOptions) {
    this.calls.push({ method: 'sendText', externalChatId, text, options, at: Date.now() })
    if (this.sendError) {
      throw this.sendError
    }
    return { externalMessageId: String(this.nextMessageId++) }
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
      at: Date.now(),
    })
    if (this.sendError) {
      throw this.sendError
    }
  }

  async sendTyping(externalChatId: string) {
    this.calls.push({ method: 'sendTyping', externalChatId, at: Date.now() })
    if (this.sendError) {
      throw this.sendError
    }
  }

  async deleteMessage(externalChatId: string, externalMessageId: string) {
    this.calls.push({ method: 'deleteMessage', externalChatId, externalMessageId, at: Date.now() })
    if (this.sendError) {
      throw this.sendError
    }
  }

  async setReaction(externalChatId: string, externalMessageId: string, emoji: string | null) {
    this.calls.push({
      method: 'setReaction',
      externalChatId,
      externalMessageId,
      text: emoji ?? undefined,
      at: Date.now(),
    })
    if (this.sendError) {
      throw this.sendError
    }
  }
}

type Cleanup = (callback: () => void | Promise<void>) => void

function installFakes(cleanup: Cleanup) {
  const sender = new FakeSender()
  const store = new InMemoryOutboundStateStore()
  app.container.swap(ChannelSender, () => sender)
  app.container.swap(OutboundStateStore, () => store)
  cleanup(() => {
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
  })
  return { sender, store }
}

async function handleError(data: Parameters<typeof sendOutboundJob.handle>[0]) {
  try {
    await sendOutboundJob.handle(data, CONTEXT)
    return null
  } catch (error) {
    return error
  }
}

test.group('Telegram outbound job (K036)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: a queued text is delivered once; replay after success is a no-op', async ({
    assert,
    cleanup,
  }) => {
    const { sender, store } = installFakes(cleanup)
    const deliveryKey = randomUUID()

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'link_result',
        deliveryKey,
      },
      CONTEXT
    )
    const replayError = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: MESSAGE_TEXT,
      kind: 'link_result',
      deliveryKey,
    })

    assert.isNull(replayError)
    assert.lengthOf(sender.calls, 1)
    assert.equal(sender.calls[0].method, 'sendText')
    assert.equal(sender.calls[0].externalChatId, '555')
    assert.equal(sender.calls[0].text, MESSAGE_TEXT)
    // The external message id is recorded against the delivery key.
    assert.equal(await store.getSentMarker(deliveryKey, Date.now()), '9911')
  })

  test('AC1: a legacy K035 payload (no delivery key) still sends', async ({ assert, cleanup }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'link_result',
      },
      CONTEXT
    )

    assert.lengthOf(sender.calls, 1)
    assert.equal(sender.calls[0].method, 'sendText')
  })

  test('AC5: typing kind sends a chat action and nothing else', async ({ assert, cleanup }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      { channel: 'telegram', externalChatId: '555', kind: 'typing' },
      CONTEXT
    )

    assert.deepEqual(
      sender.calls.map((call) => call.method),
      ['sendTyping']
    )
    assert.equal(sender.calls[0].externalChatId, '555')
  })

  test('AC4: edit kind edits the target message; a missing target dead-letters', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: 'edited body',
        kind: 'edit',
        editMessageId: '9911',
      },
      CONTEXT
    )
    assert.equal(sender.calls[0].method, 'editText')
    assert.equal(sender.calls[0].externalMessageId, '9911')
    assert.equal(sender.calls[0].text, 'edited body')

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '666',
      text: 'edited body',
      kind: 'edit',
    })
    assert.instanceOf(error, PermanentJobError)
    assert.lengthOf(sender.calls, 1)
  })

  test('AC6: buttons reach the sender; linkFallback appends when no buttons render', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'reply',
        buttons: [{ label: 'Approve', callbackData: 'approve:1' }],
      },
      CONTEXT
    )
    assert.deepEqual((sender.calls[0].options as SendTextOptions).buttons, [
      { label: 'Approve', callbackData: 'approve:1' },
    ])

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '666',
        text: MESSAGE_TEXT,
        kind: 'reply',
        linkFallback: 'https://example.test/approvals/1',
      },
      CONTEXT
    )
    assert.equal(sender.calls[1].text, `${MESSAGE_TEXT}\nhttps://example.test/approvals/1`)

    // Empty text with only a fallback: the link line is the message.
    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '777',
        kind: 'reply',
        linkFallback: 'https://example.test/approvals/2',
      },
      CONTEXT
    )
    assert.equal(sender.calls[2].text, 'https://example.test/approvals/2')
  })

  test('AC3/R1: a second send to the same chat inside 1s defers attempt-free instead of firing', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      { channel: 'telegram', externalChatId: '555', text: 'first', kind: 'reply' },
      CONTEXT
    )
    const before = Date.now()
    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: 'second',
      kind: 'reply',
    })

    assert.instanceOf(error, DeferredJobError)
    const wakeAtMs = (error as DeferredJobError).wakeAtMs
    assert.isAbove(wakeAtMs, before)
    assert.isAtMost(wakeAtMs, before + 1000)
    assert.lengthOf(sender.calls, 1)
  })

  test('R1: a future reservedAt defers attempt-free; at the slot it claims and sends', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    const reservedAt = Date.now() + 60_000

    const earlyError = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: 'early',
      kind: 'reply',
      reservedAt,
    })
    assert.instanceOf(earlyError, DeferredJobError)
    assert.equal((earlyError as DeferredJobError).wakeAtMs, reservedAt)
    assert.lengthOf(sender.calls, 0)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: 'on time',
        kind: 'reply',
        reservedAt: Date.now() - 1000,
      },
      CONTEXT
    )
    assert.lengthOf(sender.calls, 1)
    assert.equal(sender.calls[0].text, 'on time')
  })

  test('K085/CH-15: reaction kind sets the reaction on the target; a missing target dead-letters', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        kind: 'reaction',
        editMessageId: '9911',
        reactionEmoji: '👍',
      },
      CONTEXT
    )
    assert.equal(sender.calls[0].method, 'setReaction')
    assert.equal(sender.calls[0].externalMessageId, '9911')
    assert.equal(sender.calls[0].text, '👍')

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '666',
      kind: 'reaction',
      editMessageId: '9912',
    })
    assert.instanceOf(error, PermanentJobError)
    assert.lengthOf(sender.calls, 1)
  })

  test('K085/CH-15: a 429 on a reaction surfaces retry_after like any send', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    sender.sendError = new TransientChannelError({ retryAfterMs: 5000, code: 429 })

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      kind: 'reaction',
      editMessageId: '9911',
      reactionEmoji: '🔥',
    })

    assert.instanceOf(error, TransientChannelError)
    assert.equal((error as TransientChannelError).retryAfterMs, 5000)
  })

  test('K085/CH-15: OutboundDeliveryService.react queues a paced reaction outbox row', async ({
    assert,
    cleanup,
  }) => {
    installFakes(cleanup)
    const user = await User.create({
      fullName: 'React Owner',
      email: 'react@k085-test.local',
      password: 'secret-password',
    })
    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: '777',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const calls: Array<{
      jobName: string
      payload: Record<string, unknown>
      options: Record<string, unknown>
    }> = []
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async (
      jobName: string,
      payload: unknown,
      options?: Record<string, unknown>
    ) => {
      calls.push({ jobName, payload: payload as Record<string, unknown>, options: options ?? {} })
      return { id: 'recorded-job' } as never
    }) as typeof queue.enqueue
    cleanup(() => {
      queue.enqueue = originalEnqueue
    })

    const service = await app.container.make(OutboundDeliveryService)
    const outbound = await service.findOutboundIdentityById(user.id, identity.id)
    assert.exists(outbound)

    const result = await service.react(outbound!, '4242', '🎉')

    assert.lengthOf(calls, 1)
    const payload = calls[0].payload
    assert.equal(payload.kind, 'reaction')
    assert.equal(payload.editMessageId, '4242')
    assert.equal(payload.reactionEmoji, '🎉')
    assert.equal(payload.deliveryKey, result.deliveryKey)
    assert.isNumber(payload.reservedAt)
    assert.isNumber(calls[0].options.attempts)
  })

  async function storedAssistantMessage(email: string) {
    const user = await User.create({ fullName: 'Queued Reply', email, password: 'secret-password' })
    const conversation = await Conversation.create({ userId: user.id, kind: 'main' })
    const message = await Message.create({
      userId: user.id,
      conversationId: conversation.id,
      role: 'assistant',
      inputType: 'text',
      channel: 'telegram',
      content: 'unavailable notice',
      attachmentSummary: null,
    })
    return { user, message }
  }

  test('K083 AC3: a queued reply writes its landed Telegram ID back onto the stored message', async ({
    assert,
    cleanup,
  }) => {
    installFakes(cleanup)
    const { user, message } = await storedAssistantMessage('queued-reply@k083-test.local')

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'reply',
        deliveryKey: randomUUID(),
        userId: user.id,
        sourceMessageId: message.id,
        sourceMessageCreatedAt: message.createdAt.toISO()!,
      },
      CONTEXT
    )

    const stored = await Message.findOrFail(message.id)
    assert.equal(stored.externalMessageId, '9911')
    assert.equal(stored.channel, 'telegram')
  })

  test("K083 AC3: the write-back is owner-scoped: another user's payload cannot tag the message", async ({
    assert,
    cleanup,
  }) => {
    installFakes(cleanup)
    const { message } = await storedAssistantMessage('owner@k083-test.local')
    const other = await User.create({
      fullName: 'Other',
      email: 'other@k083-test.local',
      password: 'secret-password',
    })

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'reply',
        deliveryKey: randomUUID(),
        userId: other.id,
        sourceMessageId: message.id,
        sourceMessageCreatedAt: message.createdAt.toISO()!,
      },
      CONTEXT
    )

    const stored = await Message.findOrFail(message.id)
    assert.isNull(stored.externalMessageId)
  })

  test('K083 AC3: a long queued reply carries the stored message on its first chunk only', async ({
    assert,
    cleanup,
  }) => {
    installFakes(cleanup)
    const calls: Array<Record<string, unknown>> = []
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async (_jobName: string, payload: unknown) => {
      calls.push(payload as Record<string, unknown>)
      return { id: 'recorded-job' } as never
    }) as typeof queue.enqueue
    cleanup(() => {
      queue.enqueue = originalEnqueue
    })
    const { user, message } = await storedAssistantMessage('chunks@k083-test.local')
    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: '556',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const service = await app.container.make(OutboundDeliveryService)
    const outbound = await service.findOutboundIdentityById(user.id, identity.id)

    await service.send(outbound!, 'x'.repeat(5000), {
      kind: 'reply',
      sourceMessage: { id: message.id, createdAt: message.createdAt },
    })

    assert.lengthOf(calls, 2)
    assert.equal(calls[0].sourceMessageId, message.id)
    assert.isString(calls[0].sourceMessageCreatedAt)
    assert.isUndefined(calls[1].sourceMessageId)
  })

  test('AC2: a 429 surfaces as transient with retry_after for the delayed retry', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    sender.sendError = new TransientChannelError({ retryAfterMs: 7000, code: 429 })

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: 'too fast',
      kind: 'reply',
    })

    assert.instanceOf(error, TransientChannelError)
    assert.equal((error as TransientChannelError).retryAfterMs, 7000)
    assert.equal((error as TransientChannelError).code, 429)
  })

  test('AC2: a 403 permanent failure dead-letters with a keyed log + activity entry, no text leaked', async ({
    assert,
    cleanup,
  }) => {
    installFakes(cleanup)
    const user = await User.create({
      fullName: 'Blocked User',
      email: 'blocked@k036-test.local',
      password: 'secret-password',
    })
    const sender = (await app.container.make(ChannelSender)) as FakeSender
    sender.sendError = new PermanentChannelError({ code: 403 })

    const errorLogs: Array<{ meta: unknown; msg: unknown }> = []
    const appLogger = logger.use('app') as unknown as {
      error: (meta: unknown, msg?: unknown) => void
    }
    const origError = appLogger.error.bind(appLogger)
    appLogger.error = (meta: unknown, msg?: unknown) => {
      errorLogs.push({ meta, msg })
    }
    cleanup(() => {
      appLogger.error = origError
    })

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: MESSAGE_TEXT,
      kind: 'reply',
      userId: user.id,
    })

    assert.instanceOf(error, PermanentJobError)
    const deadLetter = errorLogs.find((entry) => String(entry.msg).includes('dead-lettered'))
    assert.isDefined(deadLetter)
    const meta = deadLetter?.meta as Record<string, unknown>
    assert.equal(meta.errorCode, 403)
    assert.equal(meta.externalChatId, '555')
    assert.isFalse(JSON.stringify(deadLetter).includes(MESSAGE_TEXT))

    const activityRows = await ActivityLog.query().where('user_id', user.id)
    assert.lengthOf(activityRows, 1)
    assert.equal(activityRows[0].action, 'channel.outbound_dead_lettered')
    assert.isFalse(JSON.stringify(activityRows[0].params).includes(MESSAGE_TEXT))
  })

  test('R2: transient exhaustion on the final attempt dead-letters with an activity entry', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    const user = await User.create({
      fullName: 'Exhausted User',
      email: 'exhausted@k036-test.local',
      password: 'secret-password',
    })
    sender.sendError = new TransientChannelError({ code: 502 })

    let caught: unknown
    try {
      await sendOutboundJob.handle(
        {
          channel: 'telegram',
          externalChatId: '555',
          text: MESSAGE_TEXT,
          kind: 'reply',
          userId: user.id,
        },
        { version: 1, attempt: 5, maxAttempts: 5, isFinalAttempt: true }
      )
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, TransientChannelError)
    const activityRows = await ActivityLog.query().where('user_id', user.id)
    assert.lengthOf(activityRows, 1)
    assert.equal(activityRows[0].action, 'channel.outbound_dead_lettered')
    assert.equal(activityRows[0].params.errorCode, 502)
    assert.isFalse(JSON.stringify(activityRows[0].params).includes(MESSAGE_TEXT))
  })

  test('R10: a failing activity append never retries a permanent failure', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    const user = await User.create({
      fullName: 'Resilient User',
      email: 'resilient@k036-test.local',
      password: 'secret-password',
    })
    sender.sendError = new PermanentChannelError({ code: 403 })
    app.container.swap(
      ActivityService,
      () =>
        ({
          append: async () => {
            throw new Error('activity store down')
          },
        }) as unknown as ActivityService
    )
    cleanup(() => app.container.restore(ActivityService))

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: MESSAGE_TEXT,
      kind: 'reply',
      userId: user.id,
    })

    assert.instanceOf(error, PermanentJobError)
  })

  test('R6: invalid buttons (url + callbackData) dead-letter permanently with a reason', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    const error = await handleError({
      channel: 'telegram',
      externalChatId: '555',
      text: MESSAGE_TEXT,
      kind: 'reply',
      buttons: [{ label: 'Ambiguous', callbackData: 'x', url: 'https://example.test' }],
    })

    assert.instanceOf(error, PermanentJobError)
    assert.lengthOf(sender.calls, 0)
  })

  test('Q2: an over-long queued text splits into sequential <=4096 chunks, buttons on the last', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)

    await sendOutboundJob.handle(
      {
        channel: 'telegram',
        externalChatId: '555',
        text: 'x'.repeat(5000),
        kind: 'reply',
        buttons: [{ label: 'Approve', callbackData: 'approve:1' }],
      },
      CONTEXT
    )

    assert.lengthOf(sender.calls, 2)
    assert.equal((sender.calls[0].text as string).length, 4096)
    assert.equal((sender.calls[1].text as string).length, 904)
    assert.deepEqual((sender.calls[1].options as SendTextOptions).buttons, [
      { label: 'Approve', callbackData: 'approve:1' },
    ])
    assert.isUndefined((sender.calls[0].options as SendTextOptions)?.buttons)
  })
})

test.group('Telegram outbound job worker retry (K036)', () => {
  test('AC2: a 429 retry_after delays the queued retry, which then succeeds', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    let attempts = 0
    const originalSendText = sender.sendText.bind(sender)
    sender.sendText = async (...args: Parameters<FakeSender['sendText']>) => {
      attempts++
      if (attempts === 1) {
        throw new TransientChannelError({ retryAfterMs: 250, code: 429 })
      }
      return originalSendText(...args)
    }

    const queue = await app.container.make('queue')
    await queue.getQueue('outbound').obliterate({ force: true })
    queue.startWorkers(['outbound'])
    cleanup(async () => {
      await queue.stopWorkers()
      await queue.getQueue('outbound').obliterate({ force: true })
    })

    const startedAt = Date.now()
    await queue.enqueue(
      sendOutboundJob.name,
      {
        channel: 'telegram',
        externalChatId: '555',
        text: MESSAGE_TEXT,
        kind: 'reply',
        deliveryKey: randomUUID(),
      },
      { jobId: randomUUID(), attempts: 5, backoff: { type: 'exponential', delay: 50 } }
    )

    // 15s, not 5s: under full-suite load the real worker's pickup lag
    // alone can exceed 5s (the poll only waits — attempts/timing
    // assertions below are unchanged).
    const deadline = Date.now() + 15000
    while (sender.calls.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    assert.equal(attempts, 2)
    assert.lengthOf(sender.calls, 1)
    assert.isAbove(Date.now() - startedAt, 200)
  }).timeout(20000)

  test('R1/AC3: service-enqueued same-chat sends dispatch >=1s apart via the real worker, zero failed attempts', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = installFakes(cleanup)
    const user = await User.create({
      fullName: 'E2E Pacing User',
      email: 'e2e-pacing@k036-test.local',
      password: 'secret-password',
    })
    const identityRow = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: '555',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    cleanup(async () => {
      await ChannelIdentity.query().where('id', identityRow.id).delete()
      await User.query().where('id', user.id).delete()
    })
    const identity = {
      id: identityRow.id,
      userId: identityRow.userId,
      channel: identityRow.channel,
      externalId: identityRow.externalId,
      notificationsEnabled: identityRow.notificationsEnabled,
      approvalsEnabled: identityRow.approvalsEnabled,
    }

    const queue = await app.container.make('queue')
    await queue.getQueue('outbound').obliterate({ force: true })
    queue.startWorkers(['outbound'])
    cleanup(async () => {
      await queue.stopWorkers()
      await queue.getQueue('outbound').obliterate({ force: true })
    })

    const service = await app.container.make(OutboundDeliveryService)
    const first = await service.send(identity, 'one')
    const second = await service.send(identity, 'two')
    assert.equal(first.status, 'queued')
    assert.equal(second.status, 'queued')

    // Same worker-lag bound as the retry test above (15s): the poll
    // only waits for delivery; the >=900ms spacing assertion is the
    // behavior under test and stays untouched.
    const deadline = Date.now() + 15000
    while (sender.calls.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    assert.lengthOf(sender.calls, 2)
    assert.deepEqual(
      sender.calls.map((call) => call.text),
      ['one', 'two']
    )
    // Reserved slots are exactly 1s apart; actual sends land at/after
    // their slots, so the observed gap is >= ~1s (small tolerance for
    // the first job's pickup latency after its reservation).
    assert.isAtLeast(sender.calls[1].at - sender.calls[0].at, 900)

    const outboundQueue = queue.getQueue('outbound')
    const completed = await outboundQueue.getJobs(['completed'])
    const ours = completed.filter((job) =>
      [first, second].some(
        (result) =>
          result.status === 'queued' &&
          (job.data.data as { deliveryKey?: string }).deliveryKey === result.deliveryKey
      )
    )
    assert.lengthOf(ours, 2)
    // BullMQ counts started attempts: exactly one start each means no
    // failed attempt and no burned retry was needed to deliver either.
    assert.deepEqual(
      ours.map((job) => job.attemptsMade),
      [1, 1]
    )
    const failed = await outboundQueue.getJobs(['failed'])
    assert.lengthOf(
      failed.filter((job) =>
        [first, second].some(
          (result) =>
            result.status === 'queued' &&
            (job.data.data as { deliveryKey?: string }).deliveryKey === result.deliveryKey
        )
      ),
      0
    )
  }).timeout(20000)
})
