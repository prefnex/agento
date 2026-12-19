import {
  embedMany,
  generateText,
  jsonSchema,
  streamText,
  tool,
  type LanguageModel,
  type EmbeddingModel,
  type ModelMessage,
  type Tool,
} from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import {
  AI_PROVIDER_API_HOSTS,
  AI_SDK_EMBEDDING_SUPPORT,
  type AiGatewayMessage,
  type AiTokenUsage,
  type AiToolCall,
  type AiToolDefinition,
} from '#contracts/ai_gateway'

/**
 * The slice of the AI SDK the gateway needs, behind one factory seam
 * (ARC-22): tests inject a fake caller and never touch the network or
 * spend provider credit (architecture §16). This file — under
 * `app/integrations/ai` — is the only AI SDK importer in the codebase.
 */
/** One in-flight SDK stream: chunks plus usage/tool-call promises (reject on stream error). */
export interface AiSdkStreamHandle {
  textStream: AsyncIterable<string>
  usage: PromiseLike<AiTokenUsage>
  toolCalls: PromiseLike<AiToolCall[]>
}

export interface AiSdkCaller {
  generateText(request: {
    modelKey: string
    messages: AiGatewayMessage[]
    tools?: readonly AiToolDefinition[]
  }): Promise<{ text: string; usage: AiTokenUsage; toolCalls: AiToolCall[] }>
  streamText(request: {
    modelKey: string
    messages: AiGatewayMessage[]
    tools?: readonly AiToolDefinition[]
  }): AiSdkStreamHandle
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
      // System content is plain text by construction (the prompt
      // assembler emits one string); text parts join the same way.
      instructions.push(
        typeof message.content === 'string'
          ? message.content
          : message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
      )
    } else {
      rest.push(message)
    }
  }
  return {
    ...(instructions.length > 0 ? { instructions: instructions.join('\n\n') } : {}),
    messages: rest,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Converts contract messages to AI SDK model messages (K039 tool loop):
 * string content passes through; tool-call/tool-result parts map to the
 * SDK shapes providers expect. Tool results ride as JSON output — the
 * run loop only ever feeds back JSON-serializable tool outputs.
 */
export function toSdkMessages(messages: AiGatewayMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (typeof message.content === 'string') {
      return { role: message.role, content: message.content } as ModelMessage
    }
    const parts = message.content.map((part) => {
      if (part.type === 'text') {
        return { type: 'text' as const, text: part.text }
      }
      if (part.type === 'image') {
        // K051 R16: images ride the FilePart shape — the deprecated
        // ImagePart carries no filename and splits provider support.
        return {
          type: 'file' as const,
          data: Buffer.from(part.data, 'base64'),
          mediaType: part.mimeType,
        }
      }
      if (part.type === 'file') {
        return {
          type: 'file' as const,
          data: Buffer.from(part.data, 'base64'),
          mediaType: part.mimeType,
          ...(part.filename ? { filename: part.filename } : {}),
        }
      }
      if (part.type === 'tool-call') {
        return {
          type: 'tool-call' as const,
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          input: part.input,
        }
      }
      return {
        type: 'tool-result' as const,
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        output: { type: 'json' as const, value: part.output },
      }
    })
    return { role: message.role, content: parts } as ModelMessage
  })
}

/**
 * Converts contract tool definitions to AI SDK tools (K039): schema-only
 * tools (no `execute`) — the run loop executes manually so sensitive
 * calls can park for approval in our code (AG-03), never inside the SDK.
 */
export function toSdkTools(
  definitions: readonly AiToolDefinition[] | undefined
): Record<string, Tool> | undefined {
  if (!definitions || definitions.length === 0) {
    return undefined
  }
  const tools: Record<string, Tool> = {}
  for (const definition of definitions) {
    tools[definition.name] = tool({
      description: definition.description,
      inputSchema: jsonSchema(definition.parametersSchema),
    })
  }
  return tools
}

/** Maps SDK tool calls to contract calls (exported for unit tests, K039-R8). */
export function toToolCalls(
  calls: readonly { toolCallId: string; toolName: string; input: unknown }[]
): AiToolCall[] {
  return calls.map((call) => ({
    id: call.toolCallId,
    name: call.toolName,
    // Providers deliver object inputs per the offered schema; anything
    // else is wrapped so the contract's record shape always holds.
    args: isPlainRecord(call.input) ? call.input : { value: call.input },
  }))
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
    const response = await fetchFn(`https://${AI_PROVIDER_API_HOSTS.openai}/v1/models`, {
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
        ? `https://${AI_PROVIDER_API_HOSTS.anthropic}/v1/models?limit=100&after_id=${encodeURIComponent(afterId)}`
        : `https://${AI_PROVIDER_API_HOSTS.anthropic}/v1/models?limit=100`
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
    async generateText({ modelKey, messages, tools }) {
      const split = splitSystemMessages(messages)
      const sdkTools = toSdkTools(tools)
      const result = await generateText({
        model: provider.languageModel(modelKey),
        messages: toSdkMessages(split.messages),
        ...(split.instructions !== undefined ? { instructions: split.instructions } : {}),
        ...(sdkTools !== undefined ? { tools: sdkTools } : {}),
        abortSignal: AbortSignal.timeout(AI_GENERATION_TIMEOUT_MS),
      })
      return {
        text: result.text,
        usage: toTokenUsage(result.usage),
        toolCalls: toToolCalls(result.toolCalls),
      }
    },

    streamText({ modelKey, messages, tools }) {
      const split = splitSystemMessages(messages)
      const sdkTools = toSdkTools(tools)
      const result = streamText({
        model: provider.languageModel(modelKey),
        messages: toSdkMessages(split.messages),
        ...(split.instructions !== undefined ? { instructions: split.instructions } : {}),
        ...(sdkTools !== undefined ? { tools: sdkTools } : {}),
        abortSignal: AbortSignal.timeout(AI_GENERATION_TIMEOUT_MS),
      })
      return {
        textStream: result.textStream,
        usage: result.usage.then(toTokenUsage),
        // The SDK exposes the collected calls as a completion promise
        // like `usage`; normalize both shapes (array or promise) here.
        toolCalls: Promise.resolve(result.toolCalls).then((calls) => toToolCalls(calls)),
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
