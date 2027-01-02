import { test } from '@japa/runner'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiRouting, { type AiCandidates, type ResolvedAiCandidate } from '#contracts/ai_routing'
import ProviderPolicy, {
  type CredentialSource,
  type ModelActivationDecision,
  type ModelActivationInput,
  type ProviderCredentialSourceDecision,
  type ProviderCredentialSourceInput,
  type ProviderResponsePolicy,
  type ProviderResponsePolicyInput,
} from '#contracts/extensions/provider_policy'
import UsageLifecycle, {
  type UsageAttemptAdmission,
  type UsageAttemptAfterInput,
  type UsageAttemptBeforeInput,
} from '#contracts/extensions/usage_lifecycle'
import { encryptAiProviderKey, type AiGatewayMessage } from '#contracts/ai_gateway'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import type UsageRecordRepository from '#repositories/ai/usage_record_repository'
import type AiProvider from '#models/ai_provider'
import type AiModel from '#models/ai_model'
import type { AiSdkCaller, AiSdkCallerFactory } from '#integrations/ai/sdk_caller'
import { FakeApiError } from './fake_ai_caller.js'

const OWNER = '01900000-0000-7000-8000-000000000001'
const OTHER = '01900000-0000-7000-8000-000000000002'
const PROVIDER_A = '01900000-0000-7000-8000-00000000000a'
const PROVIDER_B = '01900000-0000-7000-8000-00000000000b'
const MODEL_A = '01900000-0000-7000-8000-00000000000c'
const MODEL_B = '01900000-0000-7000-8000-00000000000d'
const INSTANCE_KEY_A = 'sk-instance-a-sentinel'
const INSTANCE_KEY_B = 'sk-instance-b-sentinel'
const USER_KEY = 'sk-user-sentinel'

interface CapturedCall {
  apiKey: string
  modelKey: string
  messages: readonly AiGatewayMessage[]
}

/** Neutral fixture: user-only sources, refusal-free activation, one instruction when asked. */
class FixturePolicy extends ProviderPolicy {
  constructor(
    private sources: readonly CredentialSource[],
    private instructions: readonly string[] = []
  ) {
    super()
  }

  async permittedSources(
    _input: ProviderCredentialSourceInput
  ): Promise<ProviderCredentialSourceDecision> {
    return { sources: this.sources }
  }

  async mayActivateModel(_input: ModelActivationInput): Promise<ModelActivationDecision> {
    return { allowed: true }
  }

  async responsePolicy(_input: ProviderResponsePolicyInput): Promise<ProviderResponsePolicy> {
    return { instructions: this.instructions }
  }
}

class CountingLifecycle extends UsageLifecycle {
  beforeCount = 0
  afterCount = 0

  async before(_input: UsageAttemptBeforeInput): Promise<UsageAttemptAdmission> {
    this.beforeCount += 1
    return { attemptId: `attempt-${this.beforeCount}`, allowed: true }
  }

  async after(_input: UsageAttemptAfterInput): Promise<void> {
    this.afterCount += 1
  }
}

function fakeProvider(id: string, instanceKey: string): AiProvider {
  return {
    id,
    sdkProvider: 'openai',
    baseUrl: null,
    preset: null,
    apiKeyEncrypted: encryptAiProviderKey(instanceKey),
  } as unknown as AiProvider
}

function fakeModel(id: string, providerId: string, modelKey: string): AiModel {
  return {
    id,
    providerId,
    modelKey,
    capabilities: ['chat'],
    priceTier: '1',
    priority: 1,
    costInputPerMtok: '2',
    costOutputPerMtok: '10',
    costCachePerMtok: '0.5',
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
    voices: [],
  } as unknown as AiModel
}

function fakeRouting(candidates: ResolvedAiCandidate[]): AiRouting {
  return new (class extends AiRouting {
    async candidates(): Promise<AiCandidates> {
      return { chosen: [], automatic: candidates, voice: null }
    }
    async changed(): Promise<void> {}
  })()
}

function fakeUsageRepository(): UsageRecordRepository {
  return {
    append: async () => ({ id: 'usage-row-1' }),
  } as unknown as UsageRecordRepository
}

function capturingFactory(
  behaviors: Map<string, { text?: string; error?: unknown }>,
  calls: CapturedCall[]
): AiSdkCallerFactory {
  return (_descriptor, apiKey) => {
    const caller: AiSdkCaller = {
      async generateText(request) {
        calls.push({ apiKey, modelKey: request.modelKey, messages: request.messages })
        const behavior = behaviors.get(request.modelKey) ?? {}
        if (behavior.error) {
          throw behavior.error
        }
        return {
          text: behavior.text ?? 'ok',
          usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0 },
          toolCalls: [],
        }
      },
      streamText(request) {
        calls.push({ apiKey, modelKey: request.modelKey, messages: request.messages })
        const behavior = behaviors.get(request.modelKey) ?? {}
        return {
          textStream: (async function* () {
            yield behavior.text ?? 'ok'
          })(),
          usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, cachedTokens: 0 }),
          toolCalls: Promise.resolve([]),
        }
      },
      async embed() {
        return { embeddings: [], tokens: 0 }
      },
      async listModelIds() {
        return []
      },
    }
    return caller
  }
}

function gatewayWith(
  candidates: ResolvedAiCandidate[],
  behaviors: Map<string, { text?: string; error?: unknown }>,
  calls: CapturedCall[],
  opts: {
    policy?: ProviderPolicy | null
    lifecycle?: UsageLifecycle | null
    resolver?: ((args: { userId: string; providerId: string }) => Promise<string | null>) | null
  } = {}
): AiSdkGateway {
  return new AiSdkGateway(
    fakeRouting(candidates),
    fakeUsageRepository(),
    capturingFactory(behaviors, calls),
    null,
    opts.resolver ? async (args) => opts.resolver!(args) : null,
    opts.lifecycle ?? null,
    opts.policy ?? null
  )
}

test.group('Provider policy credential origin (K151)', () => {
  test('AC1: user-only policy never uses the instance key when the user key is missing or expired', async ({
    assert,
  }) => {
    const candidate = {
      provider: fakeProvider(PROVIDER_A, INSTANCE_KEY_A),
      model: fakeModel(MODEL_A, PROVIDER_A, 'model-a'),
    }
    // Resolver null stands for missing and for expired/refused stored keys.
    const calls: CapturedCall[] = []
    const gateway = gatewayWith([candidate], new Map([['model-a', { text: 'hi' }]]), calls, {
      policy: new FixturePolicy(['user']),
      resolver: async () => null,
    })

    await assert.rejects(
      () => gateway.generateText({ userId: OWNER, messages: [{ role: 'user', content: 'hi' }] }),
      AiUnavailableException
    )
    assert.deepEqual(calls, [])
    assert.notInclude(JSON.stringify(calls), INSTANCE_KEY_A)
  })

  test('AC1: user-only policy keeps fallback on the user origin when the user key is rejected', async ({
    assert,
  }) => {
    const candidates = [
      {
        provider: fakeProvider(PROVIDER_A, INSTANCE_KEY_A),
        model: fakeModel(MODEL_A, PROVIDER_A, 'model-a'),
      },
      {
        provider: fakeProvider(PROVIDER_B, INSTANCE_KEY_B),
        model: fakeModel(MODEL_B, PROVIDER_B, 'model-b'),
      },
    ]
    const calls: CapturedCall[] = []
    const gateway = gatewayWith(
      candidates,
      new Map([
        ['model-a', { error: new FakeApiError(503) }],
        ['model-b', { text: 'instance reply' }],
      ]),
      calls,
      {
        policy: new FixturePolicy(['user']),
        // Provider A has the user's key (rejected upstream with 503);
        // provider B has none, so only its instance key could serve.
        resolver: async ({ providerId }) => (providerId === PROVIDER_A ? USER_KEY : null),
      }
    )

    await assert.rejects(
      () => gateway.generateText({ userId: OWNER, messages: [{ role: 'user', content: 'hi' }] }),
      AiUnavailableException
    )
    assert.deepEqual(
      calls.map((call) => [call.modelKey, call.apiKey]),
      [['model-a', USER_KEY]]
    )
  })

  test("AC2: a different actor cannot use another user's credential", async ({ assert }) => {
    const candidate = {
      provider: fakeProvider(PROVIDER_A, INSTANCE_KEY_A),
      model: fakeModel(MODEL_A, PROVIDER_A, 'model-a'),
    }
    const seenUserIds: string[] = []
    const calls: CapturedCall[] = []
    const gateway = gatewayWith(
      [candidate],
      new Map([['model-a', { text: 'owner reply' }]]),
      calls,
      {
        policy: new FixturePolicy(['user']),
        // Owner-scoped resolution, as the secrets store does: the key is
        // only ever handed out for its owner's userId.
        resolver: async ({ userId }) => {
          seenUserIds.push(userId)
          return userId === OWNER ? USER_KEY : null
        },
      }
    )

    await assert.rejects(
      () => gateway.generateText({ userId: OTHER, messages: [{ role: 'user', content: 'hi' }] }),
      AiUnavailableException
    )
    assert.deepEqual(seenUserIds, [OTHER])
    assert.deepEqual(calls, [])
  })

  test('AC4: standalone defaults keep the instance provider key, no added instructions, lifecycle intact', async ({
    assert,
  }) => {
    const candidate = {
      provider: fakeProvider(PROVIDER_A, INSTANCE_KEY_A),
      model: fakeModel(MODEL_A, PROVIDER_A, 'model-a'),
    }
    const calls: CapturedCall[] = []
    const lifecycle = new CountingLifecycle()
    const gateway = gatewayWith(
      [candidate],
      new Map([['model-a', { text: 'standalone' }]]),
      calls,
      {
        lifecycle,
        resolver: async () => null,
      }
    )

    const result = await gateway.generateText({
      userId: OWNER,
      messages: [{ role: 'user', content: 'hi' }],
    })

    assert.equal(result.text, 'standalone')
    assert.isFalse(result.viaByok)
    assert.deepEqual(
      calls.map((call) => call.apiKey),
      [INSTANCE_KEY_A]
    )
    assert.deepEqual(calls[0].messages, [{ role: 'user', content: 'hi' }])
    assert.equal(lifecycle.beforeCount, 1)
    assert.equal(lifecycle.afterCount, 1)
  })

  test('response policy instructions are prepended to text calls only via the policy', async ({
    assert,
  }) => {
    const candidate = {
      provider: fakeProvider(PROVIDER_A, INSTANCE_KEY_A),
      model: fakeModel(MODEL_A, PROVIDER_A, 'model-a'),
    }
    const calls: CapturedCall[] = []
    const gateway = gatewayWith([candidate], new Map([['model-a', { text: 'ok' }]]), calls, {
      policy: new FixturePolicy(['user', 'instance'], ['Keep answers brief.']),
      resolver: async () => USER_KEY,
    })

    await gateway.generateText({ userId: OWNER, messages: [{ role: 'user', content: 'hi' }] })

    assert.deepEqual(calls[0].messages, [
      { role: 'system', content: 'Keep answers brief.' },
      { role: 'user', content: 'hi' },
    ])
    assert.equal(calls[0].apiKey, USER_KEY)
  })
})
