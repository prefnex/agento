import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { encryptAiProviderKey } from '#contracts/ai_gateway'
import UsageGate, { type UsageGateDecision } from '#contracts/extensions/usage_gate'
import UsageRecorder, { type UsageRecordInput } from '#contracts/extensions/usage_recorder'
import VoiceRefusedException from '#exceptions/voice/voice_refused_exception'
import AiRoutingTable from '#integrations/ai/ai_routing_table'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiFunctionModel from '#models/ai_function_model'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import UsageRecord from '#models/usage_record'
import User from '#models/user'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import DelegatingUsageLifecycle from '#integrations/extensions/defaults/delegating_usage_lifecycle'
import {
  FakeApiError,
  fakeCallerFactory,
  type FakeCallerCall,
  type FakeModelBehavior,
} from '#tests/unit/ai/fake_ai_caller'

class ScriptedGate extends UsageGate {
  constructor(private decisions: UsageGateDecision[]) {
    super()
  }
  async check() {
    return this.decisions.length > 1 ? this.decisions.shift()! : this.decisions[0]
  }
}

class KeptRecorder extends UsageRecorder {
  readonly records: UsageRecordInput[] = []
  async record(input: UsageRecordInput) {
    this.records.push(input)
  }
}

const NO: UsageGateDecision = { allowed: false, reasonCode: 'voice_minutes' }

async function setup(
  behaviors: Array<[string, FakeModelBehavior]>,
  decisions: UsageGateDecision[] = [{ allowed: true }]
) {
  const user = await User.create({
    fullName: 'Voice',
    email: `voice-${crypto.randomUUID()}@test.local`,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'ar',
  })
  const provider = await AiProvider.create({
    name: 'P',
    sdkProvider: 'openai_compatible',
    preset: 'pollinations',
    apiKeyEncrypted: encryptAiProviderKey('k'),
    enabled: true,
  })
  const createModel = (modelKey: string, capability: string, voices: string[] = []) =>
    AiModel.create({
      providerId: provider.id,
      modelKey,
      capabilities: [capability],
      priceTier: '1',
      priority: 0,
      costInputPerMtok: '10',
      costOutputPerMtok: '20',
      costPerMinute: '0.6',
      embeddingDims: 1024,
      enabled: true,
      voices,
    })
  const calls: FakeCallerCall[] = []
  const routing = new AiRoutingTable(
    new AiProviderRepository(),
    new AiModelRepository(),
    new AiFunctionModelRepository()
  )
  const recorder = new KeptRecorder()
  const gate = new ScriptedGate(decisions)
  const gateway = new AiSdkGateway(
    routing,
    new UsageRecordRepository(),
    fakeCallerFactory(new Map(behaviors), calls),
    null,
    null,
    // K149 (EXT-15): the gateway admits/completes each attempt through
    // the lifecycle delegating to this gate/recorder; the wrapper
    // records nothing itself, so one session is still one record.
    new DelegatingUsageLifecycle(gate, recorder)
  )
  const service = new RealtimeVoiceService(gateway, routing, gate)
  return { user, provider, createModel, calls, gateway, recorder, service }
}

const input = { instructions: 'x', assistantTool: 'ask', onEvent: () => {}, onRefused: () => {} }

test.group('Voice models (K125)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('a session opens on the fallback, with its own voice, and writes one usage row', async ({
    assert,
  }) => {
    const usage = { inputTokens: 1000, outputTokens: 500, cachedTokens: 0 }
    const { user, createModel, calls, recorder, service } = await setup([
      ['main', { audioError: new Error('refused') }],
      ['spare', { realtime: { usage, dropped: true } }],
    ])
    assert.isFalse(await service.isAvailable())
    // Pollinations doesn't write what the user says, so a model must (ACC-40).
    await createModel('writes', 'transcribe')
    const main = await createModel('main', 'realtime', ['cedar'])
    const spare = await createModel('spare', 'realtime', ['marin'])
    await AiFunctionModel.create({
      function: 'realtime',
      modelId: main.id,
      fallbackModelId: spare.id,
      voice: 'cedar',
    })
    assert.isTrue(await service.isAvailable())

    const session = await service.open({ userId: user.id, via: 'dashboard' }, input)
    const outcome = await session.outcome

    assert.deepEqual(
      calls.map((call) => [call.modelKey, call.voice]),
      [
        ['main', 'cedar'],
        ['spare', undefined],
      ]
    )
    // It dropped, and is still counted.
    assert.isTrue(outcome.dropped)
    const rows = await UsageRecord.query().where('modelId', spare.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].kind, 'realtime')
    assert.isTrue(rows[0].fallbackUsed)
    assert.isNotNull(rows[0].audioSeconds)
    assert.isAtLeast(Number(rows[0].providerCostUsd), 0.02)
    assert.lengthOf(recorder.records, 1)
    assert.equal(recorder.records[0].operation, 'voice')
  })

  test('the allowance is asked before opening and while the session is open', async ({
    assert,
  }) => {
    const refused = await setup([], [NO])
    await refused.createModel('main', 'realtime')
    await refused.createModel('writes', 'transcribe')
    const actor = { userId: refused.user.id, via: 'dashboard' as const }
    await assert.rejects(() => refused.service.open(actor, input), VoiceRefusedException)
    assert.lengthOf(refused.calls, 0)

    const ending = await setup([], [{ allowed: true }, { allowed: true }, NO])
    await ending.createModel('other', 'realtime')
    await ending.createModel('writes', 'transcribe')
    const reasons: string[] = []
    const session = await ending.service.open(
      { userId: ending.user.id, via: 'dashboard' },
      { ...input, onRefused: (reason) => reasons.push(reason) },
      5
    )
    const outcome = await session.outcome
    assert.isFalse(outcome.dropped)
    assert.deepEqual(reasons, ['voice_minutes'])
  })

  test('the user is spoken to in their own voice, and only by a model that has it (K135)', async ({
    assert,
  }) => {
    const { user, createModel, calls, gateway, service } = await setup([
      ['openai/gpt-realtime-2.1', { audioError: new Error('refused') }],
    ])
    const actor = { userId: user.id, via: 'dashboard' as const }
    assert.deepEqual(await service.voices(), [])
    await createModel('writes', 'transcribe')
    const tts = await createModel('tts', 'speech', ['onyx', 'nova'])
    await AiFunctionModel.create({ function: 'speech', modelId: tts.id, voice: 'onyx' })
    assert.deepEqual(await service.voices(), ['onyx', 'nova'])
    for (const voice of ['nova', 'ash', null]) {
      await gateway.speak({ userId: user.id, text: 'x', voice })
    }

    // Its provider lists no voices, and they are known all the same.
    const live = await createModel('openai/gpt-realtime-2.1', 'realtime')
    const spare = await createModel('spare', 'realtime', ['marin'])
    await AiFunctionModel.create({
      function: 'realtime',
      modelId: live.id,
      fallbackModelId: spare.id,
      voice: 'marin',
    })
    assert.includeMembers(await service.voices(), ['ash', 'cedar'])
    const session = await service.open(actor, { ...input, voice: 'ash' })
    await session.close()

    assert.deepEqual(
      calls.map((call) => [call.modelKey, call.voice]),
      [
        ['tts', 'nova'],
        ['tts', 'onyx'],
        ['tts', 'onyx'],
        ['openai/gpt-realtime-2.1', 'ash'],
        ['spare', 'marin'],
      ]
    )
  })

  test('hearing and speaking each use their own model', async ({ assert }) => {
    const { user, createModel, calls, gateway } = await setup([
      ['busy', { audioError: new FakeApiError(429) }],
      ['whisper', { text: ' أهلا ' }],
    ])
    const busy = await createModel('busy', 'transcribe')
    const whisper = await createModel('whisper', 'transcribe')
    const tts = await createModel('tts', 'speech', ['onyx'])
    await AiFunctionModel.createMany([
      { function: 'transcribe', modelId: busy.id, fallbackModelId: whisper.id },
      { function: 'speech', modelId: tts.id, voice: 'onyx' },
    ])

    const heard = await gateway.transcribe({
      userId: user.id,
      audio: Buffer.from('x'),
      seconds: 30,
      language: 'ar',
    })
    assert.equal(heard.text, 'أهلا')
    assert.equal(heard.providerCostUsd, 0.3)

    const spoken = await gateway.speak({ userId: user.id, text: 'a'.repeat(1000) })
    // A thousand characters at 10 dollars a million.
    assert.equal(spoken.providerCostUsd, 0.01)
    assert.equal(spoken.mimeType, 'audio/mpeg')
    assert.deepEqual(calls.at(-1)?.voice, 'onyx')
    assert.deepEqual(
      calls.map((call) => call.modelKey),
      ['busy', 'whisper', 'tts']
    )
  })
})
