import type { AiSdkCaller, AiSdkCallerFactory } from '#integrations/ai/sdk_caller'
import type { AiTokenUsage } from '#contracts/ai_gateway'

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
}

export interface FakeCallerCall {
  sdkProvider: string
  apiKey: string
  method: 'generateText' | 'streamText' | 'embed' | 'listModelIds'
  modelKey?: string
}

export class FakeAiSdkCaller implements AiSdkCaller {
  constructor(
    private behaviors: Map<string, FakeModelBehavior>,
    private record: FakeCallerCall[],
    private sdkProvider: string,
    readonly apiKey: string,
    private listedModelIds: string[] = []
  ) {}

  private behaviorFor(modelKey: string): FakeModelBehavior {
    return this.behaviors.get(modelKey) ?? {}
  }

  async generateText(request: {
    modelKey: string
    messages: Array<{ role: string; content: string }>
  }): Promise<{ text: string; usage: AiTokenUsage }> {
    this.record.push({
      sdkProvider: this.sdkProvider,
      apiKey: this.apiKey,
      method: 'generateText',
      modelKey: request.modelKey,
    })
    const behavior = this.behaviorFor(request.modelKey)
    if (behavior.generateError) {
      throw behavior.generateError
    }
    return {
      text: behavior.text ?? `fake:${request.modelKey}`,
      usage: behavior.usage ?? { inputTokens: 100, outputTokens: 50, cachedTokens: 10 },
    }
  }

  streamText(request: { modelKey: string; messages: Array<{ role: string; content: string }> }) {
    this.record.push({
      sdkProvider: this.sdkProvider,
      apiKey: this.apiKey,
      method: 'streamText',
      modelKey: request.modelKey,
    })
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
    }
  }

  async embed(request: { modelKey: string; texts: string[]; dimensions?: number }) {
    this.record.push({
      sdkProvider: this.sdkProvider,
      apiKey: this.apiKey,
      method: 'embed',
      modelKey: request.modelKey,
    })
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
    this.record.push({ sdkProvider: this.sdkProvider, apiKey: this.apiKey, method: 'listModelIds' })
    return [...this.listedModelIds]
  }
}

export function fakeCallerFactory(
  behaviors: Map<string, FakeModelBehavior>,
  record: FakeCallerCall[],
  listedModelIds: string[] = []
): AiSdkCallerFactory {
  return (sdkProvider, apiKey) =>
    new FakeAiSdkCaller(behaviors, record, sdkProvider, apiKey, listedModelIds)
}
