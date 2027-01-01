import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Memory from '#models/memory'
import Message from '#models/message'
import Reminder from '#models/reminder'
import User from '#models/user'
import MessageReactionRepository from '#repositories/conversations/message_reaction_repository'
import RunRepository from '#repositories/conversations/run_repository'
import ApprovalService from '#services/approvals/approval_service'
import ConversationService from '#services/conversations/conversation_service'
import DeviceService from '#services/account/device_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import VaultService from '#services/vault/vault_service'
import { api, apiSignIn, configureMail } from '#tests/helpers/api'
import { PNG_1X1, textPdfBytes } from '#tests/unit/files/file_fixtures'

const LIST = '/api/v1/conversations'
const messagesOf = (id: string) => `${LIST}/${id}/messages`
const filesOf = (id: string) => `${LIST}/${id}/files`
const NOTE = { contents: Buffer.from('file body text'), name: 'note.txt', type: 'text/plain' }
const PDF = {
  contents: textPdfBytes('A report'),
  name: 'report.pdf',
  type: 'application/pdf',
}

async function setup(email: string, extra: Partial<User> = {}) {
  const user = await User.create({
    fullName: 'App Chat Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    ...extra,
  })
  const conversations = await app.container.make(ConversationService)
  const main = await conversations.getOrProvisionMain(user.id)
  const { token } = await apiSignIn(user)
  return { user, main, token, conversations, actor: { userId: user.id, via: 'dashboard' as const } }
}

function say(text: string, clientMessageId: string = randomUUID()) {
  return { text, clientMessageId }
}

/** Collects what reaches the queue: an outbox row deletes itself after that. */
async function recordEnqueues() {
  const calls: { jobName: string; options: Record<string, unknown> }[] = []
  const queue = await app.container.make('queue')
  const original = queue.enqueue.bind(queue)
  queue.enqueue = (async (jobName: string, _: unknown, options?: Record<string, unknown>) => {
    calls.push({ jobName, options: options ?? {} })
    return { id: 'recorded-job' } as never
  }) as typeof queue.enqueue
  const restore = () => {
    queue.enqueue = original
  }
  /** Waits for `count` calls, and a moment more to catch an extra one. */
  const settled = async (count: number) => {
    for (let attempt = 0; attempt < 200 && calls.length < count; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    return calls
  }
  return { settled, restore }
}

test.group('API conversations (K097, T109)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    await limiter.clear()
    return () => limiter.clear()
  })

  test('the app starts a side chat outside any space (PRV-07)', async ({ assert, client }) => {
    const { token, user, conversations } = await setup('api-new-side@test.local')
    const started = await api(client, 'post', LIST, { token })
    started.assertStatus(201)
    const { conversationId } = started.body().data
    const opened = await conversations.getConversationForUser(user.id, conversationId)
    assert.equal(opened.kind, 'side')
  })

  test('AC1: the app and the site share one conversation (OVR-12)', async ({ assert, client }) => {
    const { user, main, token } = await setup('api-shared@test.local')
    const devices = await app.container.make(DeviceService)
    const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
    const session = { auth_web: user.id, deviceId }

    const sent = await api(client, 'post', messagesOf(main.id), { token, json: say('من التطبيق') })
    sent.assertStatus(202)
    assert.equal(sent.body().data.content, 'من التطبيق')
    await client
      .post(`/chats/${main.id}/messages`)
      .withSession(session)
      .form({ text: 'من الموقع' })
      .withCsrfToken()
      .redirects(0)

    const page = await api(client, 'get', messagesOf(main.id), { token })
    const expected = ['من التطبيق', 'من الموقع']
    assert.deepEqual(
      page.body().data.messages.map((message: any) => message.content),
      expected
    )
    assert.isTrue(page.body().data.canSend)
    const site = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
    assert.deepEqual(
      (site.inertiaProps.history as any).messages.map((message: any) => message.content),
      expected
    )
  })

  test('AC2: quick messages wait for each other before one reply (OVR-42)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { main, token } = await setup('api-burst@test.local')
    const recorder = await recordEnqueues()
    cleanup(recorder.restore)
    for (const text of ['one', 'two', 'three']) {
      await api(client, 'post', messagesOf(main.id), { token, json: say(text) })
    }
    const turns = await recorder.settled(3)
    assert.deepEqual(
      turns.map(({ jobName, options }) => `${jobName} ${options.delay}`),
      Array.from({ length: 3 }, () => 'assistant.turn 250')
    )
  })

  test('AC3: repeating a message or a file stores it once (API-33)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { main, token } = await setup('api-repeat@test.local')
    const recorder = await recordEnqueues()
    cleanup(recorder.restore)
    const understanding = await app.container.make(FileUnderstandingService)

    const message = say('once')
    const first = await api(client, 'post', messagesOf(main.id), { token, json: message })
    const again = await api(client, 'post', messagesOf(main.id), {
      token,
      json: { ...message, clientMessageId: message.clientMessageId.toUpperCase() },
    })
    again.assertStatus(202)
    assert.deepEqual(again.body(), first.body())

    const upload = { token, file: PDF, fields: { clientMessageId: randomUUID() } }
    const file = await api(client, 'post', filesOf(main.id), upload)
    assert.equal(file.status(), 202, file.text())
    cleanup(() => understanding.cleanupChatAttachmentTemp([file.body().data.id]))
    const fileAgain = await api(client, 'post', filesOf(main.id), upload)
    assert.equal(fileAgain.body().data.id, file.body().data.id)

    assert.lengthOf(await Message.query().where('conversation_id', main.id), 2)
    const jobs = await recorder.settled(3)
    assert.lengthOf(
      jobs.filter(({ jobName }) => jobName === 'assistant.turn'),
      2
    )
    assert.lengthOf(jobs, 3)

    const missing = await api(client, 'post', messagesOf(main.id), { token, json: { text: 'x' } })
    missing.assertStatus(422)
    assert.equal(missing.body().errors[0].field, 'clientMessageId')
  })

  test('AC4: walking 120 messages by cursor returns each once, in order', async ({
    assert,
    client,
  }) => {
    const { user, main, token } = await setup('api-history@test.local')
    const start = DateTime.fromISO('2026-01-01T00:00:00Z')
    await Message.createMany(
      Array.from({ length: 120 }, (_, index) => ({
        userId: user.id,
        conversationId: main.id,
        role: 'user',
        inputType: 'text',
        content: String(index),
        // Pairs share a time, so the id must break the tie.
        createdAt: start.plus({ minutes: Math.floor(index / 2) }),
      }))
    )

    const pages: string[][] = []
    let query = ''
    do {
      const page = await api(client, 'get', `${messagesOf(main.id)}${query}`, { token })
      page.assertStatus(200)
      const { messages, nextCursor } = page.body().data
      pages.unshift(messages.map((message: any) => message.content))
      query = nextCursor
        ? `?${new URLSearchParams({ beforeCreatedAt: nextCursor.createdAt, beforeId: nextCursor.id })}`
        : ''
    } while (query && pages.length < 5)
    assert.deepEqual(
      pages.map((page) => page.length),
      [20, 50, 50]
    )
    const stored = await Message.query()
      .where('conversation_id', main.id)
      .orderBy('created_at')
      .orderBy('id')
    assert.deepEqual(
      pages.flat(),
      stored.map((message) => message.content)
    )

    const half = await api(client, 'get', `${messagesOf(main.id)}?beforeId=${randomUUID()}`, {
      token,
    })
    assert.equal(half.body().errors[0].code, 'INVALID_CONVERSATION_REQUEST')
  })

  test('AC5: channel, temporary and foreign conversations take nothing (PRV-08, IAM-12)', async ({
    assert,
    client,
  }) => {
    const { user, token, conversations } = await setup('api-closed-chats@test.local')
    const other = await setup('api-foreign@test.local')
    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'api-closed-chats',
      displayName: 'Work TG',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const temporary = await Conversation.create({ userId: user.id, kind: 'temporary' })

    for (const id of [channel.id, temporary.id, other.main.id, randomUUID()]) {
      const text = await api(client, 'post', messagesOf(id), { token, json: say('hi') })
      const file = await api(client, 'post', filesOf(id), {
        token,
        file: NOTE,
        fields: { clientMessageId: randomUUID() },
      })
      for (const response of [text, file]) {
        response.assertStatus(404)
        assert.equal(response.body().errors[0].code, 'CONVERSATION_NOT_FOUND')
      }
    }
    assert.lengthOf(await Message.query().whereIn('user_id', [user.id, other.user.id]), 0)

    const readable = await api(client, 'get', messagesOf(channel.id), { token })
    assert.isFalse(readable.body().data.canSend)
    for (const id of [temporary.id, other.main.id]) {
      const hidden = await api(client, 'get', messagesOf(id), { token })
      hidden.assertStatus(404)
    }
  })

  test('AC6: an unverified user sends nothing until the email is verified (ACC-14)', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    const { user, main, token } = await setup('api-unverified-chat@test.local', {
      emailVerifiedAt: null,
    })
    const understanding = await app.container.make(FileUnderstandingService)
    const send = () =>
      Promise.all([
        api(client, 'post', messagesOf(main.id), { token, json: say('hi') }),
        api(client, 'post', filesOf(main.id), {
          token,
          file: NOTE,
          fields: { clientMessageId: randomUUID(), caption: 'اقرأ ده' },
        }),
      ])

    for (const response of await send()) {
      response.assertStatus(403)
      assert.equal(response.body().errors[0].code, 'EMAIL_NOT_VERIFIED')
    }
    assert.lengthOf(await Message.query().where('user_id', user.id), 0)

    await db.from('users').where('id', user.id).update({ email_verified_at: new Date() })
    const [text, file] = await send()
    text.assertStatus(202)
    file.assertStatus(202)
    assert.equal(file.body().data.content, 'اقرأ ده')
    await understanding.cleanupChatAttachmentTemp([file.body().data.id])
  })

  test('AC7: each refused file has its own reason and stores nothing (ACC-33)', async ({
    assert,
    client,
    swap,
  }) => {
    const { user, main, token } = await setup('api-files@test.local')
    const reasonFor = async (file?: typeof NOTE) => {
      const response = await api(client, 'post', filesOf(main.id), {
        token,
        file,
        fields: { clientMessageId: randomUUID() },
      })
      response.assertStatus(422)
      const [error] = response.body().errors
      assert.equal(`${error.code} ${error.field}`, 'INVALID_WEB_CHAT_FILE file')
      return error.reason
    }

    assert.equal(await reasonFor(), 'file_required')
    assert.equal(
      await reasonFor({ contents: Buffer.from('not a jpeg'), name: 'a.jpg', type: 'image/jpeg' }),
      'type_mismatch'
    )
    assert.equal(
      await reasonFor({
        contents: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]),
        name: 'setup.exe',
        type: 'application/x-msdownload',
      }),
      'unsupported_type'
    )
    const vault = await app.container.make(VaultService)
    vault.maxFileSizeBytes = async () => 4
    swap(VaultService, vault)
    assert.equal(await reasonFor(NOTE), 'too_large')
    assert.lengthOf(await Message.query().where('user_id', user.id), 0)
  })

  test('AC7: a PDF and an image are accepted, from the app and from the site (ACC-33)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, main, token } = await setup('api-accepted-files@test.local')
    const devices = await app.container.make(DeviceService)
    const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
    const understanding = await app.container.make(FileUnderstandingService)
    cleanup(async () => {
      const stored = await Message.query().where('conversation_id', main.id)
      await understanding.cleanupChatAttachmentTemp(stored.map(({ id }) => id))
    })
    for (const file of [PDF, { contents: PNG_1X1, name: 'dot.png', type: 'image/png' }]) {
      const sent = await api(client, 'post', filesOf(main.id), {
        token,
        file,
        fields: { clientMessageId: randomUUID() },
      })
      assert.equal(sent.status(), 202, sent.text())
      await client
        .post(`/chats/${main.id}/files`)
        .withSession({ auth_web: user.id, deviceId })
        .file('file', file.contents, { filename: file.name, contentType: file.type })
        .withCsrfToken()
        .redirects(0)
    }
    const stored = await Message.query().where('conversation_id', main.id).orderBy('id')
    assert.deepEqual(
      stored.map((message) => (message.attachmentSummary as any).mime_type),
      ['application/pdf', 'application/pdf', 'image/png', 'image/png']
    )
  })

  test('AC8: replies, reactions and every card type match the contract', async ({
    assert,
    client,
  }) => {
    const { user, main, token, conversations, actor } = await setup('api-cards@test.local')
    const post = (content: string, card?: Record<string, unknown>) =>
      conversations.appendMessage(actor, {
        conversationId: main.id,
        role: 'assistant',
        inputType: 'text',
        content,
        card,
      })

    const runs = new RunRepository()
    const { task, step } = await db.transaction(async (trx) => {
      const created = await runs.createTask(
        { userId: user.id, conversationId: main.id, title: 'A task' },
        trx
      )
      const key = `turn:${created.id}:call-1`
      const tool = await runs.appendStep(
        {
          userId: user.id,
          taskId: created.id,
          kind: 'tool',
          toolName: 'send_email',
          sensitive: true,
          input: { to: 'a@example.test' },
          status: 'pending',
          idempotencyKey: key,
        },
        trx
      )
      await runs.insertStepKey(
        { userId: user.id, taskId: created.id, taskStepId: tool.id, idempotencyKey: key },
        trx
      )
      return { task: created, step: tool }
    })
    const approvals = await app.container.make(ApprovalService)
    const { approvalId } = await approvals.requestApproval(
      { userId: user.id, via: 'job' },
      {
        taskId: task.id,
        stepId: step.id,
        actionType: 'send_email',
        display: { to: 'a@example.test' },
        payload: { to: 'a@example.test' },
      }
    )
    const memory = await Memory.create({
      userId: user.id,
      type: 'fact',
      content: 'Prefers mornings',
      sensitive: false,
      source: 'chat',
      confirmedAt: null,
    })
    const reminder = await Reminder.create({
      userId: user.id,
      body: 'Call Omar',
      kind: 'self',
      status: 'active',
      recurrence: null,
      timezone: 'UTC',
      nextFireAt: DateTime.now().plus({ days: 1 }),
    })

    const expected: Record<string, string | null> = {
      approval: 'pending',
      task: task.status,
      memory_confirm: 'pending',
      reminder: 'active',
      suggestion: 'pending',
      forget_confirm: null,
      goal: null,
      feed_item: null,
      something_new: null,
    }
    const ids: Record<string, string> = {
      approval: approvalId,
      task: task.id,
      memory_confirm: memory.id,
      reminder: reminder.id,
    }
    await db.from('messages').where('conversation_id', main.id).delete()
    for (const type of Object.keys(expected)) {
      const draft = { action: { kind: 'reminder', draft: { body: 'Drink water' } } }
      await post(type, {
        type,
        id: ids[type] ?? randomUUID(),
        ...(type === 'suggestion' ? { ...draft, status: 'pending' } : {}),
      })
    }

    const original = await post('original')
    const reply = await post('reply')
    await Message.query().where('id', reply.id).update({ replyToMessageId: original.id })
    const quoted = await post('quoted')
    await Message.query().where('id', quoted.id).update({ replyQuote: 'an older message' })
    const reactions = await app.container.make(MessageReactionRepository)
    await db.transaction((trx) =>
      reactions.replaceForActor(
        user.id,
        main.id,
        original.id,
        original.createdAt,
        'telegram',
        'user',
        [
          { emoji: '👍', fallback: '👍' },
          { customEmojiId: '5', fallback: '✨' },
        ],
        trx
      )
    )

    // `api` checks each response against the contract.
    const page = await api(client, 'get', messagesOf(main.id), { token })
    page.assertStatus(200)
    const found = new Map<string, any>(
      page.body().data.messages.map((message: any) => [message.content, message])
    )
    for (const [type, status] of Object.entries(expected)) {
      assert.equal(found.get(type).card.type, type)
      assert.equal(found.get(type).card.status, status, type)
    }
    assert.equal(found.get('reply').replyTo.id, original.id)
    assert.equal(found.get('quoted').replyTo.excerpt, 'an older message')
    assert.lengthOf(found.get('original').reactions, 2)

    const sidebar = await api(client, 'get', `${LIST}/sidebar`, { token })
    sidebar.assertStatus(200)
    assert.equal(sidebar.body().data.upcomingReminders[0].body, 'Call Omar')
    assert.isTrue(sidebar.body().data.memorySummary.latest.pending)
  })

  test('the list gives a new main conversation after the old one is erased (PRV-07)', async ({
    assert,
    client,
  }) => {
    const { main, token } = await setup('api-list@test.local')
    await Conversation.query().where('id', main.id).delete()
    const list = await api(client, 'get', LIST, { token })
    list.assertStatus(200)
    assert.lengthOf(list.body().data, 1)
    assert.equal(list.body().data[0].kind, 'main')
    assert.notEqual(list.body().data[0].id, main.id)
  })
})

test.group('API conversations, at the same time (K097)', (group) => {
  group.tap((t) => t.timeout(30_000))

  // Real transactions: a shared one would hide the race.
  test('AC3: the same message sent five times at once is stored once (API-33)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, main, token } = await setup(`api-race-${randomUUID()}@test.local`)
    const recorder = await recordEnqueues()
    cleanup(async () => {
      recorder.restore()
      await db.from('outbox').where('user_id', user.id).delete()
      await user.delete()
    })

    const message = say('race')
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        api(client, 'post', messagesOf(main.id), { token, json: message })
      )
    )
    assert.deepEqual(
      responses.map((response) => response.status()),
      [202, 202, 202, 202, 202]
    )
    assert.lengthOf([...new Set(responses.map((response) => response.body().data.id))], 1)
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 1)
    assert.lengthOf(await recorder.settled(1), 1)
  })
})
