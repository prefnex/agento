import { test } from '@japa/runner'
import { chatCardStub } from '#services/chats/chats_service'
import ChatMessageTransformer from '#transformers/chats/chat_message_transformer'
import ChatSummaryTransformer from '#transformers/chats/chat_summary_transformer'

test.group('Chats read presenter (K042)', () => {
  test('chatCardStub keeps only type+id and drops every other stored field', async ({ assert }) => {
    assert.deepEqual(chatCardStub({ type: 'approval', id: 'a-1', status: 'approved' }), {
      type: 'approval',
      id: 'a-1',
    })
    assert.deepEqual(chatCardStub({ type: 'task', id: 't-1', title: 'stored copy' }), {
      type: 'task',
      id: 't-1',
    })
    // Suggestion stubs carry an action instead of an id (SCH-06).
    assert.deepEqual(chatCardStub({ type: 'suggestion', action: 'remind' }), {
      type: 'suggestion',
      id: null,
    })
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
    })
    assert.deepEqual(chatCardStub({ type: 'approval', id: ' ' }), {
      type: 'approval',
      id: null,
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
