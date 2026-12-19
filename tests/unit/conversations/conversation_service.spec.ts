import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Conversation from '#models/conversation'
import Message from '#models/message'
import ConversationService from '#services/conversations/conversation_service'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import InvalidConversationRequestException from '#exceptions/conversations/invalid_conversation_request_exception'
import InvalidMessageException from '#exceptions/conversations/invalid_message_exception'

const PASSWORD = 'secret-password'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Conversation User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function makeIdentity(user: User, externalId: string): Promise<ChannelIdentity> {
  return ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Omar',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
}

/** Pins a stored message to an exact timestamp so ordering tests are deterministic. */
async function setCreatedAt(messageId: string, at: DateTime): Promise<void> {
  await Message.query().where('id', messageId).update({ createdAt: at.toJSDate() })
}

test.group('ConversationService lifecycle (K038)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: getOrProvisionMain creates exactly one main conversation and is idempotent', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-main@test.local')
    const other = await makeUser('conv-main-other@test.local')

    const first = await service.getOrProvisionMain(user.id)
    const second = await service.getOrProvisionMain(user.id)

    assert.equal(second.id, first.id)
    assert.equal(first.kind, 'main')
    assert.equal(first.userId, user.id)
    assert.lengthOf(await Conversation.query().where('user_id', user.id), 1)

    const otherMain = await service.getOrProvisionMain(other.id)
    assert.notEqual(otherMain.id, first.id)
    assert.equal(otherMain.userId, other.id)
  })

  test('each linked identity resolves to exactly one channel conversation', async ({ assert }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-channel@test.local')
    const identity = await makeIdentity(user, '700001')

    const resolved = await db.transaction(async (trx) => {
      const a = await service.getOrCreateChannelConversation(user.id, identity.id, trx)
      const b = await service.getOrCreateChannelConversation(user.id, identity.id, trx)
      assert.equal(b.id, a.id)
      return a
    })

    assert.equal(resolved.kind, 'channel')
    assert.equal(resolved.channelIdentityId, identity.id)
    assert.equal(resolved.userId, user.id)
    assert.lengthOf(await Conversation.query().where('channel_identity_id', identity.id), 1)

    // A foreign user never resolves someone else's channel conversation:
    // the per-identity unique rejects the insert and the user-scoped
    // re-read finds nothing, so the whole caller transaction rolls back.
    const stranger = await makeUser('conv-channel-stranger@test.local')
    await assert.rejects(async () => {
      await db.transaction((trx) =>
        service.getOrCreateChannelConversation(stranger.id, identity.id, trx)
      )
    })
    assert.lengthOf(await Conversation.query().where('channel_identity_id', identity.id), 1)
  })

  test('side conversations: create, title default, and foreign-id not-found isolation', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-side@test.local')
    const other = await makeUser('conv-side-other@test.local')

    const untitled = await service.createSideConversation(actorFor(user))
    assert.equal(untitled.kind, 'side')
    assert.isNull(untitled.title)
    assert.equal(untitled.userId, user.id)

    const titled = await service.createSideConversation(actorFor(user), { title: '  Trip plan  ' })
    assert.equal(titled.title, 'Trip plan')

    const own = await service.getConversationForUser(user.id, titled.id)
    assert.equal(own.id, titled.id)

    await assert.rejects(
      () => service.getConversationForUser(other.id, titled.id),
      ConversationNotFoundException
    )
    await assert.rejects(
      () => service.getConversationForUser(user.id, '01900000-0000-7000-8000-000000000000'),
      ConversationNotFoundException
    )
    await assert.rejects(
      () => service.getHistory(other.id, titled.id),
      ConversationNotFoundException
    )
  })

  test('listConversations puts main first, then recent activity, and filters by kind', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-list@test.local')
    const actor = actorFor(user)

    const main = await service.getOrProvisionMain(user.id)
    const olderSide = await service.createSideConversation(actor, { title: 'older' })
    const activeSide = await service.createSideConversation(actor, { title: 'active' })

    // The second side chat gets the latest activity.
    await service.appendMessage(actor, {
      conversationId: activeSide.id,
      role: 'user',
      inputType: 'text',
      content: 'hello',
    })

    const all = await service.listConversations(user.id)
    assert.deepEqual(
      all.map((row) => row.id),
      [main.id, activeSide.id, olderSide.id]
    )

    const sides = await service.listConversations(user.id, { kinds: ['side'] })
    assert.deepEqual(
      sides.map((row) => row.id),
      [activeSide.id, olderSide.id]
    )

    await assert.rejects(
      () => service.listConversations(user.id, { kinds: ['bogus' as never] }),
      InvalidConversationRequestException
    )
  })

  test('appendMessage validates the write path and touches last_message_at in the same transaction', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-append@test.local')
    const other = await makeUser('conv-append-other@test.local')
    const actor = actorFor(user)
    const main = await service.getOrProvisionMain(user.id)

    const message = await service.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      channel: 'web',
      inputType: 'text',
      content: 'Here is your reminder.',
      card: { type: 'future_kind', id: '01900000-0000-7000-8000-000000000001' },
    })
    assert.equal(message.userId, user.id)
    assert.equal(message.conversationId, main.id)
    assert.equal(message.role, 'assistant')
    assert.isNull(message.externalMessageId)
    assert.deepEqual(message.card, {
      type: 'future_kind',
      id: '01900000-0000-7000-8000-000000000001',
    })

    // K038-R1 (SCH-06): a suggestion stub carries `action`, not `id`.
    const suggestion = await service.appendMessage(actor, {
      conversationId: main.id,
      role: 'assistant',
      inputType: 'text',
      content: 'Want me to create this task?',
      card: { type: 'suggestion', action: 'create_task' },
    })
    assert.deepEqual(suggestion.card, { type: 'suggestion', action: 'create_task' })

    const touched = await Conversation.findOrFail(main.id)
    assert.isNotNull(touched.lastMessageAt)

    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'bogus' as never,
          inputType: 'text',
          content: 'x',
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'user',
          inputType: 'bogus' as never,
          content: 'x',
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'assistant',
          inputType: 'text',
          card: { type: 'reminder' },
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'assistant',
          inputType: 'text',
          content: 'suggestion without an action',
          card: { type: 'suggestion' },
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'assistant',
          inputType: 'text',
          content: 'suggestion with a blank action',
          card: { type: 'suggestion', action: '  ' },
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actor, {
          conversationId: main.id,
          role: 'assistant',
          inputType: 'file',
          attachmentSummary: ['not-a-plain-object'] as never,
        }),
      InvalidMessageException
    )
    await assert.rejects(
      () =>
        service.appendMessage(actorFor(other), {
          conversationId: main.id,
          role: 'user',
          inputType: 'text',
          content: 'foreign',
        }),
      ConversationNotFoundException
    )

    // Only the valid appends landed (reminder stub + suggestion stub).
    assert.lengthOf(await Message.query().where('user_id', user.id), 2)
  })

  test('AC3: history is chronological with stable composite-cursor pagination across a shared timestamp', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-history@test.local')
    const actor = actorFor(user)
    const main = await service.getOrProvisionMain(user.id)

    const day = DateTime.fromISO('2026-01-01T10:00:00Z')
    const stamp = day.plus({ hours: 2 })
    const appended: Message[] = []
    for (let i = 1; i <= 5; i++) {
      const message = await service.appendMessage(actor, {
        conversationId: main.id,
        role: i % 2 === 0 ? 'assistant' : 'user',
        inputType: 'text',
        content: `m${i}`,
      })
      // Every row shares one timestamp: pagination must fall back to the id.
      await setCreatedAt(message.id, stamp)
      appended.push(message)
    }
    const expectedOrder = appended.map((row) => row.id).sort()

    const all = await service.getHistory(user.id, main.id, { limit: 50 })
    assert.deepEqual(
      all.map((row) => row.id),
      expectedOrder
    )
    assert.deepEqual(
      all.map((row) => row.content),
      expectedOrder.map((id) => appended.find((row) => row.id === id)?.content)
    )

    const page1 = await service.getHistory(user.id, main.id, { limit: 2 })
    assert.deepEqual(
      page1.map((row) => row.id),
      expectedOrder.slice(3)
    )

    // Cursor = first row of the page just read (oldest on that page).
    const page2 = await service.getHistory(user.id, main.id, {
      limit: 2,
      beforeCursor: { createdAt: page1[0].createdAt, id: page1[0].id },
    })
    assert.deepEqual(
      page2.map((row) => row.id),
      expectedOrder.slice(1, 3)
    )

    const page3 = await service.getHistory(user.id, main.id, {
      limit: 2,
      beforeCursor: { createdAt: page2[0].createdAt, id: page2[0].id },
    })
    assert.deepEqual(
      page3.map((row) => row.id),
      expectedOrder.slice(0, 1)
    )

    const exhausted = await service.getHistory(user.id, main.id, {
      limit: 2,
      beforeCursor: { createdAt: page3[0].createdAt, id: page3[0].id },
    })
    assert.lengthOf(exhausted, 0)

    await assert.rejects(
      () => service.getHistory(user.id, main.id, { limit: 0 }),
      InvalidConversationRequestException
    )
    await assert.rejects(
      () => service.getHistory(user.id, main.id, { limit: 201 }),
      InvalidConversationRequestException
    )
    await assert.rejects(
      () =>
        service.getHistory(user.id, main.id, {
          beforeCursor: { createdAt: DateTime.invalid('nope'), id: 'x' },
        }),
      InvalidConversationRequestException
    )
  })

  test('AC4: context merges main+channel+side chronologically, excludes temporary, and the cap keeps the latest', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-context@test.local')
    const other = await makeUser('conv-context-other@test.local')
    const actor = actorFor(user)

    const main = await service.getOrProvisionMain(user.id)
    const identity = await makeIdentity(user, '700002')
    const channel = await db.transaction((trx) =>
      service.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const side = await service.createSideConversation(actor)
    const temporary = await service.createTemporaryConversation(actor)
    const otherMain = await service.getOrProvisionMain(other.id)

    const base = DateTime.fromISO('2026-02-01T09:00:00Z')
    const seed = async (
      conversationId: string,
      author: typeof actor,
      content: string,
      minutes: number
    ) => {
      const message = await service.appendMessage(author, {
        conversationId,
        role: 'user',
        inputType: 'text',
        content,
      })
      await setCreatedAt(message.id, base.plus({ minutes }))
      return message
    }

    await seed(main.id, actor, 'main-1', 0)
    await seed(channel.id, actor, 'channel-1', 1)
    await seed(temporary.id, actor, 'temporary-1', 2)
    await seed(side.id, actor, 'side-1', 3)
    await seed(main.id, actor, 'main-2', 4)
    await seed(otherMain.id, actorFor(other), 'other-1', 5)

    const merged = await service.getContextMessages(user.id, { limit: 100 })
    assert.deepEqual(
      merged.map((row) => row.content),
      ['main-1', 'channel-1', 'side-1', 'main-2']
    )

    const capped = await service.getContextMessages(user.id, { limit: 2 })
    assert.deepEqual(
      capped.map((row) => row.content),
      ['side-1', 'main-2']
    )

    // K038-Q1: temporary exclusion from context is unconditional (PRV-03)
    // — there is no opt-in; the temporary chat's own messages stay
    // readable through its history below.
    const tempHistory = await service.getHistory(user.id, temporary.id)
    assert.deepEqual(
      tempHistory.map((row) => row.content),
      ['temporary-1']
    )

    await assert.rejects(
      () => service.getContextMessages(user.id, { limit: 0 }),
      InvalidConversationRequestException
    )
    await assert.rejects(
      () => service.getContextMessages(user.id, { limit: 1001 }),
      InvalidConversationRequestException
    )
  })

  test('AC2: deleting a channel identity keeps its conversation and messages (identity FK nulled)', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const identities = await app.container.make(ChannelIdentityRepository)
    const user = await makeUser('conv-retention@test.local')
    const actor = actorFor(user)
    const identity = await makeIdentity(user, '700010')

    const channel = await db.transaction((trx) =>
      service.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const stored = await service.appendMessage(actor, {
      conversationId: channel.id,
      role: 'user',
      channel: 'telegram',
      inputType: 'text',
      content: 'keep me after unlink',
    })

    // K035 unlink deletes the identity row; the conversation survives
    // with its FK nulled and its history intact (database.md section 3).
    await db.transaction((trx) => identities.deleteById(identity.id, trx))

    assert.isNull(await ChannelIdentity.find(identity.id))
    const surviving = await Conversation.findOrFail(channel.id)
    assert.equal(surviving.kind, 'channel')
    assert.isNull(surviving.channelIdentityId)
    assert.equal(surviving.userId, user.id)

    const messages = await Message.query().where('conversation_id', channel.id)
    assert.lengthOf(messages, 1)
    assert.equal(messages[0].id, stored.id)
    assert.equal(messages[0].content, 'keep me after unlink')

    const history = await service.getHistory(user.id, channel.id)
    assert.deepEqual(
      history.map((row) => row.id),
      [stored.id]
    )
  })
})

/**
 * K038 AC1 race: two real concurrent transactions provision the main
 * conversation. Outside the global transaction so each call opens its own
 * transaction, mirroring the K035-R1 pattern; the user row (and its
 * conversations, via cascade) is deleted afterwards.
 */
test.group('ConversationService concurrent main provisioning (K038)', (group) => {
  group.tap((t) => t.timeout(30_000))

  test('two concurrent getOrProvisionMain calls create exactly one main row', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-race@test.local')
    try {
      const [a, b] = await Promise.all([
        service.getOrProvisionMain(user.id),
        service.getOrProvisionMain(user.id),
      ])
      assert.equal(a.id, b.id)
      assert.lengthOf(await Conversation.query().where('user_id', user.id).where('kind', 'main'), 1)
    } finally {
      await User.query().where('id', user.id).delete()
    }
  })

  test('two concurrent channel resolves inside caller transactions create exactly one row', async ({
    assert,
  }) => {
    const service = await app.container.make(ConversationService)
    const user = await makeUser('conv-race-channel@test.local')
    const identity = await makeIdentity(user, '700003')
    try {
      const [a, b] = await Promise.all([
        db.transaction((trx) => service.getOrCreateChannelConversation(user.id, identity.id, trx)),
        db.transaction((trx) => service.getOrCreateChannelConversation(user.id, identity.id, trx)),
      ])
      assert.equal(a.id, b.id)
      assert.lengthOf(await Conversation.query().where('channel_identity_id', identity.id), 1)
    } finally {
      await User.query().where('id', user.id).delete()
    }
  })
})
