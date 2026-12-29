import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import Approval from '#models/approval'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import Task from '#models/task'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'
import ApprovalService from '#services/approvals/approval_service'
import RunRepository from '#repositories/conversations/run_repository'
import type { Actor } from '#services/actor'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Chats Tester',
    email,
    password: 'secret-password',
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function makeIdentity(
  user: User,
  externalId: string,
  displayName: string | null = 'Work TG'
): Promise<ChannelIdentity> {
  return ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName,
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
}

/** A pending approval fixture through the real service (mirrors K040). */
async function makePendingApproval(user: User): Promise<Approval> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await conversations.getOrProvisionMain(user.id)
  const runRepository = new RunRepository()
  const { task, step } = await db.transaction(async (trx) => {
    const createdTask = await runRepository.createTask(
      { userId: user.id, conversationId: conversation.id },
      trx
    )
    const createdStep = await runRepository.appendStep(
      {
        userId: user.id,
        taskId: createdTask.id,
        kind: 'tool',
        toolName: 'send_email',
        sensitive: true,
        input: { to: 'a@example.test', body: 'hello' },
        status: 'pending',
        idempotencyKey: `turn:${createdTask.id}:call-1`,
      },
      trx
    )
    await runRepository.insertStepKey(
      {
        userId: user.id,
        taskId: createdTask.id,
        taskStepId: createdStep.id,
        idempotencyKey: `turn:${createdTask.id}:call-1`,
      },
      trx
    )
    return { task: createdTask, step: createdStep }
  })
  const approvals = await app.container.make(ApprovalService)
  const result = await approvals.requestApproval(
    { userId: user.id, via: 'job' },
    {
      taskId: task.id,
      stepId: step.id,
      actionType: 'send_email',
      display: { to: 'a@example.test' },
      payload: { to: 'a@example.test', body: 'hello' },
    }
  )
  return Approval.findOrFail(result.approvalId)
}

/** Pins a stored message to an exact timestamp (deterministic paging). */
async function pinCreatedAt(messageId: string, at: DateTime): Promise<void> {
  await Message.query().where('id', messageId).update({ createdAt: at.toJSDate() })
}

/** Appends `count` pinned messages `message-0..n` one minute apart. */
async function appendPinnedMessages(
  conversations: ConversationService,
  actor: Actor,
  conversationId: string,
  count: number
): Promise<string[]> {
  const base = DateTime.fromISO('2026-01-01T00:00:00.000Z')
  const ids: string[] = []
  for (let index = 0; index < count; index++) {
    const message = await conversations.appendMessage(actor, {
      conversationId,
      role: index % 2 === 0 ? 'user' : 'assistant',
      inputType: 'text',
      content: `message-${index}`,
    })
    await pinCreatedAt(message.id, base.plus({ minutes: index }))
    ids.push(message.id)
  }
  return ids
}

test.group('Web chats dashboard (K042)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: index lists main, then channel (display name), then side with previews — owner only', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-index@test.local')
    const other = await createUser('chats-index-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)

    const main = await conversations.getOrProvisionMain(user.id)
    await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'main preview',
    })

    const identity = await makeIdentity(user, 'tg-index-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    await conversations.appendMessage(actor, {
      conversationId: channel.id,
      role: 'user',
      channel: 'telegram',
      inputType: 'text',
      content: 'channel preview',
    })

    const side = await conversations.createSideConversation(actor, { title: 'Notes' })
    await conversations.appendMessage(actor, {
      conversationId: side.id,
      role: 'user',
      inputType: 'text',
      content: 'side preview',
    })

    const page = await client
      .get('/chats')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('chats/index')
    const chats = page.inertiaProps.chats as Array<Record<string, unknown>>
    assert.deepEqual(
      chats.map((chat) => chat.id),
      [main.id, channel.id, side.id]
    )
    assert.equal(chats[0].kind, 'main')
    assert.equal(chats[0].lastMessagePreview, 'main preview')
    assert.equal(chats[1].kind, 'channel')
    assert.equal(chats[1].channelDisplayName, 'Work TG')
    assert.equal(chats[1].linked, true)
    assert.equal(chats[1].lastMessagePreview, 'channel preview')
    assert.isString(chats[1].lastActivityAt)
    assert.equal(chats[2].kind, 'side')
    assert.equal(chats[2].title, 'Notes')
    assert.equal(chats[2].lastMessagePreview, 'side preview')

    // Another user sees none of it.
    const foreign = await client
      .get('/chats')
      .withSession(await authSessionFor(other))
      .withInertia()
    foreign.assertStatus(200)
    // Only their own new main chat, never one of the owner's.
    assert.lengthOf(foreign.inertiaProps.chats, 1)
    const own = await Conversation.query().where('user_id', other.id)
    assert.deepEqual(
      own.map((conversation) => conversation.id),
      [foreign.inertiaProps.chats[0].id]
    )
  })

  test('AC1: unlinked-since channel chat stays listed with the channel-name fallback', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-unlinked@test.local')
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)

    const identity = await makeIdentity(user, 'tg-unlinked-1', 'Gone Name')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    await conversations.appendMessage(actor, {
      conversationId: channel.id,
      role: 'user',
      channel: 'telegram',
      inputType: 'text',
      content: 'kept history',
    })

    // Unlinking deletes the identity; the conversation survives (FK SET NULL).
    await identity.delete()

    const page = await client
      .get('/chats')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    const chats = page.inertiaProps.chats as Array<Record<string, unknown>>
    const row = chats.find((chat) => chat.id === channel.id)
    assert.isDefined(row)
    assert.equal(row?.linked, false)
    assert.isNull(row?.channelDisplayName)
    assert.equal(row?.channel, 'telegram')
    assert.equal(row?.lastMessagePreview, 'kept history')
  })

  // R2: this asserts the props-level claim only — no composer prop is
  // sent and the serialized props contain no composer key. Component-
  // level absence (no input rendered) is covered by code review and
  // the parent's live browser check, not by source-text scanning.
  test('AC2: channel view carries the read-only notice and sends no composer prop', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-readonly@test.local')
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const identity = await makeIdentity(user, 'tg-readonly-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    await conversations.appendMessage(actor, {
      conversationId: channel.id,
      role: 'assistant',
      channel: 'telegram',
      inputType: 'text',
      content: 'from the bot',
    })
    const main = await conversations.getOrProvisionMain(user.id)
    await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'user',
      inputType: 'text',
      content: 'hello main',
    })

    for (const conversation of [channel, main]) {
      const page = await client
        .get(`/chats/${conversation.id}`)
        .withSession(await authSessionFor(user))
        .withInertia()
      page.assertStatus(200)
      page.assertInertiaComponent('chats/show')
      assert.equal(page.inertiaProps.conversation.kind, conversation.kind)
      assert.notProperty(page.inertiaProps, 'composer')
      // K089: the composer is gated by canSend (main/side only, PRV-08) —
      // the channel conversation stays composer-free, main gains it.
      assert.equal(page.inertiaProps.canSend, conversation.kind !== 'channel')
    }

    const channelPage = await client
      .get(`/chats/${channel.id}`)
      .withSession(await authSessionFor(user))
      .withInertia()
    assert.include(
      channelPage.inertiaProps.pageMessages['conversations.chats.readOnlyNotice'] as string,
      'read-only'
    )
    const messages = channelPage.inertiaProps.history.messages as Array<Record<string, unknown>>
    assert.equal(messages[0].content, 'from the bot')
    assert.isNull(channelPage.inertiaProps.history.nextCursor)
  })

  test('AC3: history paginates oldest→newest and load-older partial reload returns the older page', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-paging@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const main = await conversations.getOrProvisionMain(user.id)

    const base = DateTime.fromISO('2026-01-01T00:00:00.000Z')
    const ids: string[] = []
    for (let index = 0; index < 55; index++) {
      const message = await conversations.appendMessage(actor, {
        conversationId: main.id,
        role: index % 2 === 0 ? 'user' : 'assistant',
        inputType: 'text',
        content: `message-${index}`,
      })
      await pinCreatedAt(message.id, base.plus({ minutes: index }))
      ids.push(message.id)
    }

    const first = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
    first.assertStatus(200)
    const history = first.inertiaProps.history as {
      messages: Array<Record<string, unknown>>
      nextCursor: { createdAt: string; id: string } | null
    }
    assert.lengthOf(history.messages, 50)
    assert.deepEqual(
      history.messages.map((message) => message.id),
      ids.slice(5)
    )
    assert.isNotNull(history.nextCursor)
    assert.equal(history.nextCursor?.id, ids[5])

    const older = await client
      .get(
        `/chats/${main.id}?beforeCreatedAt=${encodeURIComponent(history.nextCursor?.createdAt ?? '')}&beforeId=${history.nextCursor?.id ?? ''}`
      )
      .withSession(session)
      .withInertiaPartialReload('chats/show', ['olderHistory'])
    older.assertStatus(200)
    const olderHistory = older.inertiaProps.olderHistory as {
      messages: Array<Record<string, unknown>>
      nextCursor: { createdAt: string; id: string } | null
    }
    assert.deepEqual(
      olderHistory.messages.map((message) => message.id),
      ids.slice(0, 5)
    )
    assert.isNull(olderHistory.nextCursor)
  })

  test('R1: exact-50 boundary — a full page with no older messages has a null nextCursor', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-exact50@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const ids = await appendPinnedMessages(conversations, actorFor(user), main.id, 50)

    const page = await client
      .get(`/chats/${main.id}`)
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    const history = page.inertiaProps.history as {
      messages: Array<Record<string, unknown>>
      nextCursor: { createdAt: string; id: string } | null
    }
    assert.lengthOf(history.messages, 50)
    assert.deepEqual(
      history.messages.map((message) => message.id),
      ids
    )
    assert.isNull(history.nextCursor)
    assert.isNull(page.inertiaProps.olderHistory)
  })

  test('R1: exact-51 boundary — cursor present, older page is exactly the one oldest message', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-exact51@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const ids = await appendPinnedMessages(conversations, actorFor(user), main.id, 51)

    const first = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
    first.assertStatus(200)
    const history = first.inertiaProps.history as {
      messages: Array<Record<string, unknown>>
      nextCursor: { createdAt: string; id: string } | null
    }
    assert.lengthOf(history.messages, 50)
    assert.deepEqual(
      history.messages.map((message) => message.id),
      ids.slice(1)
    )
    assert.isNotNull(history.nextCursor)
    assert.equal(history.nextCursor?.id, ids[1])

    const older = await client
      .get(
        `/chats/${main.id}?beforeCreatedAt=${encodeURIComponent(history.nextCursor?.createdAt ?? '')}&beforeId=${history.nextCursor?.id ?? ''}`
      )
      .withSession(session)
      .withInertiaPartialReload('chats/show', ['olderHistory'])
    older.assertStatus(200)
    const olderHistory = older.inertiaProps.olderHistory as {
      messages: Array<Record<string, unknown>>
      nextCursor: { createdAt: string; id: string } | null
    }
    assert.deepEqual(
      olderHistory.messages.map((message) => message.id),
      ids.slice(0, 1)
    )
    assert.isNull(olderHistory.nextCursor)
  })

  test('R1: half cursor and invalid ISO cursor take the invalid-request handling (redirect + flash)', async ({
    client,
  }) => {
    const user = await createUser('chats-cursor-bad@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const ids = await appendPinnedMessages(conversations, actorFor(user), main.id, 2)

    for (const query of [
      `beforeId=${ids[1]}`,
      `beforeCreatedAt=not-a-datetime&beforeId=${ids[1]}`,
    ]) {
      const response = await client
        .get(`/chats/${main.id}?${query}`)
        .withSession(session)
        .header('referer', `/chats/${main.id}`)
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('error', 'The conversation request is invalid.')
    }
  })

  test('R1: non-uuid beforeId fails Vine validation (redirect back with the field error)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-cursor-uuid@test.local')
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    await appendPinnedMessages(conversations, actorFor(user), main.id, 1)

    const response = await client
      .get(`/chats/${main.id}?beforeCreatedAt=2026-01-01T00:00:00.000Z&beforeId=not-a-uuid`)
      .withSession(await authSessionFor(user))
      .header('referer', `/chats/${main.id}`)
      .redirects(0)
    response.assertStatus(302)
    response.assertFlashMessage('inputErrorsBag')
    assert.property(response.flashMessage('inputErrorsBag'), 'beforeId')
  })

  test('R1: cursor request against a temporary conversation 404s', async ({ assert, client }) => {
    const user = await createUser('chats-temp-cursor@test.local')
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const temporary = await conversations.createTemporaryConversation(actor)
    const ids = await appendPinnedMessages(conversations, actor, temporary.id, 2)

    const page = await client
      .get(`/chats/${temporary.id}?beforeCreatedAt=2026-01-01T00:01:00.000Z&beforeId=${ids[1]}`)
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(404)
    page.assertInertiaComponent('errors/not_found')
    assert.notInclude(JSON.stringify(page.inertiaProps), 'message-0')
  })

  test('R4: unlinked channel fallback name comes from the latest message carrying a channel', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-r4@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const identity = await makeIdentity(user, 'tg-r4-1', 'Gone Name')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const base = DateTime.fromISO('2026-01-01T00:00:00.000Z')
    const older = await conversations.appendMessage(actor, {
      conversationId: channel.id,
      role: 'user',
      channel: 'telegram',
      inputType: 'text',
      content: 'from telegram',
    })
    await pinCreatedAt(older.id, base)
    const newer = await conversations.appendMessage(actor, {
      conversationId: channel.id,
      role: 'assistant',
      inputType: 'text',
      content: 'web followup',
    })
    await pinCreatedAt(newer.id, base.plus({ minutes: 5 }))

    await identity.delete()

    const index = await client.get('/chats').withSession(session).withInertia()
    index.assertStatus(200)
    const row = (index.inertiaProps.chats as Array<Record<string, unknown>>).find(
      (chat) => chat.id === channel.id
    )
    assert.isDefined(row)
    assert.equal(row?.linked, false)
    assert.isNull(row?.channelDisplayName)
    assert.equal(row?.channel, 'telegram')
    assert.equal(row?.lastMessagePreview, 'web followup')

    const view = await client.get(`/chats/${channel.id}`).withSession(session).withInertia()
    view.assertStatus(200)
    assert.equal(view.inertiaProps.conversation.channel, 'telegram')
    assert.equal(view.inertiaProps.conversation.linked, false)
  })

  test('R5: preview uses the latest content-bearing message, not a card-only newest message', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-r5@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const main = await conversations.getOrProvisionMain(user.id)
    const side = await conversations.createSideConversation(actor)

    const base = DateTime.fromISO('2026-01-01T00:00:00.000Z')
    const text = await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'real text preview',
    })
    await pinCreatedAt(text.id, base)
    const cardOnly = await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: null,
      card: { type: 'reminder', id: '01900000-0000-7000-8000-000000000002' },
    })
    await pinCreatedAt(cardOnly.id, base.plus({ minutes: 10 }))

    // A conversation with only a card-only message keeps the empty preview.
    await conversations.appendMessage(actor, {
      conversationId: side.id,
      role: 'assistant',
      inputType: 'text',
      content: null,
      card: { type: 'reminder', id: '01900000-0000-7000-8000-000000000003' },
    })

    const page = await client.get('/chats').withSession(session).withInertia()
    page.assertStatus(200)
    const chats = page.inertiaProps.chats as Array<Record<string, unknown>>
    const mainRow = chats.find((chat) => chat.id === main.id)
    assert.equal(mainRow?.lastMessagePreview, 'real text preview')
    assert.isString(mainRow?.lastActivityAt)

    const sideRow = chats.find((chat) => chat.id === side.id)
    assert.isDefined(sideRow)
    assert.isNull(sideRow?.lastMessagePreview)
  })

  test('AC3: approval and task cards resolve live records; unknown cards stay neutral placeholders', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-cards@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const main = await conversations.getOrProvisionMain(user.id)

    const approval = await makePendingApproval(user)
    await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'please approve',
      card: { type: 'approval', id: approval.id },
    })

    const runRepository = new RunRepository()
    const task = await db.transaction((trx) =>
      runRepository.createTask(
        { userId: user.id, conversationId: main.id, title: 'Original title' },
        trx
      )
    )
    await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'task attached',
      card: { type: 'task', id: task.id },
    })

    // Unknown type carrying extra stored fields that must never render.
    await conversations.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'mystery card',
      card: {
        type: 'reminder',
        id: '01900000-0000-7000-8000-000000000001',
        status: 'approved',
        payload: { marker: 'stored-secret-marker' },
      },
    })

    const messagesOf = async () => {
      const page = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
      page.assertStatus(200)
      return page.inertiaProps.history.messages as Array<{
        content: string | null
        card: Record<string, unknown> | null
      }>
    }

    let messages = await messagesOf()
    const approvalCard = messages.find((m) => m.content === 'please approve')?.card
    assert.equal(approvalCard?.type, 'approval')
    assert.equal(approvalCard?.id, approval.id)
    assert.equal(approvalCard?.status, 'pending')
    assert.equal(approvalCard?.actionType, 'send_email')
    assert.equal(approvalCard?.recipient, 'a@example.test')
    assert.notProperty(approvalCard, 'payload')

    const taskCard = messages.find((m) => m.content === 'task attached')?.card
    assert.equal(taskCard?.type, 'task')
    assert.equal(taskCard?.title, 'Original title')

    const unknownCard = messages.find((m) => m.content === 'mystery card')?.card
    assert.equal(unknownCard?.type, 'reminder')
    assert.equal(unknownCard?.id, '01900000-0000-7000-8000-000000000001')
    assert.isNull(unknownCard?.status)
    assert.notInclude(JSON.stringify(messages), 'stored-secret-marker')

    // The stored stub is untouched; only the live resolution changes.
    const stored = await Message.query()
      .where('conversation_id', main.id)
      .orderBy('createdAt', 'asc')
    assert.deepEqual((stored[0].card as Record<string, unknown>).type, 'approval')

    await Approval.query().where('id', approval.id).update({ status: 'approved' })
    await Task.query().where('id', task.id).update({ status: 'completed', title: 'Renamed' })

    messages = await messagesOf()
    assert.equal(messages.find((m) => m.content === 'please approve')?.card?.status, 'approved')
    const liveTaskCard = messages.find((m) => m.content === 'task attached')?.card
    assert.equal(liveTaskCard?.status, 'completed')
    assert.equal(liveTaskCard?.title, 'Renamed')
  })

  test('AC4: foreign conversation ids 404, temporary chats are excluded and 404, guests redirect to login', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-authz@test.local')
    const other = await createUser('chats-authz-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const actor = actorFor(user)
    const main = await conversations.getOrProvisionMain(user.id)
    const temporary = await conversations.createTemporaryConversation(actor)
    await conversations.appendMessage(actor, {
      conversationId: temporary.id,
      role: 'user',
      inputType: 'text',
      content: 'secret draft',
    })

    const foreign = await client
      .get(`/chats/${main.id}`)
      .withSession(await authSessionFor(other))
      .withInertia()
    foreign.assertStatus(404)
    foreign.assertInertiaComponent('errors/not_found')

    const tempDirect = await client
      .get(`/chats/${temporary.id}`)
      .withSession(await authSessionFor(user))
      .withInertia()
    tempDirect.assertStatus(404)

    const index = await client
      .get('/chats')
      .withSession(await authSessionFor(user))
      .withInertia()
    const ids = (index.inertiaProps.chats as Array<Record<string, unknown>>).map((chat) => chat.id)
    assert.notInclude(ids, temporary.id)
    assert.notInclude(JSON.stringify(index.inertiaProps), 'secret draft')

    const guest = await client.get('/chats').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')

    const guestView = await client.get(`/chats/${main.id}`).redirects(0)
    guestView.assertStatus(302)
    guestView.assertHeader('location', '/login')
  })

  test('empty states: opening chats without a main conversation provisions one empty main, once', async ({
    assert,
    client,
  }) => {
    const user = await createUser('chats-empty@test.local')
    const session = await authSessionFor(user)
    const conversations = await app.container.make(ConversationService)

    const index = await client.get('/chats').withSession(session).withInertia()
    index.assertStatus(200)
    index.assertInertiaComponent('chats/index')
    assert.lengthOf(index.inertiaProps.chats, 1)
    assert.equal(index.inertiaProps.chats[0].kind, 'main')
    assert.equal(index.inertiaProps.canSend, true)
    assert.isString(index.inertiaProps.pageMessages['conversations.chats.emptyList'])

    // A second visit reuses the same main conversation (PRV-07).
    await client.get('/chats').withSession(session).withInertia()
    assert.lengthOf(await Conversation.query().where('user_id', user.id), 1)

    const main = await conversations.getOrProvisionMain(user.id)
    const view = await client.get(`/chats/${main.id}`).withSession(session).withInertia()
    view.assertStatus(200)
    assert.deepEqual(view.inertiaProps.history.messages, [])
    assert.isNull(view.inertiaProps.history.nextCursor)
    assert.isString(view.inertiaProps.pageMessages['conversations.chats.emptyConversation'])
  })
})
