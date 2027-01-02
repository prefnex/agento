import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import AiGateway, {
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiToolCall,
} from '#contracts/ai_gateway'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import { assistantTurnJob } from '#jobs/conversations/assistant_turn_job'
import Message from '#models/message'
import User from '#models/user'
import ConversationService from '#services/conversations/conversation_service'
import { api, apiSignIn } from '#tests/helpers/api'
import { listenLive, waitUntil } from '#tests/helpers/live'

const THOUGHT = 'أقارن بين المواعيد'

interface Leg {
  thinking?: string
  text?: string
  calls?: AiToolCall[]
}

class ThinkingGateway extends AiGateway {
  inputs: AiStreamTextInput[] = []

  constructor(private legs: Leg[]) {
    super()
  }

  async streamText(input: AiStreamTextInput): Promise<AiStreamTextResult> {
    this.inputs.push(input)
    const { thinking, text, calls = [] } = this.legs.shift() ?? { text: 'تمام' }
    async function* textStream() {
      if (thinking) input.onThinking?.(thinking)
      if (text) yield text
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
      toolCalls: Promise.resolve(calls),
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

async function setup(email: string) {
  const user = await User.create({
    fullName: 'Chat Work Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  const conversations = await app.container.make(ConversationService)
  const main = await conversations.getOrProvisionMain(user.id)
  const side = await conversations.createSideConversation({ userId: user.id, via: 'dashboard' })
  const { token } = await apiSignIn(user)
  return { user, main, side, token }
}

test.group('The steps and the thinking level of a chat (K138, P005 ACC-52..54)', (group) => {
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
    }
  })

  test('a reply keeps its thinking and its steps, encrypted, and shows them live', async ({
    assert,
    client,
    cleanup,
  }) => {
    const { user, main, token } = await setup('chat-work@test.local')
    const gateway = new ThinkingGateway([
      {
        thinking: THOUGHT,
        calls: [{ id: 'call-1', name: 'list_reminders', args: {} }],
      },
      { text: 'عندك موعد واحد' },
    ])
    app.container.swap(AiGateway, () => gateway)
    const live = await listenLive(client, token, user.id)
    cleanup(live.disconnect)

    const sent = await api(client, 'post', `/api/v1/conversations/${main.id}/messages`, {
      token,
      json: { text: 'عندي إيه النهارده؟', clientMessageId: randomUUID() },
    })
    const messageId = sent.body().data.id
    await Message.query()
      .where('id', messageId)
      .update({ createdAt: DateTime.now().minus({ seconds: 5 }).toJSDate() })
    await assistantTurnJob.handle(
      { userId: user.id, conversationId: main.id, triggerMessageId: messageId },
      { version: 1 }
    )

    const works = () => live.events.filter((event) => event.type === 'conversation.work')
    await waitUntil(() => works().at(-1)?.work === null)
    assert.isTrue(works().some(({ work }) => work?.steps[0]?.detail === THOUGHT))
    assert.isTrue(works().some(({ work }) => work?.steps.at(-1)?.name === 'list_reminders'))

    const page = await api(client, 'get', `/api/v1/conversations/${main.id}/messages`, { token })
    const reply = page.body().data.messages.at(-1)
    assert.equal(reply.content, 'عندك موعد واحد')
    assert.containsSubset(reply.work, {
      source: 'turn',
      status: 'done',
      steps: [
        { kind: 'thinking', name: null, detail: THOUGHT, status: 'done' },
        { kind: 'tool', name: 'list_reminders', detail: null, status: 'done' },
      ],
    })

    const stored = await Message.findOrFail(reply.id)
    assert.isString(stored.work)
    assert.notInclude(stored.work!, 'list_reminders')
    assert.notInclude(stored.work!, THOUGHT)
    // The model never gets its old thinking back as something that was said.
    assert.notInclude(JSON.stringify(gateway.inputs.at(-1)!.messages), THOUGHT)
  })

  test('a level belongs to one chat, reaches the model, and only its owner changes it', async ({
    assert,
    client,
  }) => {
    const { user, main, side, token } = await setup('chat-level@test.local')
    const other = await setup('chat-level-other@test.local')
    const gateway = new ThinkingGateway([{ text: 'تمام' }])
    app.container.swap(AiGateway, () => gateway)

    const path = `/api/v1/conversations/${side.id}/thinking`
    const change = async (as: string, level: string) => {
      const response = await api(client, 'put', path, { token: as, json: { level } })
      return response.status()
    }
    assert.equal(await change(token, 'high'), 204)
    assert.equal(await change(token, 'huge'), 422)
    assert.equal(await change(other.token, 'low'), 404)

    const levelOf = async (id: string) => {
      const response = await api(client, 'get', `/api/v1/conversations/${id}/messages`, { token })
      return response.body().data.conversation.thinkingLevel
    }
    assert.equal(await levelOf(side.id), 'high')
    assert.equal(await levelOf(main.id), 'medium')

    const message = await Message.create({
      userId: user.id,
      conversationId: side.id,
      role: 'user',
      inputType: 'text',
      content: 'فكر كويس',
      createdAt: DateTime.now().minus({ seconds: 5 }),
    })
    await assistantTurnJob.handle(
      { userId: user.id, conversationId: side.id, triggerMessageId: message.id },
      { version: 1 }
    )
    assert.equal(gateway.inputs[0].thinking, 'high')
  })
})
