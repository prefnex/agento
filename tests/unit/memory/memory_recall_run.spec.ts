import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, {
  encryptAiProviderKey,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiTokenUsage,
} from '#contracts/ai_gateway'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import { ChannelSender } from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import ChannelIdentity from '#models/channel_identity'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import ConversationService from '#services/conversations/conversation_service'
import AssistantRunService from '#services/conversations/assistant_run_service'
import MemoryService from '#services/memory/memory_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import { FakeEmbeddingGateway } from './fake_embedding_gateway.ts'

class RunRecordingGateway extends FakeEmbeddingGateway {
  inputs: AiGenerateTextInput[] = []
  reply = 'noted'

  override async generateText(_input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    throw new Error('generateText not used in run-loop tests')
  }

  override async streamText(input: AiStreamTextInput): Promise<AiStreamTextResult> {
    this.inputs.push({ ...input })
    const usage: AiTokenUsage = { inputTokens: 10, outputTokens: 5, cachedTokens: 0 }
    const reply = this.reply
    async function* generate(): AsyncGenerator<string> {
      yield reply
    }
    return {
      textStream: generate(),
      usage: Promise.resolve({
        ...usage,
        modelId: this.modelId,
        providerId: this.providerId,
        providerCostUsd: 0,
        viaByok: false,
        fallbackUsed: false,
      }),
      toolCalls: Promise.resolve([]),
    }
  }
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function setup(cleanup: Cleanup): Promise<RunRecordingGateway> {
  const provider = await AiProvider.create({
    name: 'Recall Run Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const embeddingModel = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-embedding-model',
    capabilities: ['embedding'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: null,
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  const gateway = new RunRecordingGateway()
  gateway.modelId = embeddingModel.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
  app.container.swap(PinnedToolsStore, () => new InMemoryPinnedToolsStore())
  cleanup(() => {
    app.container.restore(AiGateway)
    app.container.restore(ConversationLockStore)
    app.container.restore(PinnedToolsStore)
  })
  return gateway
}

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Recall Run User',
    email,
    password: 'secret-password',
    locale: 'en',
    timezone: 'UTC',
  })
}

class RecordingSender extends ChannelSender {
  async sendText() {
    return { externalMessageId: '4242' }
  }
  async editText() {}
  async sendTyping() {}
  async deleteMessage() {}
}

/** Channel delivery harness (assistant_run.spec pattern): fake sender,
 * in-memory outbound state, recorded enqueues — no redis, no network. */
async function setupOutbound(cleanup: Cleanup): Promise<void> {
  app.container.swap(ChannelSender, () => new RecordingSender())
  app.container.swap(OutboundStateStore, () => new InMemoryOutboundStateStore())
  cleanup(() => {
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
  })
  const outbound = await app.container.make(OutboundDeliveryService)
  outbound.setClockForTesting(
    () => 1_000_000,
    async () => {}
  )
  app.container.swap(OutboundDeliveryService, () => outbound)
  cleanup(() => app.container.restore(OutboundDeliveryService))

  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = (async () => ({ id: 'recorded-job' })) as unknown as typeof queue.enqueue
  cleanup(() => {
    queue.enqueue = originalEnqueue
  })
}

function systemTextOf(gateway: RunRecordingGateway): string {
  const first = gateway.inputs[0]
  const system = first?.messages.find((message) => message.role === 'system')
  return typeof system?.content === 'string' ? system.content : ''
}

test.group('Memory recall in the run loop (K043, PRV-03)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test("a dashboard-saved preference is recalled semantically in a later conversation's system prompt", async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setup(cleanup)
    const user = await makeUser('recall-main@test.local')
    const conversations = await app.container.make(ConversationService)
    const memories = await app.container.make(MemoryService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    await memories.create(actor, {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })

    const conversation = await conversations.getOrProvisionMain(user.id)
    await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: 'Which foods must the user avoid because of an allergy?',
      channel: null,
    })

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId: conversation.id,
      triggerMessageId: null,
      identity: null,
    })

    assert.equal(outcome, 'completed')
    assert.include(systemTextOf(gateway), 'allergic to peanuts')
  })

  test('temporary conversations receive no memory recall block (PRV-03)', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setup(cleanup)
    const user = await makeUser('recall-temporary@test.local')
    const conversations = await app.container.make(ConversationService)
    const memories = await app.container.make(MemoryService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    await memories.create(actor, {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })

    const conversation = await conversations.createTemporaryConversation(actor)
    await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: 'Which foods must the user avoid because of an allergy?',
      channel: null,
    })

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId: conversation.id,
      triggerMessageId: null,
      identity: null,
    })

    assert.equal(outcome, 'completed')
    assert.notInclude(systemTextOf(gateway), 'allergic to peanuts')
  })

  test('K043-R4 cross-channel: a dashboard-saved preference is recalled in a Telegram channel run', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setup(cleanup)
    await setupOutbound(cleanup)
    const user = await makeUser('recall-channel@test.local')
    const conversations = await app.container.make(ConversationService)
    const memories = await app.container.make(MemoryService)
    const dashboardActor = { userId: user.id, via: 'dashboard' as const }

    await memories.create(dashboardActor, {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })

    const identityRow = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: `ext-recall-${user.id.slice(0, 8)}`,
      displayName: 'Recall TG',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const conversation = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identityRow.id, trx)
    )
    await conversations.appendMessage(
      { userId: user.id, via: 'channel' },
      {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: 'Which foods must the user avoid because of an allergy?',
        channel: 'telegram',
      }
    )

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId: conversation.id,
      triggerMessageId: null,
      identity: {
        id: identityRow.id,
        userId: user.id,
        channel: 'telegram',
        externalId: identityRow.externalId,
        notificationsEnabled: true,
        approvalsEnabled: true,
      },
    })

    assert.equal(outcome, 'completed')
    assert.include(systemTextOf(gateway), 'allergic to peanuts')
  })

  test('K043-R6: the default bound caps the prompt block at 8 memories', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setup(cleanup)
    const user = await makeUser('recall-bound@test.local')
    const conversations = await app.container.make(ConversationService)
    const memories = await app.container.make(MemoryService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    for (let n = 0; n < 10; n++) {
      await memories.create(actor, {
        type: 'fact',
        content: `kayak plan number ${n} for the summer trip`,
        source: 'dashboard',
      })
    }

    const conversation = await conversations.getOrProvisionMain(user.id)
    await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: 'kayak',
      channel: null,
    })

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId: conversation.id,
      triggerMessageId: null,
      identity: null,
    })

    assert.equal(outcome, 'completed')
    const occurrences = systemTextOf(gateway).split('kayak plan number').length - 1
    assert.equal(occurrences, 8)
  })

  test('K043-R6: memory_recall_max 0 omits the block entirely', async ({ assert, cleanup }) => {
    const gateway = await setup(cleanup)
    const user = await makeUser('recall-zero@test.local')
    const conversations = await app.container.make(ConversationService)
    const memories = await app.container.make(MemoryService)
    const store = await app.container.make(InstanceSettingStoreService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    await memories.create(actor, {
      type: 'preference',
      content: 'The user is allergic to peanuts and must avoid them',
      source: 'dashboard',
    })
    await store.upsert('memory_recall_max', { max: 0 }, null)

    const conversation = await conversations.getOrProvisionMain(user.id)
    await conversations.appendMessage(actor, {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: 'Which foods must the user avoid because of an allergy?',
      channel: null,
    })

    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId: conversation.id,
      triggerMessageId: null,
      identity: null,
    })

    assert.equal(outcome, 'completed')
    assert.notInclude(systemTextOf(gateway), 'allergic to peanuts')
  })
})
