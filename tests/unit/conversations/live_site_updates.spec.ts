import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import ConversationService from '#services/conversations/conversation_service'
import ChannelMessageService from '#services/conversations/channel_message_service'
import PersonalizationService from '#services/personalization/personalization_service'
import { LiveUpdates, type AssistantExpressionUpdate } from '#contracts/live_updates'

const PASSWORD = 'secret-password'

class RecordingLiveUpdates extends LiveUpdates {
  drafts: Array<{ userId: string; conversationId: string; taskId: string; text: string }> = []
  changed: Array<{ userId: string; conversationId: string }> = []
  assistantChangedCalls: string[] = []
  expressions: AssistantExpressionUpdate[] = []
  throwOnAssistantChanged = false

  conversationDraft(userId: string, conversationId: string, taskId: string, text: string): void {
    this.drafts.push({ userId, conversationId, taskId, text })
  }

  conversationChanged(userId: string, conversationId: string): void {
    this.changed.push({ userId, conversationId })
  }

  assistantExpression(_userId: string, update: AssistantExpressionUpdate): void {
    this.expressions.push(update)
  }

  assistantChanged(userId: string): void {
    this.assistantChangedCalls.push(userId)
    if (this.throwOnAssistantChanged) {
      throw new Error('broadcast down')
    }
  }
}

type Cleanup = (callback: () => void | Promise<void>) => void

function swapLiveUpdates(cleanup: Cleanup): RecordingLiveUpdates {
  const fake = new RecordingLiveUpdates()
  app.container.swap(LiveUpdates, () => fake)
  cleanup(() => app.container.restore(LiveUpdates))
  return fake
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 5)
    await promise
  }
}

async function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, ms)
  await promise
}

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Live Updates Tester',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

test.group('Live site updates (K091)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('appendMessage fires conversationChanged once after commit', async ({ assert, cleanup }) => {
    const live = swapLiveUpdates(cleanup)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('live-append@test.local')
    const main = await conversations.getOrProvisionMain(user.id)

    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: main.id, role: 'user', inputType: 'text', content: 'hi live' }
    )
    await waitFor(() => live.changed.length > 0)

    assert.deepEqual(live.changed, [{ userId: user.id, conversationId: main.id }])
  })

  test('a rolled-back appendMessage transaction sends no event', async ({ assert, cleanup }) => {
    const live = swapLiveUpdates(cleanup)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('live-rollback@test.local')
    const main = await conversations.getOrProvisionMain(user.id)

    await assert.rejects(() =>
      db.transaction(async (trx) => {
        await conversations.appendMessage(
          { userId: user.id, via: 'dashboard' },
          { conversationId: main.id, role: 'user', inputType: 'text', content: 'doomed' },
          trx
        )
        throw new Error('rollback please')
      })
    )
    await delay(100)

    assert.lengthOf(live.changed, 0)
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
  })

  test('inbound telegram text fires changed once; replay and reaction add none', async ({
    assert,
    cleanup,
  }) => {
    const live = swapLiveUpdates(cleanup)
    const channels = await app.container.make(ChannelMessageService)
    const user = await makeUser('live-inbound@test.local')
    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'live-tg-1',
      displayName: 'Live TG',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })

    const message = {
      channel: 'telegram',
      externalUserId: 'tg-live-user',
      externalChatId: 'live-chat-1',
      externalMessageId: '9001',
      kind: 'text' as const,
      text: 'مرحبا من تيليجرام',
    }
    const first = await channels.recordChannelMessage({
      userId: user.id,
      channelIdentityId: identity.id,
      message,
    })
    assert.equal(first, 'recorded')
    await waitFor(() => live.changed.length > 0)
    assert.lengthOf(live.changed, 1)

    const replay = await channels.recordChannelMessage({
      userId: user.id,
      channelIdentityId: identity.id,
      message,
    })
    assert.equal(replay, 'duplicate')
    await delay(100)
    assert.lengthOf(live.changed, 1)

    const reaction = await channels.recordChannelMessage({
      userId: user.id,
      channelIdentityId: identity.id,
      message: {
        channel: 'telegram',
        externalUserId: 'tg-live-user',
        externalChatId: 'live-chat-1',
        externalMessageId: '9001',
        kind: 'reaction',
        updateId: 'upd-reaction-1',
        reactions: [{ emoji: '👍' }],
      },
    })
    assert.equal(reaction, 'recorded')
    await delay(100)
    assert.lengthOf(live.changed, 1)
  })

  test('updateProfile fires assistantChanged after commit; a throwing broadcast never fails the save', async ({
    assert,
    cleanup,
  }) => {
    const live = swapLiveUpdates(cleanup)
    const personalization = await app.container.make(PersonalizationService)
    const user = await makeUser('live-profile@test.local')

    const saved = await personalization.updateProfile(
      { userId: user.id, via: 'channel' },
      { assistantName: 'أحمد' }
    )
    assert.equal(saved.assistantName, 'أحمد')
    assert.deepEqual(live.assistantChangedCalls, [user.id])

    live.throwOnAssistantChanged = true
    const savedAgain = await personalization.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { assistantName: 'Sara' }
    )
    assert.equal(savedAgain.assistantName, 'Sara')
    const reread = await personalization.getOrProvisionProfile(user.id)
    assert.equal(reread.assistantName, 'Sara')
  })
})
