import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import type {
  AiGatewayContentPart,
  AiGatewayMessage,
  AiToolCall,
  AiToolDefinition,
  AiTokenUsage,
} from '#contracts/ai_gateway'
import AiGateway from '#contracts/ai_gateway'
import { isSensitiveTool, toolExecutionKind, type AssistantTool } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import type Message from '#models/message'
import type TaskStep from '#models/task_step'
import MessageRepository, {
  type MessageCursor,
} from '#repositories/conversations/message_repository'
import RunRepository, { type StepPatch } from '#repositories/conversations/run_repository'
import ConversationService from '#services/conversations/conversation_service'
import ConversationLockService, {
  type ConversationLockHandle,
} from '#services/conversations/conversation_lock_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import OutboundDeliveryService, {
  EmptyStreamError,
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import PersonalizationService, {
  type AssistantPresetRecord,
} from '#services/personalization/personalization_service'
import UserRecipientService from '#services/account/user_recipient_service'
import RunLimitSettingsService from '#services/settings/run_limit_settings_service'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import type { Actor } from '#services/actor'

export type RunTurnOutcome = 'completed' | 'parked' | 'failed' | 'noop' | 'lock_busy' | 'stale'

export interface RunTurnInput {
  userId: string
  conversationId: string
  triggerMessageId?: string | null
  /** Channel delivery identity; null for dashboard-side conversations. */
  identity: OutboundIdentity | null
}

const PENDING_LIMIT = 200
const CONTEXT_LIMIT = 100
/** Non-sensitive tool executions retry once on a thrown error (Q-03). */
const MAX_TOOL_ATTEMPTS = 2
const SECRET_KEY_PATTERN = /secret|token|password|passwd|api[_-]?key|authorization|credential/i

type LimitReason = 'steps' | 'tokens' | 'time'

class StaleTurnSignal extends Error {}

/** Internal: rolls back a fencing transaction whose step key lost (R6). */
class DuplicateKeySignal extends Error {}

/**
 * Cumulative-snapshot queue between the gateway stream and K036's
 * `streamReply`: the producer pushes each cumulative text, the
 * consumer (the Telegram edits) reads them in order.
 */
class SnapshotQueue implements AsyncIterable<string> {
  private values: string[] = []
  private waiters: Array<() => void> = []
  private finished = false

  push(value: string): void {
    this.values.push(value)
    this.flush()
  }

  finish(): void {
    this.finished = true
    this.flush()
  }

  private flush(): void {
    const waiters = this.waiters.splice(0)
    for (const wake of waiters) {
      wake()
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<string> {
    let index = 0
    for (;;) {
      while (index < this.values.length) {
        yield this.values[index++]
      }
      if (this.finished) {
        return
      }
      const { promise, resolve } = Promise.withResolvers<void>()
      this.waiters.push(resolve)
      await promise
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Credential-shaped VALUES inside free text (K039-R5), whatever key
 * they sit under: bearer tokens, `sk-…` provider keys, and
 * `key=value`/`key: value` assignments of credential-shaped names.
 * Order matters: bearer first, so `Authorization: Bearer <token>`
 * cannot leak the token past the assignment pattern.
 */
const BEARER_VALUE_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi
const SK_VALUE_PATTERN = /\bsk-[A-Za-z0-9_-]{4,}\b/g
const KV_VALUE_PATTERN =
  /\b(api[_-]?key|secret|token|password|passwd|authorization|credentials?)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi

function redactCredentialText(text: string): string {
  return text
    .replace(BEARER_VALUE_PATTERN, 'Bearer [redacted]')
    .replace(SK_VALUE_PATTERN, '[redacted]')
    .replace(KV_VALUE_PATTERN, '$1$2[redacted]')
}

/**
 * Deep-copies a value for step storage with credentials redacted
 * (K039 cross-cutting + R5): credential-shaped KEYS lose their whole
 * value, and credential-shaped string VALUES (bearer tokens, `sk-…`
 * keys, credential assignments) are scrubbed at any key. Heuristic
 * limit: free text whose secret matches no pattern can still pass —
 * tools must never return credentials in the first place (secrets
 * arrive only through K041 resolvers), so this is a safety net over
 * step jsonb, not a guarantee.
 */
function redactSecrets(value: unknown): Record<string, unknown> | null {
  if (!isPlainRecord(value) && !Array.isArray(value)) {
    return null
  }
  const walk = (entry: unknown): unknown => {
    if (Array.isArray(entry)) {
      return entry.map(walk)
    }
    if (isPlainRecord(entry)) {
      const out: Record<string, unknown> = {}
      for (const [key, val] of Object.entries(entry)) {
        out[key] = SECRET_KEY_PATTERN.test(key) ? '[redacted]' : walk(val)
      }
      return out
    }
    if (typeof entry === 'string') {
      return redactCredentialText(entry)
    }
    return entry
  }
  return walk(value) as Record<string, unknown>
}

/** JSON-normalizes a tool return value; the model only ever sees JSON. */
function toJsonValue(value: unknown): unknown {
  if (value === undefined) {
    return null
  }
  try {
    return JSON.parse(JSON.stringify(value)) as unknown
  } catch {
    return { value: String(value) }
  }
}

/** Error text stored on steps: credential-shaped values scrubbed (R5). */
function sanitizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unknown error'
  return redactCredentialText(message).slice(0, 500)
}

interface LegResult {
  text: string
  toolCalls: AiToolCall[]
  usage: AiTokenUsage | null
}

interface ToolExecutionResult {
  output: unknown
}

/**
 * The assistant turn loop (K039, T301): lock the conversation
 * (QL-13), merge the pending user messages into one turn (QL-12),
 * assemble the prompt, then run manual gateway-per-step legs —
 * streaming text through K036, recording every model/tool step under
 * the turn's task, executing non-sensitive tools inline and parking
 * sensitive or unclassified ones in `waiting_approval` for K040
 * (AG-03: the stop is code, never the model's choice). Postgres
 * fencing (latest task per conversation) is checked inside every
 * write transaction: a zombie turn that lost its lock writes
 * nothing (DAC-44).
 */
@inject()
export default class AssistantRunService {
  constructor(
    private conversations: ConversationService,
    private messages: MessageRepository,
    private runRepository: RunRepository,
    private lockService: ConversationLockService,
    private outbound: OutboundDeliveryService,
    private personalization: PersonalizationService,
    private recipients: UserRecipientService,
    private promptAssembler: PromptAssembler,
    private runLimits: RunLimitSettingsService,
    private gateway: AiGateway,
    private toolRegistry: AssistantToolRegistry
  ) {}

  private nowFn: () => number = () => Date.now()

  /**
   * Runs one turn for the pending user messages of a conversation.
   * `lock_busy` means another turn holds the conversation: the caller
   * (job) defers without burning an attempt. `stale` means this turn
   * lost the fencing race and wrote nothing further.
   */
  async runTurn(input: RunTurnInput): Promise<RunTurnOutcome> {
    const handle = await this.lockService.acquire(input.conversationId)
    if (!handle) {
      return 'lock_busy'
    }
    const stopRenewal = this.lockService.startAutoRenewal(handle)
    try {
      return await this.runTurnLocked(input, handle)
    } finally {
      stopRenewal()
      // K039-R11: a release failure must never mask a finished turn.
      try {
        await this.lockService.release(handle)
      } catch (error) {
        logger.use('app').warn(
          {
            conversationId: input.conversationId,
            reason: 'conversation_lock_release_failed',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Conversation lock release failed after the turn finished'
        )
      }
    }
  }

  /** Test seam (OutboundDeliveryService precedent): fake wall clock for limit tests. */
  setClockForTesting(nowFn: () => number): () => void {
    const previous = this.nowFn
    this.nowFn = nowFn
    return () => {
      this.nowFn = previous
    }
  }

  private async runTurnLocked(
    input: RunTurnInput,
    handle: ConversationLockHandle
  ): Promise<RunTurnOutcome> {
    const { userId, conversationId, identity } = input
    const conversation = await this.conversations.getConversationForUser(userId, conversationId)
    const actor: Actor = { userId, via: 'job' }

    let pending = await this.pendingUserMessages(userId, conversationId)
    if (pending.length === 0) {
      return 'noop'
    }

    const limits = await this.runLimits.getSettings()
    const deadlineMs = this.nowFn() + limits.turnTimeoutMs

    const through = pending[pending.length - 1]
    const task = await db.transaction(async (trx) => {
      const created = await this.runRepository.createTask(
        {
          userId,
          conversationId,
          plan: {
            triggerMessageId: input.triggerMessageId ?? through.id,
            throughMessageId: through.id,
          },
        },
        trx
      )
      // R4: the queued→running transition is a step row like every
      // other transition (the task is minted straight into running,
      // so the implied queue entry is recorded explicitly).
      await this.appendTransitionRow(trx, userId, created.id, 'queued', 'running')
      return created
    })

    if (identity) {
      await this.outbound.sendTyping(identity).catch((error: unknown) => {
        logger.use('app').warn(
          {
            conversationId,
            reason: 'typing_failed',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Typing indicator could not be queued; the turn continues'
        )
      })
    }

    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? 'en'

    // Voice/file-only bursts get the honest not-yet-supported reply —
    // no model call, but the answer is still a recorded assistant
    // message (K039 scope: text turns only).
    const hasText = pending.some(
      (message) => message.inputType === 'text' && (message.content?.trim() ?? '') !== ''
    )
    if (!hasText) {
      try {
        await db.transaction(async (trx) => {
          await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
          await this.runRepository.appendStep(
            {
              userId,
              taskId: task.id,
              kind: 'input',
              status: 'succeeded',
              input: { messageIds: pending.map((message) => message.id) },
              output: { reason: 'unsupported_media' },
            },
            trx
          )
        })
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.logStale(conversationId, task.id, 'unsupported_media')
          return 'stale'
        }
        throw error
      }
      const text = this.turnText(locale, 'unsupportedMedia')
      return this.finishWithPlainReply({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        text,
        toStatus: 'completed',
        outcome: 'completed',
      })
    }

    const profile = await this.personalization.getOrProvisionProfile(userId)
    const presets = await this.personalization.listEnabledPresets()
    const persona = presets.find((preset) => preset.id === profile.personalityPresetId)
    const style = presets.find((preset) => preset.id === profile.stylePresetId)
    const personaText = this.presetText(persona, locale)
    const styleText = this.presetText(style, locale)

    const systemText = await this.promptAssembler.assemble({
      assistantName: profile.assistantName,
      personaLabel: personaText.label,
      personaInstructions: personaText.instructions,
      styleLabel: styleText.label,
      styleInstructions: styleText.instructions,
      customDescription: profile.customDescription,
      locale,
      timezone: recipient?.timezone ?? 'UTC',
    })

    let messages = await this.buildMessages(userId, conversationId, conversation.kind, systemText)

    // K039-R10: refresh the pending snapshot immediately before the
    // first model leg streams anything — messages that arrived during
    // setup join this turn (context rebuilt, watermark advanced) and
    // are answered by this reply instead of a duplicate next turn.
    const refreshed = await this.pendingUserMessages(userId, conversationId)
    if (refreshed.length > pending.length) {
      pending = refreshed
      const throughRefreshed = refreshed[refreshed.length - 1]
      try {
        await db.transaction(async (trx) => {
          await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
          await this.runRepository.updateTaskPlan(
            userId,
            task.id,
            {
              triggerMessageId: input.triggerMessageId ?? throughRefreshed.id,
              throughMessageId: throughRefreshed.id,
            },
            trx
          )
        })
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.logStale(conversationId, task.id, 'before_first_leg')
          return 'stale'
        }
        throw error
      }
      messages = await this.buildMessages(userId, conversationId, conversation.kind, systemText)
    }

    const tools = this.toolRegistry.definitions()
    let stepsUsed = 0
    let tokensUsed = 0
    let legIndex = 0
    let finalText: string | null = null
    let failure: unknown = null
    let parkedToolName: string | null = null
    let limitReason: LimitReason | null = null

    const limitHit = (): LimitReason | null => {
      if (stepsUsed >= limits.maxStepsPerTurn) {
        return 'steps'
      }
      if (tokensUsed >= limits.maxTokensPerTurn) {
        return 'tokens'
      }
      if (this.nowFn() > deadlineMs) {
        return 'time'
      }
      return null
    }

    while (true) {
      const hit = limitHit()
      if (hit) {
        limitReason = hit
        break
      }
      if (!(await this.isFenceCurrent(handle, userId, conversationId, task.id))) {
        this.logStale(conversationId, task.id, 'before_leg')
        return 'stale'
      }

      let leg: LegResult
      try {
        leg = await this.streamLeg({
          userId,
          conversationId,
          identity,
          messages,
          taskId: task.id,
          tools,
          handle,
        })
      } catch (error) {
        stepsUsed++
        try {
          await db.transaction(async (trx) => {
            await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
            await this.appendModelStep(
              userId,
              task.id,
              legIndex,
              { textLength: 0, toolCalls: [] },
              'failed',
              sanitizeError(error),
              trx
            )
          })
        } catch (appendError) {
          if (appendError instanceof StaleTurnSignal) {
            this.logStale(conversationId, task.id, 'after_failed_leg')
            return 'stale'
          }
          throw appendError
        }
        failure = error
        break
      }
      stepsUsed++
      if (leg.usage) {
        tokensUsed += leg.usage.inputTokens + leg.usage.outputTokens
      }
      // R1: the fence is re-checked after the leg returns, inside the
      // model-step transaction (conversation row locked first, R2) —
      // a zombie appends no step and processes no tool call.
      try {
        await db.transaction(async (trx) => {
          await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
          await this.appendModelStep(
            userId,
            task.id,
            legIndex,
            { textLength: leg.text.length, toolCalls: leg.toolCalls.map((call) => call.name) },
            'succeeded',
            null,
            trx
          )
        })
      } catch (appendError) {
        if (appendError instanceof StaleTurnSignal) {
          this.logStale(conversationId, task.id, 'after_leg')
          return 'stale'
        }
        throw appendError
      }

      if (leg.toolCalls.length === 0) {
        finalText = leg.text
        break
      }

      // Assistant tool-call block, then one tool-result block, fed to
      // the next leg (manual loop over the gateway, T301).
      const assistantParts: AiGatewayContentPart[] = [
        ...(leg.text.trim() !== '' ? [{ type: 'text' as const, text: leg.text }] : []),
        ...leg.toolCalls.map((call) => ({
          type: 'tool-call' as const,
          toolCallId: call.id,
          toolName: call.name,
          input: call.args,
        })),
      ]
      messages.push({ role: 'assistant', content: assistantParts })

      const toolResults: Array<{ toolCallId: string; toolName: string; output: unknown }> = []
      try {
        for (const call of leg.toolCalls) {
          const tool = this.toolRegistry.get(call.name)
          const sensitive = isSensitiveTool(tool)
          // K039-R7: isolated execution fails closed until the T305
          // executor exists — parked exactly like a sensitive call.
          const isolated =
            !sensitive && tool !== undefined && toolExecutionKind(tool) === 'isolated'

          if (parkedToolName !== null) {
            // K039-R3: calls after the parking call in this leg still
            // get their rows — skipped with redacted args, never run.
            stepsUsed++
            await db.transaction(async (trx) => {
              await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
              await this.runRepository.appendStep(
                {
                  userId,
                  taskId: task.id,
                  kind: 'tool',
                  toolName: call.name,
                  sensitive,
                  input: redactSecrets(call.args),
                  status: 'skipped',
                  output: { reason: 'turn_parked' },
                },
                trx
              )
            })
            toolResults.push({
              toolCallId: call.id,
              toolName: call.name,
              output: { error: 'turn_parked' },
            })
            continue
          }

          if (sensitive || isolated) {
            stepsUsed++
            const idempotencyKey = this.stepKey(task.id, call)
            try {
              await db.transaction(async (trx) => {
                await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
                const step = await this.runRepository.appendStep(
                  {
                    userId,
                    taskId: task.id,
                    kind: 'tool',
                    toolName: call.name,
                    sensitive,
                    input: redactSecrets(call.args),
                    output: isolated ? { execution: 'isolated' } : null,
                    status: 'pending',
                    idempotencyKey,
                  },
                  trx
                )
                const keyInserted = await this.runRepository.insertStepKey(
                  { userId, taskId: task.id, taskStepId: step.id, idempotencyKey },
                  trx
                )
                // R6: a lost key race rolls this attempt's step back —
                // the winner already parked the turn; never re-park.
                if (!keyInserted) {
                  throw new DuplicateKeySignal()
                }
              })
            } catch (error) {
              if (!(error instanceof DuplicateKeySignal)) {
                throw error
              }
            }
            // Park transition, fence-guarded (R1/R2). K040 resume
            // contract (K039-Q2): the approval decision re-checks
            // fence currency; fenced out → the pending step is marked
            // `skipped` and a fresh turn answers instead. When the
            // fence still holds, K040 transitions this pending step
            // `pending→executing` at resume before executing.
            await db.transaction(async (trx) => {
              await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
              const moved = await this.runRepository.transitionTask(
                userId,
                task.id,
                ['running'],
                'waiting_approval',
                {},
                trx
              )
              if (moved) {
                await this.appendTransitionRow(trx, userId, task.id, 'running', 'waiting_approval')
              }
            })
            parkedToolName = call.name
            toolResults.push({
              toolCallId: call.id,
              toolName: call.name,
              output: { error: 'approval_required' },
            })
            continue
          }

          const hitBeforeCall = limitHit()
          if (hitBeforeCall) {
            limitReason = hitBeforeCall
            stepsUsed++
            await db.transaction(async (trx) => {
              await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
              await this.runRepository.appendStep(
                {
                  userId,
                  taskId: task.id,
                  kind: 'tool',
                  toolName: call.name,
                  sensitive: false,
                  input: redactSecrets(call.args),
                  status: 'skipped',
                  output: { reason: 'limit_reached', limit: hitBeforeCall },
                },
                trx
              )
            })
            toolResults.push({
              toolCallId: call.id,
              toolName: call.name,
              output: { error: 'limit_reached' },
            })
            continue
          }

          stepsUsed++
          const result = await this.executeNonSensitiveTool({
            tool: tool as AssistantTool,
            call,
            userId,
            conversationId,
            taskId: task.id,
            toolTimeoutMs: limits.toolTimeoutMs,
            handle,
          })
          toolResults.push({ toolCallId: call.id, toolName: call.name, output: result.output })
        }
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.logStale(conversationId, task.id, 'during_tools')
          return 'stale'
        }
        throw error
      }

      if (parkedToolName !== null) {
        break
      }
      if (limitReason !== null || limitHit()) {
        limitReason = limitReason ?? limitHit()
        break
      }

      messages.push({
        role: 'tool',
        content: toolResults.map((result) => ({
          type: 'tool-result' as const,
          toolCallId: result.toolCallId,
          toolName: result.toolName,
          output: result.output,
        })),
      })
      legIndex++
    }

    if (parkedToolName !== null) {
      const text = this.turnText(locale, 'approvalPending', { tool: parkedToolName })
      return this.finishWithPlainReply({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        text,
        toStatus: null,
        outcome: 'parked',
      })
    }

    if (failure !== null || limitReason !== null || finalText === null || finalText.trim() === '') {
      if (limitReason !== null) {
        try {
          await db.transaction(async (trx) => {
            await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
            await this.runRepository.appendStep(
              {
                userId,
                taskId: task.id,
                kind: 'model',
                status: 'skipped',
                input: { leg: legIndex },
                output: { reason: 'limit_reached', limit: limitReason },
              },
              trx
            )
          })
        } catch (error) {
          if (error instanceof StaleTurnSignal) {
            this.logStale(conversationId, task.id, 'limit_step')
            return 'stale'
          }
          throw error
        }
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId: task.id,
          handle,
          actor,
          identity,
          text: this.turnText(locale, 'limitReached'),
          toStatus: 'completed',
          outcome: 'completed',
        })
      }
      if (failure !== null) {
        logger.use('app').warn(
          {
            conversationId,
            taskId: task.id,
            errName: failure instanceof Error ? failure.name : 'UnknownError',
            aiUnavailable: failure instanceof AiUnavailableException,
            aiRejected: failure instanceof AiRequestRejectedException,
          },
          'Assistant turn failed before a reply could be produced'
        )
      }
      return this.finishWithPlainReply({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        text: this.turnText(locale, 'unavailable'),
        toStatus: 'failed',
        outcome: 'failed',
      })
    }

    // Completed reply: the fencing transaction locks the conversation
    // row first (R2), then re-checks currency, appends the reply,
    // transitions the task, and records the transition step — a
    // takeover committing mid-transaction serializes behind the row
    // lock and is caught by the check that follows it.
    try {
      await db.transaction(async (trx) => {
        await this.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        await this.conversations.appendMessage(
          actor,
          {
            conversationId,
            role: 'assistant',
            inputType: 'text',
            content: finalText as string,
            channel: identity?.channel ?? null,
          },
          trx
        )
        const moved = await this.runRepository.transitionTask(
          userId,
          task.id,
          ['running'],
          'completed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (moved) {
          await this.appendTransitionRow(trx, userId, task.id, 'running', 'completed')
        }
      })
    } catch (error) {
      if (error instanceof StaleTurnSignal) {
        this.logStale(conversationId, task.id, 'before_append')
        return 'stale'
      }
      throw error
    }

    if (identity && identity.channel !== 'telegram') {
      await this.outbound
        .send(identity, finalText, { kind: 'reply' })
        .catch((error: unknown) => this.logDeliveryFailure(conversationId, task.id, error))
    }
    return 'completed'
  }

  /**
   * One gateway leg with concurrent K036 streaming: text chunks feed
   * cumulative snapshots to `streamReply` (Telegram only; other
   * channels receive the final text queued at finish) while the same
   * chunks accumulate locally for the loop. Typed gateway errors
   * (unavailable/rejected) propagate to the caller.
   */
  private async streamLeg(args: {
    userId: string
    conversationId: string
    identity: OutboundIdentity | null
    messages: AiGatewayMessage[]
    taskId: string
    tools: AiToolDefinition[]
    handle: ConversationLockHandle
  }): Promise<LegResult> {
    const stream = await this.gateway.streamText({
      userId: args.userId,
      messages: args.messages,
      taskId: args.taskId,
      tools: args.tools,
    })

    const queue =
      args.identity !== null && args.identity.channel === 'telegram' ? new SnapshotQueue() : null
    const delivery = queue
      ? this.outbound.streamReply(args.identity as OutboundIdentity, queue).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        )
      : null

    let text = ''
    let streamError: unknown = null
    let fencedOut = false
    try {
      for await (const chunk of stream.textStream) {
        text += chunk
        // R1: the fence guard also runs at the snapshot push site —
        // once this turn is fenced out, nothing more reaches the
        // channel (consumption continues silently so the leg's
        // promises settle; post-leg guards abort the turn).
        if (queue && !fencedOut) {
          if (
            await this.isFenceCurrent(args.handle, args.userId, args.conversationId, args.taskId)
          ) {
            queue.push(text)
          } else {
            fencedOut = true
          }
        }
      }
    } catch (error) {
      streamError = error
    }
    queue?.finish()

    if (delivery) {
      const outcome = await delivery
      if (!outcome.ok && !(outcome.error instanceof EmptyStreamError)) {
        this.logDeliveryFailure(args.conversationId, args.taskId, outcome.error)
      }
    }

    let toolCalls: AiToolCall[] = []
    try {
      toolCalls = [...(await stream.toolCalls)]
    } catch (error) {
      if (streamError === null) {
        streamError = error
      }
    }

    let usage: AiTokenUsage | null = null
    try {
      usage = await stream.usage
    } catch (error) {
      if (streamError === null) {
        streamError = error
      }
    }

    if (streamError !== null) {
      throw streamError
    }
    return { text, toolCalls, usage }
  }

  /**
   * Executes one explicitly non-sensitive tool call (AG-02/AG-14/15):
   * the `executing` step + idempotency key commit before any external
   * call; arguments validate (ARC-42) before execution; the call runs
   * under an explicit timeout (AG-18) and retries once on a thrown
   * error (non-sensitive only, Q-03). The step outcome lands on the
   * same row; the model receives a JSON tool result (generic error
   * codes, never internal messages).
   */
  private async executeNonSensitiveTool(args: {
    tool: AssistantTool
    call: AiToolCall
    userId: string
    conversationId: string
    taskId: string
    toolTimeoutMs: number
    handle: ConversationLockHandle
  }): Promise<ToolExecutionResult> {
    const { tool, call, userId, conversationId, taskId, handle } = args

    // K039-R7 (AG-02): isolated tools fail closed until the T305
    // executor exists — the loop parks them before they ever reach
    // here; this guard keeps the executor itself honest.
    if (toolExecutionKind(tool) === 'isolated') {
      return { output: { error: 'isolated_execution_unavailable' } }
    }

    const idempotencyKey = this.stepKey(taskId, call)

    // R1/R2: fence-guarded append — the conversation row locks before
    // the currency check, held through step + key commit (AG-14).
    const { step, inserted } = await db.transaction(async (trx) => {
      await this.assertFenceCurrent(trx, handle, userId, conversationId, taskId)
      const created = await this.runRepository.appendStep(
        {
          userId,
          taskId,
          kind: 'tool',
          toolName: call.name,
          sensitive: false,
          input: redactSecrets(call.args),
          status: 'executing',
          idempotencyKey,
        },
        trx
      )
      const keyInserted = await this.runRepository.insertStepKey(
        { userId, taskId, taskStepId: created.id, idempotencyKey },
        trx
      )
      return { step: created, inserted: keyInserted }
    })

    // R6: a lost key race aborts this call — the step is marked
    // failed and the execution never happens.
    if (!inserted) {
      await this.updateStepGuarded({
        handle,
        userId,
        conversationId,
        taskId,
        stepId: step.id,
        patch: { status: 'failed', error: 'duplicate_idempotency_key' },
      })
      return { output: { error: 'duplicate_idempotency_key' } }
    }

    let validated: Record<string, unknown>
    try {
      const raw = await tool.parametersValidator.validate(call.args)
      validated = isPlainRecord(raw) ? raw : { value: raw }
    } catch {
      await this.updateStepGuarded({
        handle,
        userId,
        conversationId,
        taskId,
        stepId: step.id,
        patch: { status: 'failed', error: 'invalid_tool_arguments' },
      })
      return { output: { error: 'invalid_tool_arguments' } }
    }

    for (let attempt = 1; attempt <= MAX_TOOL_ATTEMPTS; attempt++) {
      const controller = new AbortController()
      let timedOut = false
      const { promise: timeoutPromise, reject: rejectTimeout } = Promise.withResolvers<never>()
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        rejectTimeout(new Error('tool_timeout'))
      }, args.toolTimeoutMs)
      try {
        const raw = await Promise.race([
          tool.execute({ userId, conversationId, taskId, signal: controller.signal }, validated),
          timeoutPromise,
        ])
        clearTimeout(timer)
        const output = toJsonValue(raw)
        await this.updateStepGuarded({
          handle,
          userId,
          conversationId,
          taskId,
          stepId: step.id,
          patch: {
            status: 'succeeded',
            output: redactSecrets(isPlainRecord(output) ? output : { value: output }),
            attempt,
          },
        })
        return { output }
      } catch (error) {
        clearTimeout(timer)
        if (!timedOut && attempt < MAX_TOOL_ATTEMPTS) {
          await this.updateStepGuarded({
            handle,
            userId,
            conversationId,
            taskId,
            stepId: step.id,
            patch: { attempt: attempt + 1 },
          })
          continue
        }
        await this.updateStepGuarded({
          handle,
          userId,
          conversationId,
          taskId,
          stepId: step.id,
          patch: {
            status: 'failed',
            error: timedOut ? 'tool_timeout' : sanitizeError(error),
            attempt,
          },
        })
        return { output: { error: timedOut ? 'tool_timeout' : 'tool_failed' } }
      }
    }
    return { output: { error: 'tool_failed' } }
  }

  /**
   * Fence-guarded step outcome update (R1/R2): conversation row
   * locked + currency checked inside the update transaction; a
   * fenced-out turn writes nothing and the signal aborts it.
   */
  private async updateStepGuarded(args: {
    handle: ConversationLockHandle
    userId: string
    conversationId: string
    taskId: string
    stepId: string
    patch: StepPatch
  }): Promise<void> {
    await db.transaction(async (trx) => {
      await this.assertFenceCurrent(trx, args.handle, args.userId, args.conversationId, args.taskId)
      await this.runRepository.updateStep(args.userId, args.stepId, args.patch, trx)
    })
  }

  private appendModelStep(
    userId: string,
    taskId: string,
    leg: number,
    output: Record<string, unknown>,
    status: 'succeeded' | 'failed',
    error: string | null,
    trx: TransactionClientContract
  ): Promise<TaskStep> {
    return this.runRepository.appendStep(
      {
        userId,
        taskId,
        kind: 'model',
        status,
        input: { leg },
        output,
        error,
      },
      trx
    )
  }

  /**
   * Finishes a turn whose user-visible text is produced locally (park
   * notice, limit, unavailable, unsupported media): fencing-checked
   * append + task transition in one transaction, then the queued
   * outbound send. A stale fence writes and sends nothing.
   */
  private async finishWithPlainReply(args: {
    userId: string
    conversationId: string
    taskId: string
    handle: ConversationLockHandle
    actor: Actor
    identity: OutboundIdentity | null
    text: string
    toStatus: 'completed' | 'failed' | null
    outcome: RunTurnOutcome
  }): Promise<RunTurnOutcome> {
    try {
      await db.transaction(async (trx) => {
        await this.assertFenceCurrent(
          trx,
          args.handle,
          args.userId,
          args.conversationId,
          args.taskId
        )
        await this.conversations.appendMessage(
          args.actor,
          {
            conversationId: args.conversationId,
            role: 'assistant',
            inputType: 'text',
            content: args.text,
            channel: args.identity?.channel ?? null,
          },
          trx
        )
        if (args.toStatus !== null) {
          const moved = await this.runRepository.transitionTask(
            args.userId,
            args.taskId,
            ['running'],
            args.toStatus,
            { finishedAt: DateTime.now() },
            trx
          )
          if (moved) {
            await this.appendTransitionRow(trx, args.userId, args.taskId, 'running', args.toStatus)
          }
        }
      })
    } catch (error) {
      if (error instanceof StaleTurnSignal) {
        this.logStale(args.conversationId, args.taskId, 'before_append')
        return 'stale'
      }
      throw error
    }

    if (args.identity) {
      await this.outbound
        .send(args.identity, args.text, { kind: 'reply' })
        .catch((error: unknown) => this.logDeliveryFailure(args.conversationId, args.taskId, error))
    }
    return args.outcome
  }

  /**
   * Loads context and maps it to gateway messages: temporary chats
   * read only their own history (PRV-03); everything else merges
   * across conversations (K038). System-role history folds into the
   * assembled system prompt (the gateway takes one leading system
   * block); messages without text content (voice/file placeholders,
   * card stubs) carry nothing.
   */
  private async buildMessages(
    userId: string,
    conversationId: string,
    kind: string,
    baseSystemText: string
  ): Promise<AiGatewayMessage[]> {
    const history =
      kind === 'temporary'
        ? await this.conversations.getHistory(userId, conversationId, { limit: CONTEXT_LIMIT })
        : await this.conversations.getContextMessages(userId, { limit: CONTEXT_LIMIT })

    const folded: string[] = []
    const messages: AiGatewayMessage[] = []
    for (const message of history) {
      const content = message.content?.trim() ?? ''
      if (content === '') {
        continue
      }
      if (message.role === 'system') {
        folded.push(content)
      } else {
        messages.push({
          role: message.role as 'user' | 'assistant',
          content: message.content as string,
        })
      }
    }
    const systemText =
      folded.length > 0 ? `${baseSystemText}\n\n${folded.join('\n\n')}` : baseSystemText
    messages.unshift({ role: 'system', content: systemText })
    return messages
  }

  /**
   * One task-status transition as a step row (K039-R4, AG-01): kind
   * `input` (the §6 vocabulary has no transition kind), status
   * `succeeded`, output `{ transition: 'from→to' }`.
   */
  private appendTransitionRow(
    trx: TransactionClientContract,
    userId: string,
    taskId: string,
    from: string,
    to: string
  ): Promise<TaskStep> {
    return this.runRepository.appendStep(
      {
        userId,
        taskId,
        kind: 'input',
        status: 'succeeded',
        output: { transition: `${from}→${to}` },
      },
      trx
    )
  }

  /** Pending user messages for this turn (burst merge, QL-12). */
  private async pendingUserMessages(userId: string, conversationId: string): Promise<Message[]> {
    let cursor: MessageCursor | null = null
    const watermarkTask = await this.runRepository.findLatestConsumingTaskForConversation(
      userId,
      conversationId
    )
    const throughId =
      watermarkTask && isPlainRecord(watermarkTask.plan)
        ? watermarkTask.plan.throughMessageId
        : null
    if (typeof throughId === 'string') {
      const through = await this.messages.findByIdForUser(userId, throughId)
      if (through) {
        cursor = { createdAt: through.createdAt, id: through.id }
      }
    }
    if (cursor === null) {
      const lastAssistant = await this.messages.findLatestByRole(
        userId,
        conversationId,
        'assistant'
      )
      if (lastAssistant) {
        cursor = { createdAt: lastAssistant.createdAt, id: lastAssistant.id }
      }
    }
    const after = await this.messages.findAfterCursor(userId, conversationId, cursor, PENDING_LIMIT)
    return after.filter((message) => message.role === 'user')
  }

  private presetText(
    preset: AssistantPresetRecord | undefined,
    locale: string
  ): { label: string | null; instructions: string | null } {
    if (!preset) {
      return { label: null, instructions: null }
    }
    let label: string | null = null
    if (typeof preset.label === 'string') {
      label = preset.label
    } else if (isPlainRecord(preset.label)) {
      const record = preset.label as Record<string, unknown>
      const candidate = record[locale] ?? record.en
      label = typeof candidate === 'string' ? candidate : null
      if (label === null) {
        for (const value of Object.values(record)) {
          if (typeof value === 'string' && value.trim() !== '') {
            label = value
            break
          }
        }
      }
    }
    const instructions =
      typeof preset.instructions === 'string' && preset.instructions.trim() !== ''
        ? preset.instructions
        : null
    return { label, instructions }
  }

  private turnText(locale: string, key: string, params?: Record<string, string>): string {
    return i18nManager.locale(locale).t(`common.assistant.turns.${key}`, params)
  }

  private stepKey(taskId: string, call: AiToolCall): string {
    return `turn:${taskId}:${call.id}`
  }

  /**
   * The single fence guard (K039-R1/R2): the lock handle is still
   * owned AND this turn's task is still the conversation's latest.
   * The transactional form locks the conversation row `FOR UPDATE`
   * FIRST and holds it through the caller's writes, so the
   * check-and-write is atomic against a takeover committing
   * mid-transaction (the row lock serializes the two).
   */
  private async isFenceCurrent(
    handle: ConversationLockHandle,
    userId: string,
    conversationId: string,
    taskId: string
  ): Promise<boolean> {
    if (handle.lost) {
      return false
    }
    return this.runRepository.isLatestTaskForConversation(userId, conversationId, taskId)
  }

  private async assertFenceCurrent(
    trx: TransactionClientContract,
    handle: ConversationLockHandle,
    userId: string,
    conversationId: string,
    taskId: string
  ): Promise<void> {
    await this.runRepository.lockConversationRow(userId, conversationId, trx)
    if (handle.lost) {
      throw new StaleTurnSignal()
    }
    const latest = await this.runRepository.isLatestTaskForConversation(
      userId,
      conversationId,
      taskId,
      trx
    )
    if (!latest) {
      throw new StaleTurnSignal()
    }
  }

  private logStale(conversationId: string, taskId: string, stage: string): void {
    logger
      .use('app')
      .warn(
        { conversationId, taskId, stage, reason: 'stale_turn_fenced' },
        'Stale assistant turn fenced off; its writes were rejected'
      )
  }

  private logDeliveryFailure(conversationId: string, taskId: string, error: unknown): void {
    logger.use('app').warn(
      {
        conversationId,
        taskId,
        reason: 'assistant_reply_delivery_failed',
        errName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Assistant reply could not be delivered to the channel'
    )
  }
}
