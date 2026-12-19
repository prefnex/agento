import { embedMany, generateText, streamText, type LanguageModel, type EmbeddingModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import type { AiGatewayMessage, AiTokenUsage } from '#contracts/ai_gateway'

/**
 * The slice of the AI SDK the gateway needs, behind one factory seam
 * (ARC-22): tests inject a fake caller and never touch the network or
 * spend provider credit (architecture §16). This file — under
 * `app/integrations/ai` — is the only AI SDK importer in the codebase.
 */
/** One in-flight SDK stream: chunks plus the usage promise (rejects on stream error). */
export interface AiSdkStreamHandle {
  textStream: AsyncIterable<string>
  usage: PromiseLike<AiTokenUsage>
}

export interface AiSdkCaller {
  generateText(request: {
    modelKey: string
    messages: AiGatewayMessage[]
  }): Promise<{ text: string; usage: AiTokenUsage }>
  streamText(request: { modelKey: string; messages: AiGatewayMessage[] }): AiSdkStreamHandle
  embed(request: {
    modelKey: string
    texts: string[]
    dimensions?: number
  }): Promise<{ embeddings: number[][]; tokens: number }>
  listModelIds(): Promise<string[]>
}

export type AiSdkCallerFactory = (sdkProvider: string, apiKey: string) => AiSdkCaller

export const SUPPORTED_SDK_PROVIDERS = ['openai', 'anthropic'] as const

/** Hard per-call timeouts (R4): a hung provider must never hang a run. */
export const AI_GENERATION_TIMEOUT_MS = 120_000
export const AI_MODEL_LISTING_TIMEOUT_MS = 30_000
const AI_MODEL_LISTING_MAX_PAGES = 50

/**
 * Which SDK providers can serve embeddings through the real caller
 * (R7b): Anthropic has no embeddings API, so embedding resolution skips
 * its candidates instead of failing at call time with a TypeError.
 */
export const AI_SDK_EMBEDDING_SUPPORT: Record<string, boolean> = {
  openai: true,
  anthropic: false,
}

/**
 * Splits system messages out of the prompt (R1): AI SDK v7 takes system
 * content via the `instructions` option, not as a message role. Multiple
 * system messages join with a blank line, in order. Pure — unit-tested.
 */
export function splitSystemMessages(messages: AiGatewayMessage[]): {
  instructions?: string
  messages: AiGatewayMessage[]
} {
  const instructions: string[] = []
  const rest: AiGatewayMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') {
      instructions.push(message.content)
    } else {
      rest.push(message)
    }
  }
  return {
    ...(instructions.length > 0 ? { instructions: instructions.join('\n\n') } : {}),
    messages: rest,
  }
}

export class UnsupportedAiSdkProviderError extends Error {
  readonly code = 'AI_UNSUPPORTED_PROVIDER'

  constructor(sdkProvider: string) {
    super(`Unsupported AI SDK provider: ${sdkProvider}`)
    this.name = 'UnsupportedAiSdkProviderError'
  }
}

/** The provider cannot serve embeddings at all (R7b) — a config error. */
export class UnsupportedEmbeddingProviderError extends Error {
  readonly code = 'AI_EMBEDDING_UNSUPPORTED'

  constructor(sdkProvider: string) {
    super(`AI provider does not support embeddings: ${sdkProvider}`)
    this.name = 'UnsupportedEmbeddingProviderError'
  }
}

function toTokenUsage(usage: {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
  inputTokenDetails?: { cacheReadTokens?: number | undefined }
}): AiTokenUsage {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cachedTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
  }
}

interface SdkProviderShape {
  languageModel(modelId: string): LanguageModel
  embeddingModel(modelId: string): EmbeddingModel
}

function createSdkProvider(sdkProvider: string, apiKey: string): SdkProviderShape {
  if (sdkProvider === 'openai') {
    return createOpenAI({ apiKey }) as unknown as SdkProviderShape
  }
  if (sdkProvider === 'anthropic') {
    return createAnthropic({ apiKey }) as unknown as SdkProviderShape
  }
  throw new UnsupportedAiSdkProviderError(sdkProvider)
}

class ProviderHttpError extends Error {
  readonly statusCode: number

  constructor(statusCode: number) {
    super(`AI provider listing failed with HTTP ${statusCode}`)
    this.name = 'ProviderHttpError'
    this.statusCode = statusCode
  }
}

/**
 * Live model-id listing (AIM-02). AI SDK v7 providers expose no
 * `models()` listing, so the two launch providers are read through their
 * documented REST list endpoints, still inside this integration layer:
 * OpenAI `GET /v1/models`, Anthropic `GET /v1/models` (paginated).
 * Error bodies are never read into our errors — they can echo key material.
 */
async function listModelIdsViaRest(
  sdkProvider: string,
  apiKey: string,
  fetchFn: typeof fetch
): Promise<string[]> {
  if (sdkProvider === 'openai') {
    const response = await fetchFn('https://api.openai.com/v1/models', {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(AI_MODEL_LISTING_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new ProviderHttpError(response.status)
    }
    const body = (await response.json()) as { data?: Array<{ id?: unknown }> }
    return (body.data ?? []).flatMap((row) => (typeof row.id === 'string' ? [row.id] : []))
  }

  if (sdkProvider === 'anthropic') {
    const ids: string[] = []
    let afterId: string | undefined
    for (let page = 0; page < AI_MODEL_LISTING_MAX_PAGES; page += 1) {
      const url = afterId
        ? `https://api.anthropic.com/v1/models?limit=100&after_id=${encodeURIComponent(afterId)}`
        : 'https://api.anthropic.com/v1/models?limit=100'
      const response = await fetchFn(url, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(AI_MODEL_LISTING_TIMEOUT_MS),
      })
      if (!response.ok) {
        throw new ProviderHttpError(response.status)
      }
      const body = (await response.json()) as {
        data?: Array<{ id?: unknown }>
        has_more?: unknown
        last_id?: unknown
      }
      for (const row of body.data ?? []) {
        if (typeof row.id === 'string') {
          ids.push(row.id)
        }
      }
      if (body.has_more !== true || typeof body.last_id !== 'string') {
        return ids
      }
      // Unchanged-cursor break: a misbehaving pager that repeats the same
      // cursor must stop instead of looping (the page cap is the backstop).
      if (body.last_id === afterId) {
        return ids
      }
      afterId = body.last_id
    }
    return ids
  }

  throw new UnsupportedAiSdkProviderError(sdkProvider)
}

/** The production caller factory: real AI SDK + REST model listing. */
export function createAiSdkCaller(
  sdkProvider: string,
  apiKey: string,
  fetchFn: typeof fetch = fetch
): AiSdkCaller {
  const provider = createSdkProvider(sdkProvider, apiKey)

  return {
    async generateText({ modelKey, messages }) {
      const split = splitSystemMessages(messages)
      const result = await generateText({
        model: provider.languageModel(modelKey),
        messages: split.messages,
        ...(split.instructions !== undefined ? { instructions: split.instructions } : {}),
        abortSignal: AbortSignal.timeout(AI_GENERATION_TIMEOUT_MS),
      })
      return { text: result.text, usage: toTokenUsage(result.usage) }
    },

    streamText({ modelKey, messages }) {
      const split = splitSystemMessages(messages)
      const result = streamText({
        model: provider.languageModel(modelKey),
        messages: split.messages,
        ...(split.instructions !== undefined ? { instructions: split.instructions } : {}),
        abortSignal: AbortSignal.timeout(AI_GENERATION_TIMEOUT_MS),
      })
      return {
        textStream: result.textStream,
        usage: result.usage.then(toTokenUsage),
      }
    },

    async embed({ modelKey, texts, dimensions }) {
      if (AI_SDK_EMBEDDING_SUPPORT[sdkProvider] !== true) {
        throw new UnsupportedEmbeddingProviderError(sdkProvider)
      }
      const result = await embedMany({
        model: provider.embeddingModel(modelKey),
        values: texts,
        ...(dimensions ? { dimensions } : {}),
        abortSignal: AbortSignal.timeout(AI_GENERATION_TIMEOUT_MS),
      })
      return { embeddings: result.embeddings, tokens: result.usage.tokens ?? 0 }
    },

    listModelIds() {
      return listModelIdsViaRest(sdkProvider, apiKey, fetchFn)
    },
  }
}
