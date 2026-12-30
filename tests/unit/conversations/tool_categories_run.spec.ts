import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import type Message from '#models/message'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Approval from '#models/approval'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import InstanceSetting from '#models/instance_setting'
import AssistantRunService from '#services/conversations/assistant_run_service'
import ConversationService from '#services/conversations/conversation_service'
import PinnedToolsService from '#services/conversations/pinned_tools_service'
import ApprovalService from '#services/approvals/approval_service'
import OutboundDeliveryService, {
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import AiGateway, {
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
import {
  DEFAULT_PINNED_TOOLS,
  LOAD_TOOLS_TOOL_NAME,
  type AssistantTool,
  type ToolCategoryId,
} from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import { LoadToolsTool } from '#agent/tools/load_tools'
import {
  ReactToMessageTool,
  REACT_TO_MESSAGE_TOOL_NAME,
  resolveReactionToolDepsFromContainer,
} from '#agent/tools/reaction_tools'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import RedisPinnedToolsStore from '#integrations/queue/redis_pinned_tools_store'
import RunRepository from '#repositories/conversations/run_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'

const PASSWORD = 'secret-password'
const DEFAULT_USAGE: AiTokenUsage = { inputTokens: 80, outputTokens: 40, cachedTokens: 0 }

interface LegBehavior {
  chunks?: string[]
  toolCalls?: AiToolCall[]
}

interface RecordedLeg {
  tools: AiToolDefinition[]
  messages: AiGenerateTextInput['messages']
}

class ScriptedGateway extends AiGateway {
  legs: LegBehavior[] = []
  inputs: RecordedLeg[] = []
  modelId: string | null = null
  private usageRepo = new UsageRecordRepository()

  private record(input: AiGenerateTextInput): LegBehavior {
    this.inputs.push({
      tools: JSON.parse(JSON.stringify(input.tools ?? [])) as AiToolDefinition[],
      messages: JSON.parse(JSON.stringify(input.messages)) as AiGenerateTextInput['messages'],
    })
    return this.legs.shift() ?? { chunks: ['done'] }
  }

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    const leg = this.record(input)
    return {
      text: (leg.chunks ?? []).join(''),
      toolCalls: leg.toolCalls ?? [],
      inputTokens: DEFAULT_USAGE.inputTokens,
      outputTokens: DEFAULT_USAGE.outputTokens,
      cachedTokens: 0,
      modelId: this.modelId ?? 'fake-model',
      providerId: 'fake-provider',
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
        providerId: 'fake-provider',
        providerCostUsd: 0,
        viaByok: false,
        fallbackUsed: false,
      })),
      toolCalls: toolCallsResolver.promise,
    }
  }

  async embed(): Promise<never> {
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

async function makeFakeModelId(): Promise<string> {
  const provider = await AiProvider.create({
    name: 'K086 Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-k086-model',
    capabilities: ['chat'],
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
  return model.id
}

async function setupRun(
  cleanup: Cleanup,
  tools: AssistantTool[],
  pinnedStore: PinnedToolsStore = new InMemoryPinnedToolsStore()
) {
  const gateway = new ScriptedGateway()
  gateway.modelId = await makeFakeModelId()
  const registry = new AssistantToolRegistry()
  for (const tool of tools) {
    registry.register(tool)
  }
  registry.register(new LoadToolsTool(async () => ({ registry })))

  app.container.swap(AiGateway, () => gateway)
  app.container.swap(ChannelSender, () => new SilentSender())
  app.container.swap(OutboundStateStore, () => new InMemoryOutboundStateStore())
  app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
  app.container.swap(PinnedToolsStore, () => pinnedStore)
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

  return { gateway, registry, pinnedStore }
}

async function makeChannelUser(): Promise<{
  user: User
  identity: OutboundIdentity
  conversationId: string
}> {
  const suffix = Math.random().toString(36).slice(2)
  const user = await User.create({
    fullName: 'K086 User',
    email: `k086-${suffix}@test.local`,
    password: PASSWORD,
    locale: 'en',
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

function makeFakeTool(
  name: string,
  category: ToolCategoryId,
  options: {
    sensitive?: boolean
    summary?: string
    onExecute?: (args: Record<string, unknown>) => unknown
  } = {}
): AssistantTool {
  return {
    name,
    category,
    summary: options.summary ?? `Summary of ${name}`,
    description: `Full description of ${name}`,
    sensitive: options.sensitive ?? false,
    execution: 'inline',
    parametersSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, to: { type: 'string' } },
      additionalProperties: false,
    },
    parametersValidator: vine.create({
      query: vine.string().optional(),
      to: vine.string().optional(),
    }),
    async execute(_ctx, args) {
      return options.onExecute ? options.onExecute(args) : { ok: true, tool: name }
    },
  }
}

test.group('K086 PinnedToolsService & PinnedToolsStore', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC4: returns default list with no history, top 5 most-called over last 30d with history, and caches per day', async ({
    assert,
  }) => {
    const { user, conversationId } = await makeChannelUser()
    const { user: otherUser, conversationId: otherConvId } = await makeChannelUser()
    const repo = new RunRepository()
    const store = new InMemoryPinnedToolsStore()
    const registry = new AssistantToolRegistry()
    registry.register(new LoadToolsTool(async () => ({ registry })))
    registry.register(
      new ReactToMessageTool(resolveReactionToolDepsFromContainer, { telegram: ['👍'] })
    )

    let repoCalls = 0
    const countingRepo = Object.create(repo) as RunRepository
    countingRepo.topToolNamesForUserSince = async (u, since, opts, trx) => {
      repoCalls++
      return repo.topToolNamesForUserSince(u, since, opts, trx)
    }

    const service = new PinnedToolsService(countingRepo, store, registry)
    let nowMs = DateTime.utc(2026, 12, 21, 10, 0, 0).toMillis()
    const restoreClock = service.setClockForTesting(() => nowMs)

    try {
      // 1. No history → falls back to DEFAULT_PINNED_TOOLS and caches the miss.
      const initial = await service.getPinnedTools(user.id)
      assert.deepEqual(initial, [...DEFAULT_PINNED_TOOLS])
      assert.equal(repoCalls, 1)

      // 2. Same day → store hit skips recompute even if history changes later today.
      const task = await Task.create({
        userId: user.id,
        conversationId,
        status: 'completed',
        unitsSpent: '0',
      })
      const otherTask = await Task.create({
        userId: otherUser.id,
        conversationId: otherConvId,
        status: 'completed',
        unitsSpent: '0',
      })

      const insertCalls = async (
        targetUserId: string,
        targetTaskId: string,
        toolName: string,
        count: number,
        createdAt: DateTime,
        seqOffset: number
      ) => {
        for (let i = 0; i < count; i++) {
          await TaskStep.create({
            userId: targetUserId,
            taskId: targetTaskId,
            seq: seqOffset + i,
            kind: 'tool',
            toolName,
            sensitive: false,
            status: 'succeeded',
            attempt: 1,
            createdAt,
          })
        }
      }

      const recent = DateTime.utc(2026, 12, 15, 12, 0, 0)
      const old = DateTime.utc(2026, 10, 1, 12, 0, 0) // > 30 days old

      let seq = 1
      // Top 6 recent tools for user (plus exempt tools and old tool and another user's tool).
      await insertCalls(user.id, task.id, 'gmail_search', 7, recent, seq)
      seq += 7
      await insertCalls(user.id, task.id, 'calendar_list_events', 6, recent, seq)
      seq += 6
      await insertCalls(user.id, task.id, 'drive_search', 5, recent, seq)
      seq += 5
      await insertCalls(user.id, task.id, 'notion_search', 4, recent, seq)
      seq += 4
      await insertCalls(user.id, task.id, 'create_reminder', 3, recent, seq)
      seq += 3
      await insertCalls(user.id, task.id, 'list_monitors', 2, recent, seq)
      seq += 2
      // Exempt tools called heavily must NOT consume pinned slots.
      await insertCalls(user.id, task.id, LOAD_TOOLS_TOOL_NAME, 20, recent, seq)
      seq += 20
      await insertCalls(user.id, task.id, 'react_to_message', 15, recent, seq)
      seq += 15
      // >30d old tool called heavily must be excluded.
      await insertCalls(user.id, task.id, 'facebook_page_insights', 50, old, seq)
      // Another user's calls must never leak into this user's pinned tools.
      await insertCalls(otherUser.id, otherTask.id, 'forget', 40, recent, 1)

      // Still same UTC day → store hit skips repo query.
      const sameDay = await service.getPinnedTools(user.id)
      assert.deepEqual(sameDay, [...DEFAULT_PINNED_TOOLS])
      assert.equal(repoCalls, 1)

      // Advance to the next UTC day → cache miss → recomputes exact top 5.
      nowMs = DateTime.utc(2026, 12, 22, 10, 0, 0).toMillis()
      const nextDay = await service.getPinnedTools(user.id)
      assert.deepEqual(nextDay, [
        'gmail_search',
        'calendar_list_events',
        'drive_search',
        'notion_search',
        'create_reminder',
      ])
      assert.equal(repoCalls, 2)

      // Calling again on day 2 hits the store and skips recompute.
      const nextDayHit = await service.getPinnedTools(user.id)
      assert.deepEqual(nextDayHit, nextDay)
      assert.equal(repoCalls, 2)
    } finally {
      restoreClock()
    }
  })

  test('RedisPinnedToolsStore round-trips get/set with lazy connection', async ({ assert }) => {
    const store = new RedisPinnedToolsStore()
    const uniqueUser = `k086-redis-${Date.now()}-${Math.random().toString(36).slice(2)}`
    try {
      assert.isNull(await store.get(uniqueUser, '2026-12-21'))
      await store.set(uniqueUser, '2026-12-21', ['gmail_search', 'create_reminder'])
      assert.deepEqual(await store.get(uniqueUser, '2026-12-21'), [
        'gmail_search',
        'create_reminder',
      ])
    } finally {
      store.close()
    }
  })
})

test.group('K086 AssistantRunService on-demand category loading', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC3 + AC5 + AC6: plain turn omits unloaded categories, load_tools unlocks category in same turn, and react_to_message stays first on Telegram', async ({
    assert,
    cleanup,
  }) => {
    const gmailCalls: Array<Record<string, unknown>> = []
    const { gateway } = await setupRun(cleanup, [
      makeFakeTool('create_reminder', 'reminders', { summary: 'Create a reminder' }),
      makeFakeTool('gmail_search', 'gmail', {
        summary: 'Search Gmail messages',
        onExecute: (args) => {
          gmailCalls.push(args)
          return { messages: [{ id: 'm1', subject: 'Invoice' }] }
        },
      }),
      new ReactToMessageTool(resolveReactionToolDepsFromContainer, { telegram: ['👍'] }),
    ])

    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [{ id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['gmail'] } }],
      },
      {
        chunks: [],
        toolCalls: [{ id: 'gmail-1', name: 'gmail_search', args: { query: 'invoice' } }],
      },
      { chunks: ['Found 1 invoice email.'] }
    )

    const { user, identity, conversationId } = await makeChannelUser()
    const trigger = await appendUser(user.id, conversationId, 'check my invoices in gmail')
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: trigger.id,
      identity,
    })

    assert.equal(outcome, 'completed')
    assert.lengthOf(gateway.inputs, 3)

    // Leg 0: proactive first, then pinned, then load_tools; gmail_search is ABSENT.
    const leg0Names = gateway.inputs[0].tools.map((entry) => entry.name)
    assert.deepEqual(leg0Names, [
      REACT_TO_MESSAGE_TOOL_NAME,
      'create_reminder',
      LOAD_TOOLS_TOOL_NAME,
    ])
    assert.notInclude(leg0Names, 'gmail_search')

    // Leg 1: after load_tools(['gmail']), gmail_search is now offered!
    const leg1Names = gateway.inputs[1].tools.map((entry) => entry.name)
    assert.deepEqual(leg1Names, [
      REACT_TO_MESSAGE_TOOL_NAME,
      'create_reminder',
      LOAD_TOOLS_TOOL_NAME,
      'gmail_search',
    ])

    // gmail_search actually executed in the same turn.
    assert.deepEqual(gmailCalls, [{ query: 'invoice' }])

    // load_tools was recorded as a normal succeeded tool step.
    const tasks = await Task.query().where('conversation_id', conversationId)
    assert.lengthOf(tasks, 1)
    const steps = await TaskStep.query().where('task_id', tasks[0].id).orderBy('seq', 'asc')
    const loadStep = steps.find(
      (step) => step.kind === 'tool' && step.toolName === LOAD_TOOLS_TOOL_NAME
    )
    assert.exists(loadStep)
    assert.equal(loadStep!.status, 'succeeded')
  })

  test('AC9: load_tools counts toward maxStepsPerTurn limit', async ({ assert, cleanup }) => {
    await InstanceSetting.create({
      key: 'assistant_run_limits',
      value: { maxStepsPerTurn: 2 },
      secretValueEncrypted: null,
    })

    const { gateway } = await setupRun(cleanup, [
      makeFakeTool('gmail_search', 'gmail', { summary: 'Search Gmail' }),
    ])

    // Leg 0 = step 1 (model), load_tools = step 2 (tool) → hits limit 2 before leg 1 can run.
    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [{ id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['gmail'] } }],
      },
      { chunks: ['should not be reached'] }
    )

    const { user, identity, conversationId } = await makeChannelUser()
    const trigger = await appendUser(user.id, conversationId, 'load gmail')
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: trigger.id,
      identity,
    })

    assert.equal(outcome, 'completed')
    assert.lengthOf(gateway.inputs, 1, 'loop stopped at step limit after load_tools')

    const tasks = await Task.query().where('conversation_id', conversationId)
    const steps = await TaskStep.query().where('task_id', tasks[0].id).orderBy('seq', 'asc')
    assert.isTrue(
      steps.some((step) => step.kind === 'tool' && step.toolName === LOAD_TOOLS_TOOL_NAME)
    )
    assert.isTrue(
      steps.some(
        (step) =>
          step.kind === 'model' &&
          step.status === 'skipped' &&
          (step.output as Record<string, unknown> | null)?.limit === 'steps'
      )
    )
  })

  test('AC10: follow-up turn starts with previous turn categories already loaded', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupRun(cleanup, [
      makeFakeTool('create_reminder', 'reminders', { summary: 'Create a reminder' }),
      makeFakeTool('gmail_search', 'gmail', { summary: 'Search Gmail' }),
      makeFakeTool('gmail_read', 'gmail', { summary: 'Read Gmail' }),
      makeFakeTool('drive_search', 'drive', { summary: 'Search Drive' }),
    ])

    // Turn 1: loads gmail and calls gmail_search.
    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [{ id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['gmail'] } }],
      },
      {
        chunks: [],
        toolCalls: [{ id: 'g-1', name: 'gmail_search', args: { query: 'hello' } }],
      },
      { chunks: ['Turn 1 done'] }
    )

    const { user, identity, conversationId } = await makeChannelUser()
    const runService = await app.container.make(AssistantRunService)

    const msg1 = await appendUser(user.id, conversationId, 'search my gmail')
    assert.equal(
      await runService.runTurn({
        userId: user.id,
        conversationId,
        triggerMessageId: msg1.id,
        identity,
      }),
      'completed'
    )

    // Turn 2 in the SAME conversation: first leg must already offer gmail tools without load_tools.
    gateway.inputs.length = 0
    gateway.legs.push({ chunks: ['Turn 2 done'] })
    const msg2 = await appendUser(user.id, conversationId, 'read the first one')
    assert.equal(
      await runService.runTurn({
        userId: user.id,
        conversationId,
        triggerMessageId: msg2.id,
        identity,
      }),
      'completed'
    )

    assert.lengthOf(gateway.inputs, 1)
    const turn2Names = gateway.inputs[0].tools.map((entry) => entry.name)
    assert.include(turn2Names, 'gmail_search')
    assert.include(turn2Names, 'gmail_read')
    assert.notInclude(turn2Names, 'drive_search')
  })

  test('AC8: approval-resumed turn still offers the parked tool', async ({ assert, cleanup }) => {
    let sent = 0
    const { gateway } = await setupRun(cleanup, [
      makeFakeTool('create_reminder', 'reminders', { summary: 'Create a reminder' }),
      makeFakeTool('gmail_send', 'gmail', {
        sensitive: true,
        summary: 'Send an email',
        onExecute: () => {
          sent++
          return { outcome: 'sent' }
        },
      }),
    ])

    // Leg 0 loads gmail; Leg 1 calls sensitive gmail_send → parks for approval.
    gateway.legs.push(
      {
        chunks: [],
        toolCalls: [{ id: 'load-1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['gmail'] } }],
      },
      {
        chunks: [],
        toolCalls: [{ id: 'send-1', name: 'gmail_send', args: { to: 'bob@example.test' } }],
      }
    )

    const { user, identity, conversationId } = await makeChannelUser()
    const runService = await app.container.make(AssistantRunService)
    const msg = await appendUser(user.id, conversationId, 'send email to bob')
    const parkedOutcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: msg.id,
      identity,
    })
    assert.equal(parkedOutcome, 'parked')
    assert.equal(sent, 0)

    const approval = await Approval.query().where('user_id', user.id).firstOrFail()
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approval.id, 'approve', {
      via: 'dashboard',
    })

    // Resume the parked turn and inspect the tools offered to continueAfterApprovedTool's leg.
    gateway.inputs.length = 0
    gateway.legs.push({ chunks: ['Email sent!'] })
    const resumedOutcome = await runService.resumeParkedTurn({
      taskId: approval.taskId,
      approvalId: approval.id,
    })
    assert.equal(resumedOutcome, 'completed')
    assert.equal(sent, 1)
    assert.lengthOf(gateway.inputs, 1)
    const resumedNames = gateway.inputs[0].tools.map((entry) => entry.name)
    assert.include(resumedNames, 'gmail_send')
  })
})

test.group('K113 the screen control state reaches the whole turn', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: the instructions, offered tools and load_tools see the same state (DC-01)', async ({
    assert,
    cleanup,
  }) => {
    const seen: unknown[] = []
    const { gateway } = await setupRun(cleanup, [
      {
        ...makeFakeTool('device_probe', 'memory'),
        isAvailable: (turn) => turn.screenControl?.status === 'no_vision_model',
        execute: async (ctx) => {
          seen.push(ctx.screenControl?.status)
          return { ok: true }
        },
      },
    ])
    gateway.legs = [
      { toolCalls: [{ id: 'c1', name: LOAD_TOOLS_TOOL_NAME, args: { categories: ['memory'] } }] },
      { toolCalls: [{ id: 'c2', name: 'device_probe', args: {} }] },
      { chunks: ['done'] },
    ]
    const { user, identity, conversationId } = await makeChannelUser()
    await AiModel.query().whereRaw(`'vision' = ANY (capabilities)`).update({ enabled: false })
    const message = await appendUser(user.id, conversationId, 'Can you control my computer?')

    const service = await app.container.make(AssistantRunService)
    const outcome = await service.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: message.id,
      identity,
    })

    assert.equal(outcome, 'completed')
    assert.include(
      JSON.stringify(gateway.inputs[0].messages),
      'Screen control: it is not available'
    )
    assert.include(
      gateway.inputs[1].tools.map((tool) => tool.name),
      'device_probe'
    )
    assert.deepEqual(seen, ['no_vision_model'])
  })
})
