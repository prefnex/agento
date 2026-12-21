import type { AiSdkCaller, AiSdkCallerFactory } from '#integrations/ai/sdk_caller'
import type {
  AiGatewayMessage,
  AiProviderDescriptor,
  AiTokenUsage,
  AiToolCall,
} from '#contracts/ai_gateway'

export class FakeApiError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message?: string) {
    super(message ?? `Fake provider HTTP ${statusCode}`)
    this.name = 'FakeApiError'
    this.statusCode = statusCode
  }
}

export interface FakeModelBehavior {
  text?: string
  usage?: AiTokenUsage
  generateError?: unknown
  streamChunks?: string[]
  /** Error thrown by the stream after yielding this many chunks. */
  streamErrorAfterChunks?: number
  streamError?: unknown
  embedError?: unknown
  embeddingTokens?: number
  embeddings?: number[][]
  /** Tool calls the fake model requests (K039 contract extension). */
  toolCalls?: AiToolCall[]
}

export interface FakeCallerCall {
  sdkProvider: string
  baseUrl?: string | null
  preset?: string | null
  apiKey: string
  method: 'generateText' | 'streamText' | 'embed' | 'listModelIds'
  modelKey?: string
}

export class FakeAiSdkCaller implements AiSdkCaller {
  constructor(
    private behaviors: Map<string, FakeModelBehavior>,
    private record: FakeCallerCall[],
    private provider: AiProviderDescriptor,
    readonly apiKey: string,
    private listedModelIds: string[] = []
  ) {}

  private pushCall(method: FakeCallerCall['method'], modelKey?: string) {
    this.record.push({
      sdkProvider: this.provider.sdkProvider,
      baseUrl: this.provider.baseUrl ?? null,
      preset: this.provider.preset ?? null,
      apiKey: this.apiKey,
      method,
      ...(modelKey !== undefined ? { modelKey } : {}),
    })
  }

  private behaviorFor(modelKey: string): FakeModelBehavior {
    return this.behaviors.get(modelKey) ?? {}
  }

  async generateText(request: {
    modelKey: string
    messages: AiGatewayMessage[]
  }): Promise<{ text: string; usage: AiTokenUsage; toolCalls: AiToolCall[] }> {
    this.pushCall('generateText', request.modelKey)
    const behavior = this.behaviorFor(request.modelKey)
    if (behavior.generateError) {
      throw behavior.generateError
    }
    return {
      text: behavior.text ?? `fake:${request.modelKey}`,
      usage: behavior.usage ?? { inputTokens: 100, outputTokens: 50, cachedTokens: 10 },
      toolCalls: behavior.toolCalls ?? [],
    }
  }

  streamText(request: { modelKey: string; messages: AiGatewayMessage[] }) {
    this.pushCall('streamText', request.modelKey)
    const behavior = this.behaviorFor(request.modelKey)
    const chunks = behavior.streamChunks ?? ['fake', '-chunk']

    // R7a: mirror real SDK semantics — the usage promise REJECTS when the
    // stream errors (settled from inside the generator, like the SDK).
    const usageResolver = Promise.withResolvers<AiTokenUsage>()

    async function* generate(): AsyncGenerator<string> {
      try {
        for (const [index, chunk] of chunks.entries()) {
          if (
            behavior.streamError &&
            behavior.streamErrorAfterChunks !== undefined &&
            index >= behavior.streamErrorAfterChunks
          ) {
            throw behavior.streamError
          }
          yield chunk
        }
        if (
          behavior.streamError &&
          (behavior.streamErrorAfterChunks === undefined ||
            behavior.streamErrorAfterChunks >= chunks.length)
        ) {
          throw behavior.streamError
        }
      } catch (error) {
        usageResolver.reject(error)
        throw error
      }
      usageResolver.resolve(
        behavior.usage ?? { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }
      )
    }

    return {
      textStream: generate(),
      usage: usageResolver.promise,
      toolCalls: usageResolver.promise.then(() => behavior.toolCalls ?? []),
    }
  }

  async embed(request: { modelKey: string; texts: string[]; dimensions?: number }) {
    this.pushCall('embed', request.modelKey)
    const behavior = this.behaviorFor(request.modelKey)
    if (behavior.embedError) {
      throw behavior.embedError
    }
    return {
      embeddings:
        behavior.embeddings ?? request.texts.map((_, index) => [index + 1, index + 2, index + 3]),
      tokens: behavior.embeddingTokens ?? 42,
    }
  }

  async listModelIds(): Promise<string[]> {
    this.pushCall('listModelIds')
    return [...this.listedModelIds]
  }
}

export function fakeCallerFactory(
  behaviors: Map<string, FakeModelBehavior>,
  record: FakeCallerCall[],
  listedModelIds: string[] = []
): AiSdkCallerFactory {
  return (provider, apiKey) =>
    new FakeAiSdkCaller(behaviors, record, provider, apiKey, listedModelIds)
}
