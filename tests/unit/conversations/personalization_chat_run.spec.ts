import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import AssistantPreset from '#models/assistant_preset'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import ActivityLog from '#models/activity_log'
import type Message from '#models/message'
import AssistantRunService from '#services/conversations/assistant_run_service'
import ConversationService from '#services/conversations/conversation_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import PersonalizationService from '#services/personalization/personalization_service'
import WelcomeService from '#services/personalization/welcome_service'
import MemoryExtractionService from '#services/memory/memory_extraction_service'
import OutboundDeliveryService, {
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import AiGateway, {
  encryptAiProviderKey,
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiTokenUsage,
  type AiToolCall,
  type AiToolDefinition,
} from '#contracts/ai_gateway'
import { ChannelSender } from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import { LOAD_TOOLS_TOOL_NAME } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import { LoadToolsTool } from '#agent/tools/load_tools'
import {
  UpdateAssistantProfileTool,
  UPDATE_ASSISTANT_PROFILE_TOOL_NAME,
  resolvePersonalizationToolDepsFromContainer,
} from '#agent/tools/personalization_tools'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import RunRepository from '#repositories/conversations/run_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'

const PASSWORD = 'secret-password'
const DEFAULT_USAGE: AiTokenUsage = { inputTokens: 80, outputTokens: 40, cachedTokens: 0 }

interface LegBehavior {
  chunks?: string[]
  toolCalls?: AiToolCall[]
  text?: string
}

interface RecordedLeg {
  tools: AiToolDefinition[]
  messages: AiGenerateTextInput['messages']
}

class ScriptedGateway extends AiGateway {
  legs: LegBehavior[] = []
  inputs: RecordedLeg[] = []
  modelId: string | null = null
  providerId = 'fake-k087-provider'
  private usageRepo = new UsageRecordRepository()

  private record(input: AiGenerateTextInput): LegBehavior {
    this.inputs.push({
      tools: JSON.parse(JSON.stringify(input.tools ?? [])) as AiToolDefinition[],
      messages: JSON.parse(JSON.stringify(input.messages)) as AiGenerateTextInput['messages'],
    })
    return this.legs.shift() ?? { chunks: ['done'], text: '{"candidates":[]}' }
  }

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    const leg = this.record(input)
    return {
      text: leg.text ?? (leg.chunks ?? []).join(''),
      toolCalls: leg.toolCalls ?? [],
      inputTokens: DEFAULT_USAGE.inputTokens,
      outputTokens: DEFAULT_USAGE.outputTokens,
      cachedTokens: 0,
      modelId: this.modelId ?? 'fake-model',
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(input: AiStreamTextInput): Promise<AiStreamTextResult> {
    const leg = this.record(input)
    const usageResolver = Promise.withResolvers<AiTokenUsage>()
    const toolCallsResolver = Promise.withResolvers<AiToolCall[]>()
    const gateway = this

    async function* generate(): AsyncGenerator<string> {
      for (const chunk of leg.chunks ?? []) {
        yield chunk
      }
      if (gateway.modelId) {
        await gateway.usageRepo.append({
          userId: input.userId,
          taskId: input.taskId ?? null,
          modelId: gateway.modelId,
          kind: 'chat',
          inputTokens: DEFAULT_USAGE.inputTokens,
          outputTokens: DEFAULT_USAGE.outputTokens,
          cachedTokens: 0,
          audioSeconds: null,
          providerCostUsd: '0.000000',
          viaByok: false,
          fallbackUsed: false,
        })
      }
      usageResolver.resolve(DEFAULT_USAGE)
      toolCallsResolver.resolve(leg.toolCalls ?? [])
    }

    return {
      textStream: generate(),
      usage: usageResolver.promise.then((resolved) => ({
        ...resolved,
        modelId: gateway.modelId ?? 'fake-model',
        providerId: gateway.providerId,
        providerCostUsd: 0,
        viaByok: false,
        fallbackUsed: false,
      })),
      toolCalls: toolCallsResolver.promise,
    }
  }

  async embed(_input: AiEmbedInput): Promise<AiEmbedResult> {
    throw new Error('embed unused')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

class SilentSender extends ChannelSender {
  private nextId = 100
  async sendText() {
    return { externalMessageId: String(this.nextId++) }
  }
  async editText() {}
  async sendTyping() {}
  async deleteMessage() {}
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function makeFakeModel(): Promise<{ modelId: string; providerId: string }> {
  const provider = await AiProvider.create({
    name: 'K087 Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-k087-key'),
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-k087-model',
    capabilities: ['chat', 'embedding'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: '0',
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  return { modelId: model.id, providerId: provider.id }
}

async function setupRun(cleanup: Cleanup) {
  const gateway = new ScriptedGateway()
  const { modelId, providerId } = await makeFakeModel()
  gateway.modelId = modelId
  gateway.providerId = providerId

  const registry = new AssistantToolRegistry()
  registry.register(new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer))
  registry.register(new LoadToolsTool(async () => ({ registry })))

  app.container.swap(AiGateway, () => gateway)
  app.container.swap(ChannelSender, () => new SilentSender())
  app.container.swap(OutboundStateStore, () => new InMemoryOutboundStateStore())
  app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
  app.container.swap(PinnedToolsStore, () => new InMemoryPinnedToolsStore())
  app.container.swap(AssistantToolRegistry, () => registry)
  cleanup(() => {
    app.container.restore(AiGateway)
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
    app.container.restore(ConversationLockStore)
    app.container.restore(PinnedToolsStore)
    app.container.restore(AssistantToolRegistry)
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
  queue.enqueue = (async () => ({ id: 'noop-job' }) as never) as typeof queue.enqueue
  cleanup(() => {
    queue.enqueue = originalEnqueue
  })

  return { gateway, registry }
}

async function makeChannelUser(locale = 'en'): Promise<{
  user: User
  identity: OutboundIdentity
  conversationId: string
}> {
  const suffix = Math.random().toString(36).slice(2)
  const user = await User.create({
    fullName: 'K087 User',
    email: `k087-${suffix}@test.local`,
    password: PASSWORD,
    locale,
    timezone: 'UTC',
  })
  const identityRow = await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId: `ext-${suffix}`,
    displayName: null,
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  const conversations = await app.container.make(ConversationService)
  const conversation = await db.transaction((trx) =>
    conversations.getOrCreateChannelConversation(user.id, identityRow.id, trx)
  )
  return {
    user,
    identity: {
      id: identityRow.id,
      userId: user.id,
      channel: 'telegram',
      externalId: identityRow.externalId,
      notificationsEnabled: true,
      approvalsEnabled: true,
    },
    conversationId: conversation.id,
  }
}

async function appendUser(
  userId: string,
  conversationId: string,
  content: string
): Promise<Message> {
  const conversations = await app.container.make(ConversationService)
  return conversations.appendMessage(
    { userId, via: 'channel' },
    { conversationId, role: 'user', inputType: 'text', content, channel: 'telegram' }
  )
}

function systemPromptOf(leg: RecordedLeg): string {
  const first = leg.messages[0]
  return typeof first?.content === 'string' ? first.content : ''
}

test.group('K087 Personalization in AssistantRunService', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('next turn system prompt uses the new name after update_assistant_profile runs in prior turn, and prefetches presets once per turn', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupRun(cleanup)
    const { user, identity, conversationId } = await makeChannelUser('ar')

    // Spy on PersonalizationService.listEnabledPresets to confirm no second query path per turn.
    const personalization = await app.container.make(PersonalizationService)
    let presetFetches = 0
    const origListEnabled = personalization.listEnabledPresets.bind(personalization)
    personalization.listEnabledPresets = async (kind, trx) => {
      presetFetches++
      return origListEnabled(kind, trx)
    }
    app.container.swap(PersonalizationService, () => personalization)
    cleanup(() => app.container.restore(PersonalizationService))

    const enabledPersonalities = await AssistantPreset.query()
      .where('kind', 'personality')
      .where('enabled', true)
    const enabledStyles = await AssistantPreset.query()
      .where('kind', 'style')
      .where('enabled', true)
    assert.isAtLeast(enabledPersonalities.length, 1)
    assert.isAtLeast(enabledStyles.length, 1)

    // Turn 1: model loads personalization category, calls update_assistant_profile with a new name.
    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [
          { id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['personalization'] } },
        ],
      },
      {
        chunks: [],
        toolCalls: [
          {
            id: 'upd-1',
            name: UPDATE_ASSISTANT_PROFILE_TOOL_NAME,
            args: { assistantName: 'كريم' },
          },
        ],
      },
      { chunks: ['حاضر، اسمي بقى كريم!'] }
    )

    const runService = await app.container.make(AssistantRunService)
    const msg1 = await appendUser(user.id, conversationId, 'سمّيك كريم من دلوقتي')
    const outcome1 = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: msg1.id,
      identity,
    })

    assert.equal(outcome1, 'completed')
    assert.equal(presetFetches, 1, 'turn 1 must fetch enabled presets exactly once')
    assert.lengthOf(gateway.inputs, 3)

    // Leg 1 carries the update_assistant_profile tool definition with Arabic preset labels.
    const updateDef = gateway.inputs[1].tools.find(
      (entry) => entry.name === UPDATE_ASSISTANT_PROFILE_TOOL_NAME
    )
    assert.exists(updateDef)
    const samplePersonality = enabledPersonalities[0]
    const sampleStyle = enabledStyles[0]
    assert.include(
      updateDef!.description,
      `${samplePersonality.id} (${samplePersonality.label.ar})`
    )
    assert.include(updateDef!.description, `${sampleStyle.id} (${sampleStyle.label.ar})`)

    // Activity entry recorded with via 'channel'.
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'assistant.profile_updated')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { assistantName: 'كريم', via: 'channel' })

    // Turn 2: assembled system prompt uses the new name 'كريم' and the new SOUL (ACC-45).
    const documents = await app.container.make(AssistantDocumentService)
    await documents.save({ userId: user.id, via: 'dashboard' }, 'soul', {
      content: 'بتحب البحر وبتتكلم عنه.',
    })
    // The save reads them too.
    presetFetches = 1
    gateway.inputs.length = 0
    gateway.legs.push({ chunks: ['أهلاً بيك!'] })
    const msg2 = await appendUser(user.id, conversationId, 'ازيك؟')
    const outcome2 = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: msg2.id,
      identity,
    })

    assert.equal(outcome2, 'completed')
    assert.equal(presetFetches, 2, 'turn 2 must fetch enabled presets exactly once')
    assert.lengthOf(gateway.inputs, 1)
    assert.include(systemPromptOf(gateway.inputs[0]), 'كريم')
    assert.include(systemPromptOf(gateway.inputs[0]), 'بتحب البحر وبتتكلم عنه.')
    assert.notInclude(systemPromptOf(gateway.inputs[0]), 'محادثة التعارف')

    // Turn 3: they get to know each other in this conversation (ACC-47).
    const welcome = await app.container.make(WelcomeService)
    await welcome.start({ userId: user.id, via: 'dashboard' }, conversationId)
    gateway.inputs.length = 0
    gateway.legs.push({ chunks: ['أناديك بإيه؟'] })
    const msg3 = await appendUser(user.id, conversationId, 'هيا نتعرّف')
    await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: msg3.id,
      identity,
    })
    assert.include(systemPromptOf(gateway.inputs[0]), 'محادثة التعارف')
  })

  test('preset label fallback in tool description follows locale -> en -> any non-empty', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupRun(cleanup)
    const { user, identity, conversationId } = await makeChannelUser('ar')

    // 1. Arabic label present -> picks locale ('ar').
    const arPresent = await AssistantPreset.create({
      kind: 'style',
      label: { ar: 'قصير ومركز', en: 'Short Focused' },
      instructions: 'Be short and focused.',
      enabled: true,
      sortOrder: 97,
    })

    // 2. Arabic label empty -> falls back to 'en'.
    const enFallback = await AssistantPreset.create({
      kind: 'style',
      label: { ar: '', en: 'Ultra Brief' },
      instructions: 'Be ultra brief.',
      enabled: true,
      sortOrder: 98,
    })

    // 3. Both 'ar' and 'en' empty -> falls back to any non-empty label.
    const anyFallback = await AssistantPreset.create({
      kind: 'personality',
      label: { ar: '', en: '', fr: 'Amical' } as unknown as { ar: string; en: string },
      instructions: 'Be friendly.',
      enabled: true,
      sortOrder: 99,
    })

    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [
          { id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['personalization'] } },
        ],
      },
      { chunks: ['Done'] }
    )

    const runService = await app.container.make(AssistantRunService)
    const msg = await appendUser(user.id, conversationId, 'change style')
    assert.equal(
      await runService.runTurn({
        userId: user.id,
        conversationId,
        triggerMessageId: msg.id,
        identity,
      }),
      'completed'
    )

    const updateDef = gateway.inputs[1].tools.find(
      (entry) => entry.name === UPDATE_ASSISTANT_PROFILE_TOOL_NAME
    )
    assert.exists(updateDef)
    assert.include(updateDef!.description, `${arPresent.id} (قصير ومركز)`)
    assert.include(updateDef!.description, `${enFallback.id} (Ultra Brief)`)
    assert.include(updateDef!.description, `${anyFallback.id} (Amical)`)
  })
})

test.group('K087 memory extraction instructions exclude assistant-directed statements', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('en and ar extraction instructions instruct never to extract assistant name/personality/style even as remember-imperatives', async ({
    assert,
    cleanup,
  }) => {
    const gateway = new ScriptedGateway()
    const { modelId, providerId } = await makeFakeModel()
    gateway.modelId = modelId
    gateway.providerId = providerId
    app.container.swap(AiGateway, () => gateway)
    cleanup(() => app.container.restore(AiGateway))

    const conversations = await app.container.make(ConversationService)
    const runs = await app.container.make(RunRepository)
    const extraction = await app.container.make(MemoryExtractionService)

    const runForLocale = async (locale: 'en' | 'ar', userText: string) => {
      const user = await User.create({
        fullName: `Extract ${locale}`,
        email: `k087-extract-${locale}-${Math.random().toString(36).slice(2)}@test.local`,
        password: PASSWORD,
        locale,
      })
      const conv = await conversations.getOrProvisionMain(user.id)
      const userMsg = await conversations.appendMessage(
        { userId: user.id, via: 'dashboard' },
        { conversationId: conv.id, role: 'user', inputType: 'text', content: userText }
      )
      const assistantMsg = await conversations.appendMessage(
        { userId: user.id, via: 'job' },
        { conversationId: conv.id, role: 'assistant', inputType: 'text', content: 'Okay.' }
      )
      const task = await db.transaction((trx) =>
        runs.createTask(
          { userId: user.id, conversationId: conv.id, plan: { throughMessageId: userMsg.id } },
          trx
        )
      )

      gateway.inputs.length = 0
      gateway.legs.push({ text: '{"candidates":[]}' })
      const res = await extraction.extractFromTurn({
        userId: user.id,
        conversationId: conv.id,
        runId: task.id,
        userMessageIds: [userMsg.id],
        assistantMessageId: assistantMsg.id,
      })
      assert.equal(res.outcome, 'extracted')
      assert.lengthOf(gateway.inputs, 1)
      return systemPromptOf(gateway.inputs[0])
    }

    const enPrompt = await runForLocale('en', 'Remember that your name is Sam and speak concisely')
    assert.include(enPrompt.toLowerCase(), 'never extract')
    assert.include(enPrompt.toLowerCase(), 'assistant')
    assert.include(enPrompt.toLowerCase(), 'personalization')
    assert.include(enPrompt.toLowerCase(), 'remember-imperative')

    const arPrompt = await runForLocale('ar', 'افتكر إن اسمك سام واتكلم باختصار')
    assert.include(arPrompt, 'المساعد نفسه')
    assert.include(arPrompt, 'تخصيص')
    assert.include(arPrompt, 'ما تستخرجش')
    assert.include(arPrompt, 'افتكر إن')
  })
})
