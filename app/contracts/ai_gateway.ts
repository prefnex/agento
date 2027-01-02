import encryption from '@adonisjs/core/services/encryption'
import type { AiCapability } from '#models/ai_model'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'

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
export const AI_PROVIDER_PRESETS = ['pollinations', 'opencode', 'opencode_go'] as const
export type AiProviderPreset = (typeof AI_PROVIDER_PRESETS)[number]

export interface AiPresetEndpoint {
  chatBaseUrl: string
  modelsUrl: string
  host: string
  /** The header that names the conversation, where the provider asks for one. */
  sessionHeader?: string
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
  // The Go subscription has its own address: the one above bills the balance.
  opencode_go: {
    chatBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
    modelsUrl: 'https://opencode.ai/inference/go/openai/v1/models',
    host: 'opencode.ai',
    sessionHeader: 'x-opencode-session',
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
 * Whether we can reach a provider's models for one capability. The voice ones
 * go through `@ai-sdk/openai` and `@ai-sdk/google`; a realtime connection only
 * to the addresses we know (T308 LVC-10), never to one an admin typed.
 */
export function aiProviderServes(capability: string, provider: AiProviderDescriptor): boolean {
  switch (capability) {
    case 'embedding':
      return AI_SDK_EMBEDDING_SUPPORT[provider.sdkProvider] === true
    case 'transcribe':
    case 'speech':
      return provider.sdkProvider !== 'anthropic'
    case 'realtime':
      return (
        provider.sdkProvider === 'openai' ||
        provider.sdkProvider === 'google' ||
        provider.preset === 'pollinations'
      )
    default:
      return true
  }
}

/** Pollinations closes a realtime connection that asks for the user's words as text. */
export function realtimeWritesUserText(provider: { preset?: string | null }): boolean {
  return provider.preset !== 'pollinations'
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
  /** The conversation, for a provider that wants one id for all its calls; defaults to the task. */
  sessionId?: string
  /** Tools offered to the model on this call; omitted/empty = plain chat. */
  tools?: readonly AiToolDefinition[]
}

export interface AiGenerateTextResult extends AiCallOutcome {
  text: string
  /** Tool calls the model requested (empty for a plain text reply). */
  toolCalls: readonly AiToolCall[]
}

/** How hard a model thinks before it answers (P005 ACC-54), lowest first. */
export const THINKING_LEVELS = ['low', 'medium', 'high', 'max'] as const

export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

export interface AiStreamTextInput extends AiGenerateTextInput {
  /** Reaches only a model that reasons. One that refuses it answers without it (AI-09). */
  thinking?: ThinkingLevel
  /** The model's thinking as it comes, apart from its words. Not every model sends it. */
  onThinking?: (text: string) => void
}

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

export interface AiTranscribeInput {
  userId: string
  /** A whole audio file, such as WAV. In memory for this call only. */
  audio: Buffer
  /** The length of the sound, which is what the model charges for. */
  seconds: number
  /** ISO 639-1. Without it, short sentences are often heard as another language. */
  language?: string
  taskId?: string | null
}

export interface AiTranscribeResult extends AiCallOutcome {
  text: string
}

export interface AiSpeakInput {
  userId: string
  text: string
  /** The user's voice, when the model has it (T308 LVC-12). */
  voice?: string | null
  /** How to say it: dialect, pauses, mood (LVC-16). */
  directions?: string
  taskId?: string | null
}

export interface AiSpeakResult extends AiCallOutcome {
  audio: Buffer
  mimeType: string
}

/** The voices of OpenAI's live models, which providers do not always list. */
const OPENAI_LIVE_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'cedar',
  'coral',
  'echo',
  'marin',
  'sage',
  'shimmer',
  'verse',
]

/** The voices a model is known to have (T308 LVC-12). Empty when nobody says. */
export function knownVoices(model: {
  readonly modelKey: string
  readonly voices: readonly string[]
}): readonly string[] {
  if (model.voices.length > 0) {
    return model.voices
  }
  return /\bgpt-realtime\b/.test(model.modelKey) ? OPENAI_LIVE_VOICES : []
}

/** What happens in a live voice session, in the order it happens. */
export type RealtimeVoiceEvent =
  /** The assistant's voice: 16-bit mono PCM at `REALTIME_VOICE_SAMPLE_RATE`. */
  | { type: 'audio'; audio: Buffer }
  /** A whole piece of the assistant's voice in a file, to play after the ones before it. */
  | { type: 'clip'; audio: Buffer; mimeType: string }
  /** The user started speaking, so what is still playing must stop (LVC-05). */
  | { type: 'user-speaking' }
  | { type: 'user-silent' }
  /** What the user said. A later text with the same id replaces it. */
  | { type: 'user-text'; id: string; text: string }
  | { type: 'assistant-text'; text: string }
  | { type: 'tool-call'; call: AiToolCall }
  | { type: 'answer-done' }

/** The sample rate of the sound in both directions. */
export const REALTIME_VOICE_SAMPLE_RATE = 24_000

export interface RealtimeVoiceOutcome extends AiCallOutcome {
  /** How long the session was open (P005 ACC-43). */
  seconds: number
  /** True when the provider or the network ended it, and not our own `close`. */
  dropped: boolean
}

export interface RealtimeVoiceInput {
  userId: string
  /** The user's voice, when the model has it (T308 LVC-12). */
  voice?: string | null
  instructions: string
  tools?: readonly AiToolDefinition[]
  onEvent: (event: RealtimeVoiceEvent) => void
}

/**
 * One open conversation with a model that hears and speaks by itself
 * (T308 LVC-01). Nothing of the SDK or the provider crosses this contract.
 */
export interface RealtimeVoiceSession {
  /** False when the provider never sends `user-text`, so the caller writes it itself. */
  readonly writesUserText: boolean
  sendAudio(audio: Buffer): void
  answerTool(callId: string, name: string, output: unknown): void
  stopAnswer(): void
  close(): Promise<void>
  /** Resolves once, when the session is over and its usage is recorded. Never rejects. */
  readonly outcome: Promise<RealtimeVoiceOutcome>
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
  /** What the name alone says. The same set means the list told us nothing more. */
  guessedFromName?: AiCapability[]
  /** The voices it can speak with, when the provider lists them. */
  voices?: string[]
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
  /** Writes what a recording says, with the `transcribe` model (AIM-11). */
  async transcribe(_input: AiTranscribeInput): Promise<AiTranscribeResult> {
    throw new AiUnavailableException()
  }
  /** Says a text, with the `speech` model and the voice the admin chose (AIM-11). */
  async speak(_input: AiSpeakInput): Promise<AiSpeakResult> {
    throw new AiUnavailableException()
  }
  /** Opens a live voice session with the `realtime` model (T308 LVC-01). */
  async openRealtimeVoice(_input: RealtimeVoiceInput): Promise<RealtimeVoiceSession> {
    throw new AiUnavailableException()
  }
  /** Lists a provider's live model ids for the admin fetch-models sync (AIM-02). */
  abstract listProviderModelIds(input: AiListProviderModelsInput): Promise<string[]>
  /** Optional rich model listing with inferred capabilities (e.g. vision/embedding/audio). */
  async listProviderModels(input: AiListProviderModelsInput): Promise<AiListedModel[]> {
    const ids = await this.listProviderModelIds(input)
    return ids.map((id) => ({ id }))
  }
}
