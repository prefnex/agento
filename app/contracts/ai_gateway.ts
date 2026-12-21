import encryption from '@adonisjs/core/services/encryption'
import type { AiCapability } from '#models/ai_model'

/**
 * The single seam every model call goes through (AI-01, ARC-22): model
 * resolution, same-price-tier fallback and usage recording live behind
 * this contract in `app/integrations/ai`, the only place allowed to import
 * the AI SDK. Callers never learn a provider or model name (AIM-08) —
 * results carry ids only so the run loop can correlate usage rows.
 */

/** Purpose string for APP_KEY encryption of provider API keys (EML-10 precedent). */
export const AI_PROVIDER_KEY_PURPOSE = 'ai_providers.api_key'

/** Encrypts a provider API key for `ai_providers.api_key_encrypted`. */
export function encryptAiProviderKey(plaintextKey: string): Buffer {
  return Buffer.from(encryption.encrypt(plaintextKey, undefined, AI_PROVIDER_KEY_PURPOSE), 'utf8')
}

/** Decrypts a stored provider API key. The plaintext exists in memory only. */
export function decryptAiProviderKey(encrypted: Buffer): string {
  const plaintext = encryption.decrypt<string>(encrypted.toString('utf8'), AI_PROVIDER_KEY_PURPOSE)
  if (plaintext === null) {
    throw new Error('AI provider key could not be decrypted')
  }
  return plaintext
}

/**
 * One content part of a gateway message (K039 tool loop, T301): plain
 * text, an assistant tool call, or a tool result fed back to the model.
 * String content stays the common case; parts exist so the run loop can
 * hand tool calls/results to the next leg without leaving the contract.
 * Conversion to AI SDK message shapes happens only in integrations/ai.
 */
export type AiGatewayContentPart =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: Record<string, unknown> }
  | { type: 'tool-result'; toolCallId: string; toolName: string; output: unknown }
  /**
   * One image for a vision-capable model (K051, T300/FIL-03): base64
   * bytes + media type in memory for this call only — never persisted
   * or logged (SCR-05). Served only when the resolved candidate
   * carries the `vision` capability.
   */
  | { type: 'image'; data: string; mimeType: string }
  /**
   * One file for a vision-capable model (K051): a scanned PDF whose
   * pages cannot be rasterized in-process travels as a file part;
   * providers that accept PDF file parts read it directly.
   */
  | { type: 'file'; data: string; mimeType: string; filename?: string }

export interface AiGatewayMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | readonly AiGatewayContentPart[]
}

/**
 * A tool offered to the model for one call (K039): name, description and
 * the JSON Schema for its arguments (architecture §9 — the model sees
 * JSON Schema; VineJS validation of the returned arguments happens in
 * the run loop via the tool's own validator).
 */
export interface AiToolDefinition {
  name: string
  description: string
  parametersSchema: Record<string, unknown>
}

/** One tool call the model asked for on a leg (id is provider-assigned). */
export interface AiToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface AiTokenUsage {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
}

export interface AiCallOutcome extends AiTokenUsage {
  /** Catalog row id of the model that served the call (never a model name). */
  modelId: string
  providerId: string
  /** True provider cost in USD from the model's per-Mtok prices (AI-03). */
  providerCostUsd: number
  viaByok: boolean
  fallbackUsed: boolean
}

/**
 * BYOK override for one call (AI-05), bound to a single catalog provider:
 * `user_secrets.ai_provider_id` is the binding (database.md §6), so the
 * user's key only ever goes to the provider it belongs to. Wired from
 * `user_secrets` by K041's resolver; until then callers pass it directly.
 * The plaintext lives in memory for the call only — never persisted or
 * logged — and other providers' candidates keep using their stored keys.
 */
export interface AiByokOverride {
  providerId: string
  apiKey: string
}

/**
 * The REST API host each supported SDK provider serves from, keyed by
 * `ai_providers.sdk_provider`. Single source for both the SDK caller's
 * model-listing URLs and the BYOK host check (SCR-04): a user's BYOK
 * secret resolves only when its `allowed_host` equals its provider's
 * host here. Providers without an entry have no REST listing path and
 * no host-bound BYOK resolution.
 */
export const AI_PROVIDER_API_HOSTS: Record<string, string> = {
  openai: 'api.openai.com',
  anthropic: 'api.anthropic.com',
  google: 'generativelanguage.googleapis.com',
}

/** Built-in presets for `openai_compatible` providers (T300 AI-07). */
export const AI_PROVIDER_PRESETS = ['pollinations', 'opencode'] as const
export type AiProviderPreset = (typeof AI_PROVIDER_PRESETS)[number]

export interface AiPresetEndpoint {
  chatBaseUrl: string
  modelsUrl: string
  host: string
}

/**
 * Fixed endpoints for OpenAI-compatible presets (K081): preset hosts
 * come from code, never from an editable URL, so BYOK host binding
 * (SCR-04) holds for them just like the native SDK providers.
 */
export const PRESET_ENDPOINTS: Record<AiProviderPreset, AiPresetEndpoint> = {
  pollinations: {
    chatBaseUrl: 'https://gen.pollinations.ai/v1',
    modelsUrl: 'https://gen.pollinations.ai/v1/models',
    host: 'gen.pollinations.ai',
  },
  opencode: {
    chatBaseUrl: 'https://opencode.ai/inference/openai/v1',
    modelsUrl: 'https://opencode.ai/inference/v1/models',
    host: 'opencode.ai',
  },
}

/** Provider descriptor passed to the SDK caller factory (K081). */
export interface AiProviderDescriptor {
  sdkProvider: string
  baseUrl?: string | null
  preset?: string | null
}

/**
 * Single source of truth for BYOK host binding (SCR-04, K081-Q1):
 * native SDK kinds and built-in presets return their fixed host;
 * custom `openai_compatible` providers (no preset) return `null` so
 * user BYOK keys are never sent to an admin-typed URL.
 */
export function resolveAiProviderHost(provider: AiProviderDescriptor): string | null {
  if (provider.sdkProvider === 'openai_compatible') {
    if (provider.preset && provider.preset in PRESET_ENDPOINTS) {
      return PRESET_ENDPOINTS[provider.preset as AiProviderPreset].host
    }
    return null
  }
  return AI_PROVIDER_API_HOSTS[provider.sdkProvider] ?? null
}

/**
 * Which SDK providers can serve embeddings through the gateway (R7b):
 * Anthropic has no embeddings API, so embedding resolution skips its
 * candidates instead of failing at call time. Lives here beside the
 * other provider facts (K043-R3): the single eligibility source of
 * truth shared by the gateway pool, the catalog resolver, and the
 * system-health embedding check.
 */
export const AI_SDK_EMBEDDING_SUPPORT: Record<string, boolean> = {
  openai: true,
  anthropic: false,
  google: true,
  openai_compatible: true,
}

/**
 * Resolves a stored BYOK secret for one candidate provider (K041):
 * injected into the gateway so the integrations layer never imports
 * the secrets service. Returns the plaintext key in memory for this
 * call only, or null when no usable secret exists (wrong host,
 * expired, or none stored) so the instance provider key applies.
 */
export type AiByokResolver = (args: {
  userId: string
  providerId: string
  providerHost: string
}) => Promise<string | null>

export interface AiGenerateTextInput {
  userId: string
  /** Catalog capability to resolve; defaults to `chat`. */
  capability?: Extract<AiCapability, 'chat' | 'vision'>
  messages: AiGatewayMessage[]
  byok?: AiByokOverride
  /** Task correlation written to the usage row (K039 stamps the turn task). */
  taskId?: string | null
  /** Tools offered to the model on this call; omitted/empty = plain chat. */
  tools?: readonly AiToolDefinition[]
}

export interface AiGenerateTextResult extends AiCallOutcome {
  text: string
  /** Tool calls the model requested (empty for a plain text reply). */
  toolCalls: readonly AiToolCall[]
}

export interface AiStreamTextInput extends AiGenerateTextInput {}

export interface AiStreamTextResult {
  /** Text chunks; fallback still applies until the first chunk is yielded. */
  textStream: AsyncIterable<string>
  /**
   * Resolves with the final usage/outcome once the stream completes (and
   * the usage row is written); rejects with the same typed error the
   * stream raises on exhaustion or rejection.
   */
  usage: Promise<AiCallOutcome>
  /**
   * Resolves with the tool calls collected over the whole stream (empty
   * for a plain text reply); rejects with the same typed error as
   * `usage` when the stream fails.
   */
  toolCalls: Promise<readonly AiToolCall[]>
}

export interface AiEmbedInput {
  userId: string
  texts: string[]
  byok?: AiByokOverride
  taskId?: string | null
}

export interface AiEmbedResult extends AiCallOutcome {
  embeddings: number[][]
  /** Embedding width from the served model's catalog row. */
  embeddingDims: number
}

export interface AiListProviderModelsInput {
  sdkProvider: string
  /** Decrypted provider key, in memory for this call only. */
  apiKey: string
  baseUrl?: string | null
  preset?: string | null
}

/** One model discovered from a provider listing endpoint (AIM-02). */
export interface AiListedModel {
  id: string
  capabilities?: AiCapability[]
}

/** Information handed to the admin-alert hook on fallback exhaustion. */
export interface AiExhaustionAlert {
  userId: string
  capability: string
}

export default abstract class AiGateway {
  abstract generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult>
  abstract streamText(input: AiStreamTextInput): Promise<AiStreamTextResult>
  abstract embed(input: AiEmbedInput): Promise<AiEmbedResult>
  /** Lists a provider's live model ids for the admin fetch-models sync (AIM-02). */
  abstract listProviderModelIds(input: AiListProviderModelsInput): Promise<string[]>
  /** Optional rich model listing with inferred capabilities (e.g. vision/embedding/audio). */
  async listProviderModels(input: AiListProviderModelsInput): Promise<AiListedModel[]> {
    const ids = await this.listProviderModelIds(input)
    return ids.map((id) => ({ id }))
  }
}
