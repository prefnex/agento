import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import Message from '#models/message'
import Reminder from '#models/reminder'
import Task from '#models/task'
import UserPreference from '#models/user_preference'
import ConversationService from '#services/conversations/conversation_service'
import ReminderService from '#services/schedule/reminder_service'
import SuggestionService from '#services/schedule/suggestion_service'
import { SuggestRecurrenceTool } from '#agent/tools/reminder_tools'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'
import type { Actor } from '#services/actor'

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Suggestions Tester',
    email,
    password: 'secret-password',
    timezone: 'Africa/Cairo',
    locale: 'en',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'channel' }
}

const DRAFT = { body: 'ملخص الصباح', recurrence: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0' }

async function suggestionMessages(userId: string): Promise<Message[]> {
  const messages = await Message.query().where('userId', userId).orderBy('createdAt', 'asc')
  return messages.filter((m) => {
    const card = m.card as Record<string, unknown> | null
    return card?.type === 'suggestion'
  })
}

test.group('In-chat recurrence suggestions (K056)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('SCH-06: one tap on the card creates the recurring reminder and confirms in chat', async ({
    assert,
  }) => {
    const user = await createUser('sug-ac1@test.local')
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)

    const emitted = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    assert.equal(emitted.outcome, 'suggested')
    const cards = await suggestionMessages(user.id)
    assert.lengthOf(cards, 1)
    const card = cards[0].card as Record<string, unknown>
    assert.equal(card.status, 'pending')
    const action = card.action as Record<string, unknown>
    assert.equal(action.kind, 'reminder')

    const accepted = await suggestions.acceptSuggestion(actorFor(user), cards[0].id)
    assert.equal(accepted.outcome, 'accepted')
    const reminders = await Reminder.query().where('userId', user.id)
    assert.lengthOf(reminders, 1)
    assert.equal(reminders[0].kind, 'self')
    assert.include(reminders[0].recurrence ?? '', 'FREQ=DAILY')
    assert.equal(reminders[0].body, 'ملخص الصباح')

    // Confirmation lands in the same chat with the reminder card.
    const messages = await Message.query().where('userId', user.id).orderBy('createdAt', 'asc')
    const confirmation = messages.find((m) => {
      const c = m.card as Record<string, unknown> | null
      return c?.type === 'reminder' && c?.id === reminders[0].id
    })
    assert.exists(confirmation)
    assert.include(confirmation!.content ?? '', 'scheduled')

    // The stamped card can never create twice.
    const again = await suggestions.acceptSuggestion(actorFor(user), cards[0].id)
    assert.equal(again.outcome, 'already_accepted')
    assert.lengthOf(await Reminder.query().where('userId', user.id), 1)
    const stamped = await Message.findOrFail(cards[0].id)
    assert.equal((stamped.card as Record<string, unknown>).status, 'accepted')
  })

  test('R3: two simultaneous accepts create exactly one reminder and one confirmation', async ({
    assert,
  }) => {
    const user = await createUser('sug-r3@test.local')
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)
    await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    const [card] = await suggestionMessages(user.id)

    const results = await Promise.all([
      suggestions.acceptSuggestion(actorFor(user), card.id),
      suggestions.acceptSuggestion(actorFor(user), card.id),
    ])
    const outcomes = results.map((r) => r.outcome).sort()
    assert.deepEqual(outcomes, ['accepted', 'already_accepted'])
    assert.lengthOf(await Reminder.query().where('userId', user.id), 1)
    const messages = await Message.query().where('userId', user.id)
    const confirmations = messages.filter(
      (m) => typeof m.content === 'string' && m.content.includes("Done — it's scheduled.")
    )
    assert.lengthOf(confirmations, 1)
    const stamped = await Message.findOrFail(card.id)
    assert.equal((stamped.card as Record<string, unknown>).status, 'accepted')
  })

  test('SCH-04: with suggestions off, no card is ever emitted', async ({ assert }) => {
    const user = await createUser('sug-off@test.local')
    await UserPreference.create({ userId: user.id, reminderSuggestions: false })
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)

    const result = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    assert.deepEqual(result, { outcome: 'suppressed', reason: 'preferences_off' })
    assert.lengthOf(await suggestionMessages(user.id), 0)
  })

  test('dismissing is remembered per conversation (no nagging, other chats unaffected)', async ({
    assert,
  }) => {
    const user = await createUser('sug-dismiss@test.local')
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)
    const side = await conversations.createSideConversation(actorFor(user))

    const emitted = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    assert.equal(emitted.outcome, 'suggested')
    const [card] = await suggestionMessages(user.id)
    const dismissed = await suggestions.dismissSuggestion(actorFor(user), card.id)
    assert.equal(dismissed.outcome, 'dismissed')
    const stamped = await Message.findOrFail(card.id)
    assert.equal((stamped.card as Record<string, unknown>).status, 'dismissed')

    // Same draft, same conversation: suppressed as dismissed.
    const again = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    assert.deepEqual(again, { outcome: 'suppressed', reason: 'dismissed' })
    assert.lengthOf(await suggestionMessages(user.id), 1)

    // Same draft, different conversation: offered again.
    const elsewhere = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: side.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    assert.equal(elsewhere.outcome, 'suggested')
    assert.lengthOf(await suggestionMessages(user.id), 2)
  })

  test('task-kind suggestion accept creates the planned task and confirms in chat', async ({
    assert,
  }) => {
    const user = await createUser('sug-task@test.local')
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)

    const emitted = await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'task',
      draft: {
        title: 'مراجعة أسبوعية',
        steps: [{ kind: 'input', title: 'اجمع النقاط' }],
        recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TH;BYHOUR=17;BYMINUTE=0',
      },
    })
    assert.equal(emitted.outcome, 'suggested')
    const [card] = await suggestionMessages(user.id)
    const accepted = await suggestions.acceptSuggestion(actorFor(user), card.id)
    assert.equal(accepted.outcome, 'accepted')
    if (accepted.outcome !== 'accepted') {
      throw new Error('expected accepted')
    }
    const task = await Task.findOrFail(accepted.createdId)
    assert.equal(task.userId, user.id)
    assert.equal(task.title, 'مراجعة أسبوعية')
    const plan = task.plan as Record<string, unknown>
    assert.include(String(plan.recurrence ?? ''), 'FREQ=WEEKLY')
    const messages = await Message.query().where('userId', user.id)
    assert.isTrue(
      messages.some((m) => {
        const c = m.card as Record<string, unknown> | null
        return c?.type === 'task' && c?.id === task.id
      })
    )
  })

  test('the suggest_recurrence tool emits the card through the run-tool surface', async ({
    assert,
  }) => {
    const user = await createUser('sug-tool@test.local')
    const conversations = await app.container.make(ConversationService)
    const reminders = await app.container.make(ReminderService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)
    const tool = new SuggestRecurrenceTool(async () => ({ reminders, suggestions }))
    const raw = await tool.execute(
      {
        userId: user.id,
        conversationId: main.id,
        taskId: '00000000-0000-7000-8000-000000000000',
        signal: new AbortController().signal,
      },
      { kind: 'reminder', body: DRAFT.body, recurrence: DRAFT.recurrence }
    )
    const result = raw as Record<string, unknown>
    assert.equal(result.outcome, 'suggested')
    assert.lengthOf(await suggestionMessages(user.id), 1)

    // A malformed draft fails honestly instead of landing a dead card.
    let caught: unknown = null
    try {
      await suggestions.suggestRecurrence(actorFor(user), {
        conversationId: main.id,
        kind: 'reminder',
        draft: { body: 'x', recurrence: 'not-a-rule' },
      })
    } catch (error) {
      caught = error
    }
    assert.isTrue(caught instanceof InvalidReminderRequestException)
    assert.equal((caught as InvalidReminderRequestException).reason, 'invalid_recurrence')
    assert.lengthOf(await suggestionMessages(user.id), 1)
  })

  test('telegram go/no buttons accept and dismiss as the linked owner', async ({ assert }) => {
    const user = await createUser('sug-callback@test.local')
    const conversations = await app.container.make(ConversationService)
    const suggestions = await app.container.make(SuggestionService)
    const main = await conversations.getOrProvisionMain(user.id)

    await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: DRAFT,
    })
    const [card] = await suggestionMessages(user.id)
    const accepted = await suggestions.handleChannelCallback({
      userId: user.id,
      callbackData: `suggestion_go:${card.id}`,
    })
    assert.equal(accepted.outcome, 'accepted')
    assert.lengthOf(await Reminder.query().where('userId', user.id), 1)

    // Dismiss on a fresh card; a foreign user id can do neither.
    await suggestions.suggestRecurrence(actorFor(user), {
      conversationId: main.id,
      kind: 'reminder',
      draft: { body: 'غيره', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=9;BYMINUTE=0' },
    })
    const cards = await suggestionMessages(user.id)
    const fresh = cards[cards.length - 1]
    const foreign = await suggestions.handleChannelCallback({
      userId: '00000000-0000-7000-8000-000000000000',
      callbackData: `suggestion_no:${fresh.id}`,
    })
    assert.equal(foreign.outcome, 'ignored')
    const dismissed = await suggestions.handleChannelCallback({
      userId: user.id,
      callbackData: `suggestion_no:${fresh.id}`,
    })
    assert.equal(dismissed.outcome, 'dismissed')
    assert.lengthOf(await Reminder.query().where('userId', user.id), 1)
  })
})
