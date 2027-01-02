import logger from '@adonisjs/core/services/logger'
import AiGateway, {
  aiProviderServes,
  knownVoices,
  decryptAiProviderKey,
  resolveAiProviderHost,
  type AiCallOutcome,
  type AiEmbedInput,
  type AiByokOverride,
  type AiEmbedResult,
  type AiExhaustionAlert,
  type AiGenerateTextInput,
  type AiSpeakInput,
  type AiSpeakResult,
  type AiTranscribeInput,
  type AiTranscribeResult,
  type AiGenerateTextResult,
  type AiListProviderModelsInput,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiGatewayMessage,
  type AiTokenUsage,
  type AiToolCall,
  type AiByokResolver,
  type ThinkingLevel,
  type RealtimeVoiceInput,
  type RealtimeVoiceOutcome,
  type RealtimeVoiceSession,
} from '#contracts/ai_gateway'
import type AiRouting from '#contracts/ai_routing'
import type { ResolvedAiCandidate } from '#contracts/ai_routing'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import UsageRefusedException from '#exceptions/extensions/usage_refused_exception'
import type UsageLifecycle from '#contracts/extensions/usage_lifecycle'
import type { UsageOperation } from '#contracts/extensions/usage_gate'
import type ProviderPolicy from '#contracts/extensions/provider_policy'
import type { CredentialSource } from '#contracts/extensions/provider_policy'
import AllowAllUsageGate from '#integrations/extensions/defaults/allow_all_usage_gate'
import GatewayUsageRecorder from '#integrations/extensions/defaults/gateway_usage_recorder'
import DelegatingUsageLifecycle from '#integrations/extensions/defaults/delegating_usage_lifecycle'
import InstanceProviderPolicy from '#integrations/extensions/defaults/instance_provider_policy'
import type UsageRecordRepository from '#repositories/ai/usage_record_repository'
import type AiProvider from '#models/ai_provider'
import type { AiCapability } from '#models/ai_model'
import type { UsageKind } from '#models/usage_record'
import { computeProviderCostUsd } from '#integrations/ai/provider_cost'
import {
  createAiSdkCaller,
  UnsupportedAiSdkProviderError,
  type AiSdkCaller,
  type AiSdkCallerFactory,
  type AiSdkStreamHandle,
} from '#integrations/ai/sdk_caller'

export type AiExhaustionAlertHandler = (alert: AiExhaustionAlert) => Promise<void>

interface AttemptContext {
  userId: string
  taskId: string | null
  kind: UsageKind
  capability: string
  byok?: AiByokOverride
}

interface UsableCandidate extends ResolvedAiCandidate {
  apiKey: string
  viaByok: boolean
  /** The admin's voice, when this model can speak with it. */
  voice?: string
}

/** The user's voice if the model is known to have it, then the admin's (T308 LVC-12). */
function voiceOf(candidate: UsableCandidate, wanted?: string | null): string | undefined {
  return wanted && knownVoices(candidate.model).includes(wanted) ? wanted : candidate.voice
}

function providerStatusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined
  }
  if ('statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode
  }
  if ('status' in error && typeof error.status === 'number') {
    return error.status
  }
  return undefined
}

function providerIsRetryable(error: unknown): boolean | undefined {
  if (typeof error === 'object' && error !== null && 'isRetryable' in error) {
    return Boolean(error.isRetryable)
  }
  return undefined
}

/** Node/undici network failure codes: the request never reached a model. */
const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EPIPE',
])

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined
  }
  if ('code' in error && typeof error.code === 'string') {
    return error.code
  }
  if ('cause' in error) {
    return errorCode(error.cause)
  }
  return undefined
}

function errorName(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.name
  }
  return undefined
}

/**
 * Fallback classification (AIM-07, aligned with AI SDK v7): retryable iff
 * the SDK flags `isRetryable`, or the status is 408/409/429/5xx, or it is
 * a network failure (known code, checked on the error and its cause).
 * Everything else — other 4xx, and status-less configuration errors such
 * as InvalidPromptError/NoSuchModelError/TypeErrors — is non-retryable
 * and surfaces immediately: another model would fail the same way, so we
 * neither burn fallback attempts nor raise the exhaustion alert. Only
 * codes/names are ever inspected, never error bodies or messages.
 */
function isRetryableAiError(error: unknown): boolean {
  if (providerIsRetryable(error) === true) {
    return true
  }
  const status = providerStatusCode(error)
  if (status !== undefined) {
    return status === 408 || status === 409 || status === 429 || status >= 500
  }
  const code = errorCode(error)
  if (code !== undefined && NETWORK_ERROR_CODES.has(code)) {
    return true
  }
  return false
}

/** The provider read the request and did not accept something in it. */
function refusesRequest(error: unknown): boolean {
  const status = providerStatusCode(error)
  return status === 400 || status === 422
}

const levelKey = ({ model }: UsableCandidate, level: ThinkingLevel) => `${model.id}:${level}`

const ZERO_USAGE: AiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }

/**
 * The AiGateway implementation over the Vercel AI SDK (T300 AI-01..06):
 * catalog-driven resolution, same-price-tier fallback, per-attempt usage
 * ledger rows (AI-03) and BYOK override for a single call (AI-05).
 * Every metered dispatch is admitted through the usage lifecycle
 * before it leaves (EXT-15) and completed exactly once after its
 * attempt, carrying the ledger row it appended; a refusal dispatches
 * nothing. Nothing outside this integration talks to a model vendor.
 */
export default class AiSdkGateway extends AiGateway {
  /** Levels a model refused, so its next answers don't ask twice. */
  #refusedLevels = new Set<string>()

  constructor(
    private routing: AiRouting,
    private usageRepository: UsageRecordRepository,
    private callerFactory: AiSdkCallerFactory = createAiSdkCaller,
    private onExhausted: AiExhaustionAlertHandler | null = null,
    private byokResolver: AiByokResolver | null = null,
    lifecycle: UsageLifecycle | null = null,
    providerPolicy: ProviderPolicy | null = null
  ) {
    super()
    // Direct constructions (tests, tools) keep the standalone default:
    // allow every attempt and record completions nowhere new, because
    // the ledger rows below remain the record (EXT-02, EXT-15).
    this.lifecycle =
      lifecycle ?? new DelegatingUsageLifecycle(new AllowAllUsageGate(), new GatewayUsageRecorder())
    // EXT-16: direct constructions keep the standalone policy (user
    // credential preferred, instance key otherwise, no extra response
    // instructions), so existing behaviour is unchanged.
    this.providerPolicy = providerPolicy ?? new InstanceProviderPolicy()
  }

  private readonly lifecycle: UsageLifecycle
  private readonly providerPolicy: ProviderPolicy

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    const ctx = this.#context(input)
    const messages = await this.#withResponsePolicy(ctx, input.messages)
    const pool = await this.#resolvePool(ctx)

    let attemptIndex = 0
    for (const candidate of pool) {
      const caller = this.#callerFor(candidate)
      if (!caller) {
        continue
      }
      const attemptId = await this.#admit(ctx, candidate)
      const startedAt = performance.now()
      try {
        const result = await caller.generateText({
          modelKey: candidate.model.modelKey,
          messages,
          tools: input.tools,
          sessionId: input.sessionId ?? input.taskId ?? undefined,
        })
        const recorded = await this.#recordSuccess(candidate, ctx, result.usage, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'succeeded',
          result.usage,
          recorded
        )
        return { text: result.text, toolCalls: result.toolCalls, ...recorded.outcome }
      } catch (error) {
        const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'failed',
          ZERO_USAGE,
          ledger,
          error
        )
        attemptIndex += 1
        if (!isRetryableAiError(error)) {
          throw new AiRequestRejectedException(providerStatusCode(error))
        }
      }
    }

    await this.#alertExhausted(ctx)
    throw new AiUnavailableException()
  }

  async streamText(input: AiStreamTextInput): Promise<AiStreamTextResult> {
    const ctx = this.#context(input)
    const pool = await this.#resolvePool(ctx)

    const usageResolver = Promise.withResolvers<AiCallOutcome>()
    // Consumers may read only the stream; keep a rejection from surfacing
    // as unhandled when nobody awaits `usage`. Awaiting it still rejects.
    usageResolver.promise.catch(() => {})
    const toolCallsResolver = Promise.withResolvers<readonly AiToolCall[]>()
    toolCallsResolver.promise.catch(() => {})

    return {
      textStream: this.#stream(pool, ctx, input, usageResolver, toolCallsResolver),
      usage: usageResolver.promise,
      toolCalls: toolCallsResolver.promise,
    }
  }

  async embed(input: AiEmbedInput): Promise<AiEmbedResult> {
    const ctx: AttemptContext = {
      userId: input.userId,
      taskId: input.taskId ?? null,
      kind: 'embedding',
      capability: 'embedding',
      byok: input.byok,
    }
    const pool = await this.#resolvePool(ctx)

    let attemptIndex = 0
    for (const candidate of pool) {
      const caller = this.#callerFor(candidate)
      if (!caller) {
        continue
      }
      const attemptId = await this.#admit(ctx, candidate)
      const startedAt = performance.now()
      let dimsMismatch = false
      try {
        const result = await caller.embed({
          modelKey: candidate.model.modelKey,
          texts: input.texts,
          dimensions: candidate.model.embeddingDims,
        })
        // R6: a wrong-width embedding would poison the vector store, so a
        // dimension mismatch is a non-retryable config error. The attempt
        // is recorded as a zero-token failure row (same convention as
        // provider failures) and never as a successful usage row.
        if (
          candidate.model.embeddingDims > 0 &&
          result.embeddings.some((embedding) => embedding.length !== candidate.model.embeddingDims)
        ) {
          dimsMismatch = true
          const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
          await this.#finish(
            attemptId,
            candidate,
            ctx,
            attemptIndex,
            startedAt,
            'failed',
            ZERO_USAGE,
            ledger
          )
          throw new AiRequestRejectedException()
        }
        const usage: AiTokenUsage = {
          inputTokens: result.tokens,
          outputTokens: 0,
          cachedTokens: 0,
        }
        const recorded = await this.#recordSuccess(candidate, ctx, usage, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'succeeded',
          usage,
          recorded
        )
        return {
          embeddings: result.embeddings,
          embeddingDims: candidate.model.embeddingDims,
          ...recorded.outcome,
        }
      } catch (error) {
        if (dimsMismatch) {
          // Already recorded above; surface without a second failure row.
          throw error
        }
        const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'failed',
          ZERO_USAGE,
          ledger,
          error
        )
        attemptIndex += 1
        if (!isRetryableAiError(error)) {
          throw new AiRequestRejectedException(providerStatusCode(error))
        }
      }
    }

    await this.#alertExhausted(ctx)
    throw new AiUnavailableException()
  }

  async transcribe(input: AiTranscribeInput): Promise<AiTranscribeResult> {
    const { value, outcome } = await this.#firstToServe(
      input,
      'transcribe',
      { usage: ZERO_USAGE, seconds: input.seconds },
      ({ model }, caller) =>
        caller.transcribe?.({
          modelKey: model.modelKey,
          audio: input.audio,
          language: input.language,
        })
    )
    return { text: value.trim(), ...outcome }
  }

  async speak(input: AiSpeakInput): Promise<AiSpeakResult> {
    // Reading aloud is priced by the characters read, and the answer says
    // nothing about its length, so the characters stand for input tokens.
    const { value, outcome } = await this.#firstToServe(
      input,
      'speech',
      { usage: { ...ZERO_USAGE, inputTokens: input.text.length }, seconds: null },
      (candidate, caller) =>
        caller.speak?.({
          modelKey: candidate.model.modelKey,
          text: input.text,
          voice: voiceOf(candidate, input.voice),
          directions: input.directions,
        })
    )
    return { ...value, ...outcome }
  }

  async openRealtimeVoice(input: RealtimeVoiceInput): Promise<RealtimeVoiceSession> {
    const ctx: AttemptContext = {
      userId: input.userId,
      taskId: null,
      kind: 'realtime',
      capability: 'realtime',
    }
    const pool = await this.#resolvePool(ctx)

    let attemptIndex = 0
    for (const candidate of pool) {
      const caller = this.#callerFor(candidate)
      if (!caller?.openRealtime) {
        continue
      }
      const attemptId = await this.#admit(ctx, candidate)
      const startedAt = performance.now()
      try {
        const session = await caller.openRealtime({
          modelKey: candidate.model.modelKey,
          instructions: input.instructions,
          tools: input.tools,
          voice: voiceOf(candidate, input.voice),
          onEvent: input.onEvent,
        })
        if (!session) {
          await this.#finish(
            attemptId,
            candidate,
            ctx,
            attemptIndex,
            startedAt,
            'failed',
            ZERO_USAGE,
            { ledgerAppendFailed: false }
          )
          continue
        }
        const openedAt = startedAt
        const servedBy = attemptIndex
        const outcome = session.ended.then(
          async ({ usage, dropped }): Promise<RealtimeVoiceOutcome> => {
            const seconds = (performance.now() - openedAt) / 1000
            const recorded = await this.#recordSuccess(candidate, ctx, usage, servedBy, seconds)
            await this.#finish(
              attemptId,
              candidate,
              ctx,
              servedBy,
              openedAt,
              'succeeded',
              usage,
              recorded,
              undefined,
              seconds
            )
            return {
              ...recorded.outcome,
              seconds,
              dropped,
            }
          }
        )
        return {
          writesUserText: session.writesUserText,
          sendAudio: (audio) => session.sendAudio(audio),
          answerTool: (callId, name, output) => session.answerTool(callId, name, output),
          stopAnswer: () => session.stopAnswer(),
          close: () => session.close(),
          outcome,
        }
      } catch (error) {
        // A refused WebSocket carries no status to tell a bad request from a
        // provider that is down, so the fallback is always tried (AI-04).
        const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'failed',
          ZERO_USAGE,
          ledger,
          error
        )
        attemptIndex += 1
      }
    }

    await this.#alertExhausted(ctx)
    throw new AiUnavailableException()
  }

  /** Runs one call on the first model that answers, and records every attempt. */
  async #firstToServe<T>(
    input: { userId: string; taskId?: string | null },
    kind: 'transcribe' | 'speech',
    used: { usage: AiTokenUsage; seconds: number | null },
    call: (candidate: UsableCandidate, caller: AiSdkCaller) => Promise<T> | undefined
  ): Promise<{ value: T; outcome: AiCallOutcome }> {
    const ctx: AttemptContext = {
      userId: input.userId,
      taskId: input.taskId ?? null,
      kind,
      capability: kind,
    }
    const pool = await this.#resolvePool(ctx)

    let attemptIndex = 0
    for (const candidate of pool) {
      const caller = this.#callerFor(candidate)
      const serves = kind === 'transcribe' ? caller?.transcribe : caller?.speak
      if (!caller || !serves) {
        continue
      }
      const attemptId = await this.#admit(ctx, candidate)
      const startedAt = performance.now()
      let value: T
      try {
        value = await call(candidate, caller)!
      } catch (error) {
        const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
        await this.#finish(
          attemptId,
          candidate,
          ctx,
          attemptIndex,
          startedAt,
          'failed',
          ZERO_USAGE,
          ledger,
          error
        )
        attemptIndex += 1
        if (!isRetryableAiError(error)) {
          throw new AiRequestRejectedException(providerStatusCode(error))
        }
        continue
      }
      const recorded = await this.#recordSuccess(
        candidate,
        ctx,
        used.usage,
        attemptIndex,
        used.seconds
      )
      await this.#finish(
        attemptId,
        candidate,
        ctx,
        attemptIndex,
        startedAt,
        'succeeded',
        used.usage,
        recorded,
        undefined,
        used.seconds
      )
      return { value, outcome: recorded.outcome }
    }

    await this.#alertExhausted(ctx)
    throw new AiUnavailableException()
  }

  async listProviderModelIds(input: AiListProviderModelsInput): Promise<string[]> {
    const caller = this.callerFactory(
      {
        sdkProvider: input.sdkProvider,
        baseUrl: input.baseUrl ?? null,
        preset: input.preset ?? null,
      },
      input.apiKey
    )
    return caller.listModelIds()
  }

  async listProviderModels(input: AiListProviderModelsInput) {
    const caller = this.callerFactory(
      {
        sdkProvider: input.sdkProvider,
        baseUrl: input.baseUrl ?? null,
        preset: input.preset ?? null,
      },
      input.apiKey
    )
    if (caller.listModels) {
      return caller.listModels()
    }
    const ids = await caller.listModelIds()
    return ids.map((id) => ({ id }))
  }

  async *#stream(
    pool: UsableCandidate[],
    ctx: AttemptContext,
    input: AiStreamTextInput,
    usageResolver: PromiseWithResolvers<AiCallOutcome>,
    toolCallsResolver: PromiseWithResolvers<readonly AiToolCall[]>
  ): AsyncGenerator<string> {
    const messages = await this.#withResponsePolicy(ctx, input.messages)
    let attemptIndex = 0
    for (const candidate of pool) {
      const caller = this.#callerFor(candidate)
      if (!caller) {
        continue
      }

      for (const thinking of this.#levelsFor(candidate, input.thinking)) {
        // Whether any chunk already reached the consumer: once streaming
        // has started, restarting on another model would duplicate text, so
        // a late failure can only fail the stream honestly.
        let started = false
        let handle: AiSdkStreamHandle | undefined
        let attemptId = ''
        const startedAt = performance.now()
        let finished = false
        const finish = async (
          outcome: 'succeeded' | 'failed',
          usage: AiTokenUsage,
          ledger: { usageRecordId?: string; ledgerAppendFailed: boolean; outcome?: AiCallOutcome },
          error?: unknown
        ) => {
          if (finished || !attemptId) {
            return
          }
          finished = true
          await this.#finish(
            attemptId,
            candidate,
            ctx,
            attemptIndex,
            startedAt,
            outcome,
            usage,
            ledger,
            error
          )
        }
        try {
          attemptId = await this.#admit(ctx, candidate)
          handle = caller.streamText({
            modelKey: candidate.model.modelKey,
            messages,
            tools: input.tools,
            sessionId: input.sessionId ?? input.taskId ?? undefined,
            thinking,
            onThinking: input.onThinking,
          })
          const iterator = handle.textStream[Symbol.asyncIterator]()

          for (;;) {
            const next = await iterator.next()
            if (next.done) {
              break
            }
            started = true
            yield next.value
          }

          const streamUsage = await Promise.resolve(handle.usage).catch(() => ZERO_USAGE)
          const recorded = await this.#recordSuccess(candidate, ctx, streamUsage, attemptIndex)
          await finish('succeeded', streamUsage, recorded)
          usageResolver.resolve(recorded.outcome)
          // A failed tool-call collection on an otherwise successful
          // stream reads as "no calls" rather than masking the reply.
          toolCallsResolver.resolve(
            await Promise.resolve(handle.toolCalls).catch(() => [] as AiToolCall[])
          )
          return
        } catch (error) {
          if (error instanceof UsageRefusedException) {
            // Refused before dispatch: settle the handed-out promises with
            // the same refusal instead of leaving their awaiters hanging.
            usageResolver.reject(error)
            toolCallsResolver.reject(error)
            throw error
          }
          // R7a: the SDK usage promise rejects when the stream errors; always
          // observe it so no unhandled rejection can escape the generator.
          if (handle) {
            await Promise.resolve(handle.usage).catch(() => {})
            await Promise.resolve(handle.toolCalls).catch(() => {})
          }
          if (thinking && !started && refusesRequest(error)) {
            // With a tool's result in it the request may be refused for another reason.
            if (!messages.some(({ role }) => role === 'tool')) {
              this.#refusedLevels.add(levelKey(candidate, thinking))
            }
            await finish('failed', ZERO_USAGE, { ledgerAppendFailed: false }, error)
            continue
          }
          const ledger = await this.#recordAttempt(candidate, ctx, ZERO_USAGE, attemptIndex)
          await finish('failed', ZERO_USAGE, ledger, error)
          attemptIndex += 1
          if (!isRetryableAiError(error)) {
            const rejected = new AiRequestRejectedException(providerStatusCode(error))
            usageResolver.reject(rejected)
            toolCallsResolver.reject(rejected)
            throw rejected
          }
          if (started) {
            const unavailable = new AiUnavailableException()
            usageResolver.reject(unavailable)
            toolCallsResolver.reject(unavailable)
            throw unavailable
          }
          break
        }
      }
    }

    await this.#alertExhausted(ctx)
    const unavailable = new AiUnavailableException()
    usageResolver.reject(unavailable)
    toolCallsResolver.reject(unavailable)
    throw unavailable
  }

  /** What to ask of a model, in order: the level, a lower one, then nothing (AI-09). */
  #levelsFor(
    candidate: UsableCandidate,
    level: ThinkingLevel | undefined
  ): (ThinkingLevel | undefined)[] {
    if (!level || !candidate.model.capabilities.includes('reasoning')) {
      return [undefined]
    }
    const levels: ThinkingLevel[] = level === 'max' ? ['max', 'high'] : [level]
    return [
      ...levels.filter((each) => !this.#refusedLevels.has(levelKey(candidate, each))),
      undefined,
    ]
  }

  #context(input: AiGenerateTextInput): AttemptContext {
    const capability = input.capability ?? 'chat'
    return {
      userId: input.userId,
      taskId: input.taskId ?? null,
      // The ledger kind follows the capability actually served (R5);
      // embedding never arrives here (embed sets its kind directly).
      kind: capability === 'vision' ? 'vision' : 'chat',
      capability,
      byok: input.byok,
    }
  }

  /**
   * Same-tier attempt pool (AIM-07): resolution order is price tier
   * ascending, then priority descending; only candidates in the primary
   * (first usable) candidate's tier may be attempted. Candidates without
   * a usable key (no BYOK override bound to their provider and no stored
   * provider key, or an undecryptable stored key) are skipped.
   *
   * Q2 (intended semantics): candidates are usable-filtered BEFORE tier
   * ordering, so when the cheapest tier has no usable candidate the next
   * tier becomes primary — that is promotion by resolution, not fallback.
   * Exhaustion of whichever tier becomes primary alerts the admins.
   */
  async #resolvePool(ctx: AttemptContext): Promise<UsableCandidate[]> {
    const { chosen, automatic, voice } = await this.routing.candidates(
      ctx.capability as AiCapability
    )
    // K041: BYOK resolution is cached per call/provider — a secret is
    // decrypted at most once per gateway call and never beyond it.
    const byokCache = new Map<string, Promise<string | null>>()
    // EXT-16: permitted credential origins are cached per call/provider
    // and checked before primary and fallback selection, so a retry
    // keeps the same allowed origin.
    const sourceCache = new Map<string, Promise<readonly CredentialSource[]>>()
    // AIM-11: the admin's choice answers alone while one of its models is usable.
    let usable = await this.#usableOf(chosen, ctx, byokCache, sourceCache)
    if (usable.length === 0) {
      usable = await this.#usableOf(automatic, ctx, byokCache, sourceCache)
    }

    if (usable.length === 0) {
      await this.#alertExhausted(ctx)
      throw new AiUnavailableException()
    }

    const primaryTier = usable[0].model.priceTier
    return usable.flatMap((candidate) => {
      if (candidate.model.priceTier !== primaryTier) {
        return []
      }
      // A fallback may not know the main model's voice, and speaks with its own.
      const voices = knownVoices(candidate.model)
      const speaks = voice && (voices.length === 0 || voices.includes(voice))
      return [speaks ? { ...candidate, voice } : candidate]
    })
  }

  async #usableOf(
    candidates: readonly ResolvedAiCandidate[],
    ctx: AttemptContext,
    byokCache: Map<string, Promise<string | null>>,
    sourceCache: Map<string, Promise<readonly CredentialSource[]>>
  ): Promise<UsableCandidate[]> {
    const usable: UsableCandidate[] = []
    for (const candidate of candidates) {
      // R7b: a provider the real caller can't reach for this capability is
      // skipped (e.g. Anthropic embeddings) instead of failing at call time.
      if (!aiProviderServes(ctx.capability, candidate.provider)) {
        continue
      }
      const apiKey = await this.#apiKeyFor(candidate.provider, ctx, byokCache, sourceCache)
      if (apiKey) {
        usable.push({ ...candidate, apiKey: apiKey.key, viaByok: apiKey.viaByok })
      }
    }
    return usable
  }

  /**
   * EXT-16: the origins permitted for this provider on this call, asked
   * of policy once per provider per call. A policy failure permits no
   * origin (fail closed): a missing or rejected user credential must
   * never silently widen to the instance credential. Only ids/codes are
   * ever logged — never key material or error payloads (P009, T600).
   */
  #permittedSources(
    provider: AiProvider,
    ctx: AttemptContext,
    sourceCache: Map<string, Promise<readonly CredentialSource[]>>
  ): Promise<readonly CredentialSource[]> {
    let pending = sourceCache.get(provider.id)
    if (!pending) {
      pending = this.providerPolicy
        .permittedSources({
          actor: { userId: ctx.userId, via: 'job' },
          providerId: provider.id,
          capability: ctx.capability,
          explicitUserKey: ctx.byok !== undefined,
        })
        .then((decision) => decision.sources)
        .catch((error: unknown) => {
          logger
            .use('app')
            .warn(
              { providerId: provider.id, errName: errorName(error) },
              'AI provider policy source check failed; no origin permitted'
            )
          return [] as readonly CredentialSource[]
        })
      sourceCache.set(provider.id, pending)
    }
    return pending
  }

  /**
   * EXT-16: prepend the configured response instructions (if any) as one
   * system message for this text call. A policy failure adds nothing and
   * never masks the call; the standalone default adds nothing at all.
   */
  async #withResponsePolicy(
    ctx: AttemptContext,
    messages: readonly AiGatewayMessage[]
  ): Promise<AiGatewayMessage[]> {
    let instructions: readonly string[]
    try {
      const policy = await this.providerPolicy.responsePolicy({
        actor: { userId: ctx.userId, via: 'job' },
        capability: ctx.capability,
      })
      instructions = policy.instructions
    } catch (error) {
      logger
        .use('app')
        .warn(
          { userId: ctx.userId, errName: errorName(error) },
          'AI provider response policy failed; continuing without added instructions'
        )
      return [...messages]
    }
    const text = instructions
      .map((each) => each.trim())
      .filter(Boolean)
      .join('\n\n')
    if (!text) {
      return [...messages]
    }
    return [{ role: 'system', content: text }, ...messages]
  }

  async #apiKeyFor(
    provider: AiProvider,
    ctx: AttemptContext,
    byokCache: Map<string, Promise<string | null>>,
    sourceCache: Map<string, Promise<readonly CredentialSource[]>>
  ): Promise<{ key: string; viaByok: boolean } | null> {
    // EXT-16: permitted origins gate every key below, before selection.
    // The user credential resolves only for the call's own actor
    // (ctx.userId, AI-05) and only when the user origin is permitted;
    // the instance key applies only when that origin is permitted, so
    // under a user-only decision a missing, rejected or expired user
    // key never falls back to instance funds — on primary or fallback.
    const sources = await this.#permittedSources(provider, ctx, sourceCache)
    const userAllowed = sources.includes('user')
    const instanceAllowed = sources.includes('instance')
    if (!userAllowed && !instanceAllowed) {
      return null
    }
    // R2: the BYOK override is bound to one provider — it applies only to
    // that provider's candidates; everyone else uses their stored key.
    // An explicit override (K037 contract) always wins over stored
    // BYOK secrets (K041).
    if (userAllowed && ctx.byok && ctx.byok.providerId === provider.id) {
      return { key: ctx.byok.apiKey, viaByok: true }
    }
    if (userAllowed) {
      const resolved = await this.#resolveStoredByok(provider, ctx, byokCache)
      if (resolved) {
        return { key: resolved, viaByok: true }
      }
    }
    if (!instanceAllowed || !provider.apiKeyEncrypted) {
      return null
    }
    try {
      return { key: decryptAiProviderKey(provider.apiKeyEncrypted), viaByok: false }
    } catch {
      logger.use('app').warn({ providerId: provider.id }, 'AI provider key could not be decrypted')
      return null
    }
  }

  /**
   * K041: the user's stored BYOK secret for this provider, resolved
   * through the injected resolver only when the provider has a known
   * API host to bind against (SCR-04). Resolver failures read as "no
   * usable secret" (instance key applies) and are logged keyed by
   * provider id only — never the key or the error payload.
   */
  async #resolveStoredByok(
    provider: AiProvider,
    ctx: AttemptContext,
    byokCache: Map<string, Promise<string | null>>
  ): Promise<string | null> {
    if (!this.byokResolver) {
      return null
    }
    const providerHost = resolveAiProviderHost({
      sdkProvider: provider.sdkProvider,
      baseUrl: provider.baseUrl,
      preset: provider.preset,
    })
    if (!providerHost) {
      return null
    }
    let pending = byokCache.get(provider.id)
    if (!pending) {
      const resolver = this.byokResolver
      pending = resolver({
        userId: ctx.userId,
        providerId: provider.id,
        providerHost,
      }).catch((error: unknown) => {
        logger
          .use('app')
          .warn(
            { providerId: provider.id, errName: errorName(error) },
            'AI BYOK secret resolution failed'
          )
        return null
      })
      byokCache.set(provider.id, pending)
    }
    return pending
  }

  #callerFor(candidate: UsableCandidate): AiSdkCaller | null {
    try {
      return this.callerFactory(
        {
          sdkProvider: candidate.provider.sdkProvider,
          baseUrl: candidate.provider.baseUrl,
          preset: candidate.provider.preset,
        },
        candidate.apiKey
      )
    } catch (error) {
      if (error instanceof UnsupportedAiSdkProviderError) {
        return null
      }
      throw error
    }
  }

  async #recordSuccess(
    candidate: UsableCandidate,
    ctx: AttemptContext,
    usage: AiTokenUsage,
    attemptIndex: number,
    audioSeconds: number | null = null
  ): Promise<{ outcome: AiCallOutcome; usageRecordId?: string; ledgerAppendFailed: boolean }> {
    const providerCostUsd = computeProviderCostUsd(candidate.model, usage, audioSeconds ?? 0)
    const ledger = await this.#recordAttempt(
      candidate,
      ctx,
      usage,
      attemptIndex,
      providerCostUsd,
      audioSeconds
    )
    return {
      ...ledger,
      outcome: {
        ...usage,
        modelId: candidate.model.id,
        providerId: candidate.provider.id,
        providerCostUsd,
        viaByok: candidate.viaByok,
        fallbackUsed: attemptIndex > 0,
      },
    }
  }

  /** Admits one provider attempt before dispatch (EXT-15); refusal dispatches nothing. */
  async #admit(ctx: AttemptContext, candidate: UsableCandidate): Promise<string> {
    const admission = await this.lifecycle.before({
      actor: { userId: ctx.userId, via: 'job' },
      operation: this.#operationFor(ctx),
      source: ctx.capability,
      taskId: ctx.taskId,
      providerId: candidate.provider.id,
      modelId: candidate.model.id,
    })
    if (!admission.allowed) {
      throw new UsageRefusedException(admission.reasonCode)
    }
    return admission.attemptId
  }

  #operationFor(ctx: AttemptContext): UsageOperation {
    return ctx.kind === 'realtime' || ctx.kind === 'transcribe' || ctx.kind === 'speech'
      ? 'voice'
      : 'ai'
  }

  /**
   * The single completion signal for an admitted attempt (EXT-15).
   * A lifecycle failure never masks the provider result or the typed
   * error about to surface; only codes/names are ever logged.
   */
  async #finish(
    attemptId: string,
    candidate: UsableCandidate,
    ctx: AttemptContext,
    attemptIndex: number,
    startedAt: number,
    outcome: 'succeeded' | 'failed',
    usage: AiTokenUsage,
    ledger: { usageRecordId?: string; ledgerAppendFailed: boolean; outcome?: AiCallOutcome },
    error?: unknown,
    audioSeconds?: number | null
  ): Promise<void> {
    try {
      await this.lifecycle.after({
        attemptId,
        actor: { userId: ctx.userId, via: 'job' },
        operation: this.#operationFor(ctx),
        source: ctx.capability,
        taskId: ctx.taskId,
        outcome,
        providerId: candidate.provider.id,
        modelId: candidate.model.id,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        providerCostUsd: ledger.outcome?.providerCostUsd ?? 0,
        durationMs: performance.now() - startedAt,
        audioSeconds: audioSeconds ?? null,
        viaByok: candidate.viaByok,
        fallbackUsed: attemptIndex > 0,
        usageRecordId: ledger.usageRecordId,
        ledgerAppendFailed: ledger.ledgerAppendFailed,
        errorCode: error === undefined ? undefined : errorCode(error),
        errorName: error === undefined ? undefined : errorName(error),
      })
    } catch (finishError) {
      logger.use('app').warn(
        {
          userId: ctx.userId,
          modelId: candidate.model.id,
          errName: errorName(finishError),
          errCode: errorCode(finishError),
        },
        'AI usage lifecycle completion failed'
      )
    }
  }

  async #recordAttempt(
    candidate: UsableCandidate,
    ctx: AttemptContext,
    usage: AiTokenUsage,
    attemptIndex: number,
    providerCostUsd = 0,
    audioSeconds: number | null = null
  ): Promise<{ usageRecordId?: string; ledgerAppendFailed: boolean }> {
    try {
      const row = await this.usageRepository.append({
        userId: ctx.userId,
        taskId: ctx.taskId,
        modelId: candidate.model.id,
        kind: ctx.kind,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        audioSeconds: audioSeconds === null ? null : audioSeconds.toFixed(3),
        providerCostUsd: providerCostUsd.toFixed(6),
        viaByok: candidate.viaByok,
        fallbackUsed: attemptIndex > 0,
      })
      return { usageRecordId: row.id, ledgerAppendFailed: false }
    } catch (error) {
      // A ledger write must never mask a completed provider call (or the
      // typed error about to surface). Only the error name and its
      // PG/driver code (R8) are logged — never the message or payload,
      // which can carry key material.
      logger.use('app').warn(
        {
          userId: ctx.userId,
          modelId: candidate.model.id,
          errName: errorName(error),
          errCode: errorCode(error),
        },
        'AI usage record failed'
      )
      return { ledgerAppendFailed: true }
    }
  }

  async #alertExhausted(ctx: AttemptContext): Promise<void> {
    if (!this.onExhausted) {
      return
    }
    try {
      await this.onExhausted({ userId: ctx.userId, capability: ctx.capability })
    } catch {
      // Alerting must never mask the AiUnavailable about to surface.
      logger.use('app').warn({ capability: ctx.capability }, 'AI exhaustion admin alert failed')
    }
  }
}
