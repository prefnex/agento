import { test } from '@japa/runner'
import { chatCardStub } from '#services/chats/chats_service'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'

test.group('Chats read presenter (K042)', () => {
  test('chatCardStub keeps only type+id and drops every other stored field', async ({ assert }) => {
    assert.deepEqual(chatCardStub({ type: 'approval', id: 'a-1', status: 'approved' }), {
      type: 'approval',
      id: 'a-1',
      occurrenceAt: null,
    })
    assert.deepEqual(chatCardStub({ type: 'task', id: 't-1', title: 'stored copy' }), {
      type: 'task',
      id: 't-1',
      occurrenceAt: null,
    })
    // Suggestion stubs carry an action instead of an id (SCH-06).
    assert.deepEqual(chatCardStub({ type: 'suggestion', action: 'remind' }), {
      type: 'suggestion',
      id: null,
      occurrenceAt: null,
    })
    // K055-R2: a reminder fire stub's occurrenceAt survives as a
    // snooze-routing hint; every other stored field still drops.
    assert.deepEqual(
      chatCardStub({
        type: 'reminder',
        id: 'r-1',
        status: 'done',
        title: 'stored copy',
        occurrenceAt: '2026-12-20T07:00:00.000Z',
      }),
      {
        type: 'reminder',
        id: 'r-1',
        occurrenceAt: '2026-12-20T07:00:00.000Z',
      }
    )
  })

  test('chatCardStub rejects non-stubs and malformed type/id values', async ({ assert }) => {
    assert.isNull(chatCardStub(null))
    assert.isNull(chatCardStub(undefined))
    assert.isNull(chatCardStub('approval'))
    assert.isNull(chatCardStub([{ type: 'approval' }]))
    assert.isNull(chatCardStub({ id: 'a-1' }))
    assert.isNull(chatCardStub({ type: '  ', id: 'a-1' }))
    assert.deepEqual(chatCardStub({ type: 'approval', id: 42 }), {
      type: 'approval',
      id: null,
      occurrenceAt: null,
    })
    assert.deepEqual(chatCardStub({ type: 'approval', id: ' ' }), {
      type: 'approval',
      id: null,
      occurrenceAt: null,
    })
    // Malformed occurrence hints drop to null (never trusted).
    assert.deepEqual(chatCardStub({ type: 'reminder', id: 'r-1', occurrenceAt: 42 }), {
      type: 'reminder',
      id: 'r-1',
      occurrenceAt: null,
    })
    assert.deepEqual(chatCardStub({ type: 'reminder', id: 'r-1', occurrenceAt: 'x'.repeat(41) }), {
      type: 'reminder',
      id: 'r-1',
      occurrenceAt: null,
    })
  })

  test('ChatMessageTransformer passes the live-resolved card through and drops row extras', async ({
    assert,
  }) => {
    const resource = {
      id: 'm-1',
      role: 'assistant',
      content: 'hello',
      createdAt: '2026-01-01T00:00:00.000Z',
      card: {
        type: 'approval',
        id: 'a-1',
        status: 'pending',
        actionType: 'send_email',
        targetAccount: null,
        recipient: 'a@example.test',
        amountMinor: null,
        currency: null,
        title: null,
      },
      userId: 'must-not-leak',
    }
    const data = new ChatMessageTransformer(resource).toObject()
    assert.deepEqual(data, {
      id: 'm-1',
      role: 'assistant',
      content: 'hello',
      createdAt: '2026-01-01T00:00:00.000Z',
      card: resource.card,
      // K083/K084: a message without a reply or reactions carries the empty values.
      replyTo: null,
      reactions: [],
      attachment: null,
      work: null,
    })
    assert.notProperty(data, 'userId')
  })

  test('ChatSummaryTransformer picks exactly the list fields', async ({ assert }) => {
    const resource = {
      id: 'c-1',
      kind: 'channel',
      title: null,
      channel: 'telegram',
      channelDisplayName: 'Work TG',
      linked: true,
      lastMessagePreview: 'preview',
      lastActivityAt: '2026-01-01T00:00:00.000Z',
      userId: 'must-not-leak',
    }
    const data = new ChatSummaryTransformer(resource).toObject()
    assert.deepEqual(Object.keys(data).sort(), [
      'channel',
      'channelDisplayName',
      'id',
      'kind',
      'lastActivityAt',
      'lastMessagePreview',
      'linked',
      'title',
    ])
    assert.notProperty(data, 'userId')
  })
})
