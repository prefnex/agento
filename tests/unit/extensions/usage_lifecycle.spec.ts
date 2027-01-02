import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { encryptAiProviderKey } from '#contracts/ai_gateway'
import UsageLifecycle, {
  type UsageAttemptAdmission,
  type UsageAttemptAfterInput,
  type UsageAttemptBeforeInput,
} from '#contracts/extensions/usage_lifecycle'
import UsageGate, {
  type UsageGateDecision,
  type UsageGateInput,
} from '#contracts/extensions/usage_gate'
import UsageRefusedException from '#exceptions/extensions/usage_refused_exception'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiRoutingTable from '#integrations/ai/ai_routing_table'
import SessionModel from '#agent/screen_control/session_model'
import type ScreenControlSession from '#models/screen_control_session'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import Approval from '#models/approval'
import User from '#models/user'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import RunRepository from '#repositories/conversations/run_repository'
import ApprovalService from '#services/approvals/approval_service'
import ConversationService from '#services/conversations/conversation_service'
import MonitorService from '#services/monitoring/monitor_service'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import type { MonitorSource, MonitorState } from '#contracts/monitor_source'
import {
  FakeApiError,
  fakeCallerFactory,
  type FakeCallerCall,
  type FakeModelBehavior,
} from '#tests/unit/ai/fake_ai_caller'

class CountingLifecycle extends UsageLifecycle {
  readonly befores: UsageAttemptBeforeInput[] = []
  readonly afters: UsageAttemptAfterInput[] = []
  private sequence = 0

  constructor(private allowed: boolean) {
    super()
  }

  async before(input: UsageAttemptBeforeInput): Promise<UsageAttemptAdmission> {
    this.befores.push(input)
    this.sequence += 1
    const attemptId = `attempt-${this.sequence}`
    return this.allowed
      ? { attemptId, allowed: true }
      : { attemptId, allowed: false, reasonCode: 'allowance_spent' }
  }

  async after(input: UsageAttemptAfterInput): Promise<void> {
    this.afters.push(input)
  }
}

class CountingGate extends UsageGate {
  checks = 0

  async check(_input: UsageGateInput): Promise<UsageGateDecision> {
    this.checks += 1
    return { allowed: false, reasonCode: 'allowance_spent' }
  }
}

async function setup(
  behaviors: Map<string, FakeModelBehavior>,
  lifecycle: UsageLifecycle,
  usageRepository = new UsageRecordRepository()
) {
  const user = await User.create({
    fullName: 'Lifecycle Tester',
    email: `lifecycle-${crypto.randomUUID()}@test.local`,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
  const provider = await AiProvider.create({
    name: 'P',
    sdkProvider: 'openai_compatible',
    preset: 'pollinations',
    apiKeyEncrypted: encryptAiProviderKey('k'),
    enabled: true,
  })
  const calls: FakeCallerCall[] = []
  const routing = new AiRoutingTable(
    new AiProviderRepository(),
    new AiModelRepository(),
    new AiFunctionModelRepository()
  )
  const createModel = (
    modelKey: string,
    capability: string,
    overrides: { priority?: number; priceTier?: string; embeddingDims?: number } = {}
  ) =>
    AiModel.create({
      providerId: provider.id,
      modelKey,
      capabilities: [capability],
      priceTier: overrides.priceTier ?? '1',
      priority: overrides.priority ?? 0,
      costInputPerMtok: '2',
      costOutputPerMtok: '10',
      costPerMinute: '0.6',
      embeddingDims: overrides.embeddingDims ?? 1024,
      enabled: true,
      voices: [],
    })
  const gateway = new AiSdkGateway(
    routing,
    usageRepository,
    fakeCallerFactory(behaviors, calls),
    null,
    null,
    lifecycle
  )
  return { user, provider, createModel, calls, routing, gateway }
}

const MESSAGES = [{ role: 'user' as const, content: 'hi' }]

test.group('Usage lifecycle (K149)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: denied admission makes zero upstream calls across the gateway matrix', async ({
    assert,
  }) => {
    const lifecycle = new CountingLifecycle(false)
    const { user, createModel, calls, gateway } = await setup(new Map(), lifecycle)
    await createModel('chatty', 'chat')
    await createModel('see', 'vision')
    await createModel('embedder', 'embedding')
    await createModel('hear', 'transcribe')
    await createModel('talk', 'speech')
    await createModel('live', 'realtime')

    await assert.rejects(
      () => gateway.generateText({ userId: user.id, messages: MESSAGES }),
      UsageRefusedException
    )
    await assert.rejects(
      () => gateway.generateText({ userId: user.id, capability: 'vision', messages: MESSAGES }),
      UsageRefusedException
    )
    await assert.rejects(
      () => gateway.embed({ userId: user.id, texts: ['x'] }),
      UsageRefusedException
    )
    await assert.rejects(
      () => gateway.transcribe({ userId: user.id, audio: Buffer.from('x'), seconds: 1 }),
      UsageRefusedException
    )
    await assert.rejects(
      () => gateway.speak({ userId: user.id, text: 'hello' }),
      UsageRefusedException
    )
    await assert.rejects(
      () => gateway.openRealtimeVoice({ userId: user.id, instructions: 'x', onEvent: () => {} }),
      UsageRefusedException
    )

    const streamed = await gateway.streamText({ userId: user.id, messages: MESSAGES })
    await assert.rejects(async () => {
      for await (const chunk of streamed.textStream) {
        // unreachable: admission refuses before the first chunk
        assert.isString(chunk)
      }
    }, UsageRefusedException)
    await assert.rejects(async () => {
      await streamed.usage
    }, UsageRefusedException)

    assert.deepEqual(calls, [])
    assert.isAbove(lifecycle.befores.length, 0)
    assert.deepEqual(lifecycle.afters, [])
  })

  test('AC2: fallbacks and interruptions keep distinct attempts, each completed once', async ({
    assert,
  }) => {
    const lifecycle = new CountingLifecycle(true)
    const behaviors = new Map<string, FakeModelBehavior>([
      ['primary', { generateError: new FakeApiError(429) }],
      ['spare', { text: 'ok', usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0 } }],
    ])
    const { user, createModel, calls, gateway } = await setup(behaviors, lifecycle)
    await createModel('primary', 'chat', { priority: 10 })
    const spare = await createModel('spare', 'chat', { priority: 1 })

    const result = await gateway.generateText({ userId: user.id, messages: MESSAGES, taskId: null })
    assert.equal(result.text, 'ok')
    assert.equal(result.fallbackUsed, true)
    assert.deepEqual(
      calls.map((call) => call.modelKey),
      ['primary', 'spare']
    )
    assert.lengthOf(lifecycle.afters, 2)
    assert.notEqual(lifecycle.afters[0].attemptId, lifecycle.afters[1].attemptId)
    assert.equal(lifecycle.afters[0].outcome, 'failed')
    assert.equal(lifecycle.afters[0].fallbackUsed, false)
    assert.isString(lifecycle.afters[0].usageRecordId)
    assert.equal(lifecycle.afters[1].outcome, 'succeeded')
    assert.equal(lifecycle.afters[1].fallbackUsed, true)
    assert.equal(lifecycle.afters[1].modelId, spare.id)
    assert.isString(lifecycle.afters[1].usageRecordId)
    assert.isFalse(lifecycle.afters[1].ledgerAppendFailed)
    assert.isAtLeast(lifecycle.afters[1].durationMs, 0)

    // Streaming interruption after chunks: one failed completion and
    // no fallback attempt rewriting the already-yielded text.
    behaviors.set('primary', {
      streamChunks: ['a', 'b'],
      streamErrorAfterChunks: 2,
      streamError: new FakeApiError(500),
    })
    behaviors.delete('spare')
    const seen: string[] = []
    const interrupted = await gateway.streamText({ userId: user.id, messages: MESSAGES })
    await assert.rejects(async () => {
      for await (const chunk of interrupted.textStream) {
        seen.push(chunk)
      }
    })
    assert.deepEqual(seen, ['a', 'b'])
    const streamAfters = lifecycle.afters.slice(2)
    assert.lengthOf(streamAfters, 1)
    assert.equal(streamAfters[0].outcome, 'failed')
    assert.notEqual(streamAfters[0].attemptId, lifecycle.afters[1].attemptId)
  })

  test('AC2: a failed ledger append is flagged on the completion and never masks the result', async ({
    assert,
  }) => {
    const lifecycle = new CountingLifecycle(true)
    const failingRepository = {
      append: async () => {
        throw new Error('ledger down')
      },
    } as unknown as UsageRecordRepository
    const { user, createModel, gateway } = await setup(
      new Map([['chatty', { text: 'still fine' }]]),
      lifecycle,
      failingRepository
    )
    await createModel('chatty', 'chat')

    const result = await gateway.generateText({ userId: user.id, messages: MESSAGES })
    assert.equal(result.text, 'still fine')
    assert.lengthOf(lifecycle.afters, 1)
    assert.equal(lifecycle.afters[0].outcome, 'succeeded')
    assert.isTrue(lifecycle.afters[0].ledgerAppendFailed)
    assert.isUndefined(lifecycle.afters[0].usageRecordId)
  })

  test('AC3: voice and screen wrappers go through the gateway lifecycle exactly once', async ({
    assert,
  }) => {
    const lifecycle = new CountingLifecycle(true)
    const behaviors = new Map<string, FakeModelBehavior>([
      [
        'live',
        {
          realtime: { usage: { inputTokens: 5, outputTokens: 5, cachedTokens: 0 }, dropped: false },
        },
      ],
      ['visionary', { text: 'seen' }],
    ])
    const { user, createModel, routing, gateway } = await setup(behaviors, lifecycle)
    await createModel('live', 'realtime')
    await createModel('hear', 'transcribe')
    await createModel('visionary', 'vision')

    const allowGate = new CountingGate()
    const voice = new RealtimeVoiceService(gateway, routing, allowGate)
    const session = await voice.open(
      { userId: user.id, via: 'dashboard' },
      { instructions: 'x', assistantTool: 'ask', onEvent: () => {}, onRefused: () => {} }
    )
    await session.close()
    await session.outcome
    assert.lengthOf(lifecycle.befores, 1)
    assert.lengthOf(lifecycle.afters, 1)
    assert.equal(lifecycle.afters[0].operation, 'voice')
    assert.equal(lifecycle.afters[0].outcome, 'succeeded')

    // The screen wrapper records nothing itself: one ask, one pair.
    const model = new SessionModel(gateway, allowGate)
    const screenSession = { userId: user.id, taskId: null } as unknown as ScreenControlSession
    await model.ask(screenSession, MESSAGES, [])
    assert.lengthOf(lifecycle.befores, 2)
    assert.lengthOf(lifecycle.afters, 2)
    assert.equal(lifecycle.afters[1].operation, 'ai')
    assert.equal(lifecycle.afters[1].outcome, 'succeeded')
  })

  test('AC1: a refused monitor check touches no source; an admitted one completes once', async ({
    assert,
    cleanup,
  }) => {
    const user = await User.create({
      fullName: 'Monitor Lifecycle',
      email: `mon-${crypto.randomUUID()}@test.local`,
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    let resolves = 0
    const source: MonitorSource = {
      kind: 'price',
      async resolve(): Promise<MonitorState> {
        resolves += 1
        return { value: '90', stateText: 'price:90', triggered: false }
      },
    }
    const denying = new CountingLifecycle(false)
    const originalLifecycle = await app.container.make(UsageLifecycle)
    cleanup(() => {
      app.container.swap(UsageLifecycle, () => originalLifecycle)
    })
    app.container.swap(UsageLifecycle, () => denying)
    const monitors = await app.container.make(MonitorService)
    monitors.registerSource(source)
    let nowMs = DateTime.fromISO('2027-01-01T00:00:00Z').toMillis()
    const restoreClock = monitors.setClockForTesting(() => nowMs)
    cleanup(restoreClock)
    const monitor = await monitors.createMonitor(
      { userId: user.id, via: 'job' },
      { kind: 'price', condition: { threshold: 100, label: 'Gold gram' }, checkEveryMinutes: 1 }
    )

    nowMs = monitor.nextCheckAt!.toMillis()
    assert.equal(await monitors.checkMonitor(monitor.id, monitor.nextCheckAt!.toISO()!), 'skipped')
    assert.equal(resolves, 0)
    assert.lengthOf(denying.befores, 1)
    assert.deepEqual(denying.afters, [])

    const allowing = new CountingLifecycle(true)
    app.container.swap(UsageLifecycle, () => allowing)
    const allowedMonitors = await app.container.make(MonitorService)
    allowedMonitors.registerSource(source)
    const restoreAllowedClock = allowedMonitors.setClockForTesting(() => nowMs)
    cleanup(restoreAllowedClock)
    const current = await allowedMonitors.getForUser(user.id, monitor.id)
    assert.equal(
      await allowedMonitors.checkMonitor(current.id, current.nextCheckAt!.toISO()!),
      'checked'
    )
    assert.equal(resolves, 1)
    assert.lengthOf(allowing.afters, 1)
    assert.equal(allowing.afters[0].outcome, 'succeeded')
    assert.equal(allowing.afters[0].source, 'price')
  })

  test('AC4: approval decisions bypass the gate while subsequent AI stays gated', async ({
    assert,
    cleanup,
  }) => {
    const gate = new CountingGate()
    const originalGate = await app.container.make(UsageGate)
    app.container.singleton(UsageGate, () => gate)
    cleanup(() => {
      app.container.singleton(UsageGate, () => originalGate)
    })

    const user = await User.create({
      fullName: 'Approval Lifecycle',
      email: `appr-${crypto.randomUUID()}@test.local`,
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const conversations = await app.container.make(ConversationService)
    const runs = new RunRepository()
    const fixture = await db.transaction(async (trx) => {
      const conversation = await conversations.getOrProvisionMain(user.id, trx)
      const task = await runs.createTask({ userId: user.id, conversationId: conversation.id }, trx)
      const step = await runs.appendStep(
        {
          userId: user.id,
          taskId: task.id,
          kind: 'tool',
          toolName: 'send_email',
          sensitive: true,
          input: { to: 'a@example.test', body: 'hi' },
          status: 'pending',
          idempotencyKey: `turn:${task.id}:k149`,
        },
        trx
      )
      return { taskId: task.id, stepId: step.id }
    })

    const approvals = await app.container.make(ApprovalService)
    const requested = await approvals.requestApproval(
      { userId: user.id, via: 'job' },
      {
        taskId: fixture.taskId,
        stepId: fixture.stepId,
        actionType: 'send_email',
        display: { to: 'a@example.test' },
        payload: { to: 'a@example.test', body: 'hi' },
      }
    )
    const decided = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      requested.approvalId,
      'approve',
      {
        via: 'dashboard',
      }
    )
    assert.equal(decided.outcome, 'decided')
    const approval = await Approval.findOrFail(requested.approvalId)
    assert.equal(approval.status, 'approved')
    // Neither asking nor deciding consulted the gate, even though it
    // refuses everything (EXT-11, PLN-12).
    assert.equal(gate.checks, 0)

    // The next model call is admitted normally — and refused here.
    const lifecycle = new CountingLifecycle(false)
    const { gateway, calls, createModel } = await setup(new Map(), lifecycle)
    await createModel('chatty', 'chat')
    await assert.rejects(
      () => gateway.generateText({ userId: user.id, messages: MESSAGES }),
      UsageRefusedException
    )
    assert.deepEqual(calls, [])
  })
})
