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
  ThinkingLevel,
} from '#contracts/ai_gateway'
import AiGateway from '#contracts/ai_gateway'
import {
  toolExecutionKind,
  type AssistantTool,
  type AssistantToolTurn,
} from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import type Message from '#models/message'
import Task from '#models/task'
import type TaskStep from '#models/task_step'
import MessageRepository, {
  type MessageCursor,
} from '#repositories/conversations/message_repository'
import RunRepository from '#repositories/conversations/run_repository'
import ConversationService from '#services/conversations/conversation_service'
import ConversationLockService, {
  type ConversationLockHandle,
} from '#services/conversations/conversation_lock_service'
import PinnedToolsService from '#services/conversations/pinned_tools_service'
import { LiveUpdates } from '#contracts/live_updates'
import {
  formatReactionMarker,
  formatReplyContext,
} from '#services/conversations/message_annotations'
import OutboundDeliveryService, {
  EmptyStreamError,
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import TurnWork from '#services/conversations/turn_work'
import UserRecipientService from '#services/account/user_recipient_service'
import RunLimitSettingsService from '#services/settings/run_limit_settings_service'
import ThemeService from '#services/appearance/theme_service'
import ApprovalService from '#services/approvals/approval_service'
import OutboxService from '#services/queue/outbox_service'
import { memoryExtractionJob } from '#jobs/memory/memory_extraction_job'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import type { Actor } from '#services/actor'

import ToolCallService, {
  StaleTurnSignal,
  classifyValidatedCall,
  hasFailed,
  isPlainRecord,
  redactSecrets,
  sanitizeError,
  type ToolExecutionResult,
} from '#services/conversations/tool_call_service'
import TurnContextService from '#services/conversations/turn_context_service'

export type RunTurnOutcome =
  'completed' | 'parked' | 'failed' | 'noop' | 'lock_busy' | 'stale' | 'waiting_input'

export interface RunTurnInput {
  userId: string
  conversationId: string
  triggerMessageId?: string | null
  /** The device whose app sent the message, if one did (SCN-04). */
  deviceId?: string
  /** Channel delivery identity; null for dashboard-side conversations. */
  identity: OutboundIdentity | null
}

const PENDING_LIMIT = 200
/** Often enough to look like writing (RT-03). */
const DRAFT_EVERY_MS = 80
const CONTEXT_LIMIT = 100

type LimitReason = 'steps' | 'tokens' | 'time'

/**
 * Cumulative-snapshot queue between the gateway stream and K036's
 * `streamReply`: the producer pushes each cumulative text, the
 * consumer (the Telegram drafts/edits) reads them.
 *
 * Coalescing: every snapshot is the whole text so far, so only the
 * newest one matters. The queue keeps just the latest value and the
 * consumer always receives the newest text available when it asks —
 * intermediate snapshots pushed while it was waiting on the per-chat
 * pacing slot are skipped. Without this the preview replayed every
 * model chunk at one update per second and fell far behind the model.
 */
class SnapshotQueue implements AsyncIterable<string> {
  private latest: string | null = null
  private version = 0
  private waiters: Array<() => void> = []
  private finished = false

  push(value: string): void {
    this.latest = value
    this.version++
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
    let seen = 0
    for (;;) {
      if (seen < this.version && this.latest !== null) {
        seen = this.version
        yield this.latest
        continue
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

/** K051 R9: the one terminal attachment status shape readiness waits on. */
const ATTACHMENT_TERMINAL_STATUSES: Record<string, true> = {
  ready: true,
  too_large: true,
  unsupported: true,
  failed: true,
}

/**
 * For each file, as they are read a few at a time. A slow provider reads a picture in
 * 20 to 30 seconds, and without it the reply asks for it again.
 */
const LONGEST_ATTACHMENT_WAIT_MS = 45_000

function attachmentStatus(message: {
  attachmentSummary?: Record<string, unknown> | null
}): string | null {
  const summary = message.attachmentSummary
  if (!summary || typeof summary !== 'object') {
    return null
  }
  return typeof summary.status === 'string' ? summary.status : null
}

/**
 * K051 FIL-20/R9: the one-line context body of a chat attachment,
 * keyed by the single `attachment_summary.status` shape written by
 * understanding: ready → `[file: name (mime)] summary`; failed →
 * summary-unavailable marker; otherwise (pending/not-yet-terminal)
 * the still-understood marker the bounded readiness wait falls back
 * to. too_large/unsupported answer in plain replies instead (null
 * here). Only the short line ever enters a prompt — external data
 * framing lives in the system prompt (FIL-13).
 */
function attachmentSummaryText(message: {
  inputType?: string
  attachmentSummary?: Record<string, unknown> | null
}): string | null {
  if (message.inputType !== 'file') {
    return null
  }
  const summary = message.attachmentSummary
  if (!summary || typeof summary !== 'object') {
    return null
  }
  const name = typeof summary.file_name === 'string' ? summary.file_name : 'file'
  const mime = typeof summary.mime_type === 'string' ? summary.mime_type : ''
  const label = `[file: ${name}${mime ? ` (${mime})` : ''}]`
  const status = attachmentStatus(message)
  if (status === 'ready') {
    const text = summary.summary
    return typeof text === 'string' && text.trim() !== '' ? `${label} ${text.trim()}` : null
  }
  if (status === 'failed') {
    return `${label} (summary unavailable)`
  }
  if (status === 'too_large' || status === 'unsupported') {
    return null
  }
  // Pending marker only for real ingest stubs (telegram file_id stamped
  // at ingest; K090 web uploads carry `source: 'upload'` instead);
  // legacy/foreign shapes stay body-less.
  return typeof summary.file_id === 'string' || summary.source === 'upload'
    ? `${label} (still being understood)`
    : null
}

interface LegResult {
  text: string
  toolCalls: AiToolCall[]
  usage: AiTokenUsage | null
  externalMessageId?: string | null
}

/**
 * The assistant turn loop (K039, T301): lock the conversation
 * (QL-13), merge the pending user messages into one turn (QL-12),
 * assemble the prompt, then run manual gateway-per-step legs —
 * streaming text through K036, recording every model/tool step under
 * the turn's task, executing non-sensitive tools inline and parking
 * sensitive or unclassified ones in `waiting_approval` for the K040
 * approval layer (AG-03: the stop is code, never the model's choice;
 * standing pre-approvals may auto-approve and execute in-turn).
 * `resumeParkedTurn` (K040) continues a parked task after the
 * owner's decision. Postgres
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
    private recipients: UserRecipientService,
    private runLimits: RunLimitSettingsService,
    private gateway: AiGateway,
    private toolRegistry: AssistantToolRegistry,
    private approvals: ApprovalService,
    private theme: ThemeService,
    private outbox: OutboxService,
    private understanding: FileUnderstandingService,
    private pinnedTools: PinnedToolsService,
    private liveUpdates: LiveUpdates,
    private calls: ToolCallService,
    private context: TurnContextService
  ) {}

  private nowFn: () => number = () => Date.now()

  private collectWork(userId: string, conversationId: string, handle: ConversationLockHandle) {
    this.calls.works.set(
      handle,
      new TurnWork(
        () => this.nowFn(),
        (work) =>
          this.liveUpdates.conversationWork(userId, conversationId, { source: 'turn', work })
      )
    )
  }

  /** A stale turn says nothing: the steps on the page are the newer one's. */
  private hideWork(userId: string, conversationId: string, outcome: RunTurnOutcome | null): void {
    if (outcome !== 'stale') {
      this.liveUpdates.conversationWork(userId, conversationId, { source: 'turn', work: null })
    }
  }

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
      this.collectWork(input.userId, input.conversationId, handle)
      return await this.showingOutcome(input.userId, input.conversationId, () =>
        this.runTurnLocked(input, handle)
      )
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

  /**
   * Runs a turn and shows how it ended (ACC-36). A `stale` turn says
   * nothing: a newer one owns the conversation and shows itself.
   */
  private async showingOutcome(
    userId: string,
    conversationId: string,
    run: () => Promise<RunTurnOutcome>
  ): Promise<RunTurnOutcome> {
    let outcome: RunTurnOutcome
    try {
      outcome = await run()
    } catch (error) {
      this.calls.showActivity(userId, null)
      this.hideWork(userId, conversationId, null)
      throw error
    }
    this.hideWork(userId, conversationId, outcome)
    if (outcome === 'parked') {
      this.calls.showActivity(userId, 'approval')
    } else if (outcome === 'failed' || outcome === 'waiting_input') {
      this.calls.showActivity(userId, 'problem')
    } else if (outcome === 'completed' || outcome === 'noop') {
      this.calls.showActivity(userId, null)
    }
    return outcome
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

    // K051 R6 bounded readiness: file attachments still being
    // understood (ingest stubs without a terminal status) get up to
    // ~10s for the summary leg to land; on timeout the turn proceeds
    // with the still-understood marker (R9) instead of a fixed
    // dispatch delay. Real-clock deadline (test fake clocks must
    // not freeze the wait).
    pending = await this.waitForAttachmentReadiness(userId, pending)
    let attachmentMessageIds = pending
      .filter((message) => message.inputType === 'file')
      .map((message) => message.id)

    const limits = await this.runLimits.getSettings()
    const deadlineMs = this.nowFn() + limits.turnTimeoutMs
    // APR-25: "ask always" parks every tool call for approval, even
    // reads; the default (`sensitive`) asks only for sensitive ones.
    const askAlways = (await this.theme.getDefaultAskLevel(userId)) === 'always'

    const through = pending[pending.length - 1]
    const task = await db.transaction(async (trx) => {
      await this.calls.closeAbandonedTurns(trx, userId, conversationId)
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
      await this.calls.appendTransitionRow(trx, userId, created.id, 'queued', 'running')
      return created
    })

    this.calls.showActivity(userId, 'thinking')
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
    // message (K039 scope: text turns only). K051 R9: understood
    // attachments (ready/failed/pending markers) and captions count
    // as turn bodies; too-large/unsupported files answer with their
    // own localized plain replies instead of the generic copy.
    const hasCaptionOrText = pending.some((message) => (message.content?.trim() ?? '') !== '')
    const plainReason =
      !hasCaptionOrText && pending.some((m) => attachmentStatus(m) === 'too_large')
        ? 'file_too_large'
        : !hasCaptionOrText &&
            pending.some((m) => attachmentStatus(m) === 'unsupported') &&
            !pending.some(
              (m) => attachmentStatus(m) === 'ready' || attachmentStatus(m) === 'failed'
            )
          ? 'file_unsupported'
          : null
    const hasText =
      plainReason === null &&
      pending.some(
        (message) =>
          (message.content?.trim() ?? '') !== '' || attachmentSummaryText(message) !== null
      )
    if (!hasText) {
      try {
        await db.transaction(async (trx) => {
          await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
          await this.runRepository.appendStep(
            {
              userId,
              taskId: task.id,
              kind: 'input',
              status: 'succeeded',
              input: { messageIds: pending.map((message) => message.id) },
              output: { reason: plainReason ?? 'unsupported_media' },
            },
            trx
          )
        })
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.calls.logStale(conversationId, task.id, 'unsupported_media')
          return 'stale'
        }
        throw error
      }
      const text = this.turnText(
        locale,
        plainReason === 'file_too_large'
          ? 'fileTooLarge'
          : plainReason === 'file_unsupported'
            ? 'fileUnsupported'
            : 'unsupportedMedia'
      )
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

    const { systemText, ...offered } = await this.context.assembleSystemText(
      userId,
      locale,
      recipient,
      conversationId,
      { kind: conversation.kind, queryText: through.content ?? '' },
      { channel: identity?.channel ?? null, asksAlways: askAlways },
      input.deviceId,
      !identity && through.inputType === 'voice'
    )

    let messages = await this.buildMessages(userId, conversationId, conversation.kind, systemText)

    // K039-R10: refresh the pending snapshot immediately before the
    // first model leg streams anything — messages that arrived during
    // setup join this turn (context rebuilt, watermark advanced) and
    // are answered by this reply instead of a duplicate next turn.
    const refreshed = await this.pendingUserMessages(userId, conversationId)
    if (refreshed.length > pending.length) {
      pending = refreshed
      attachmentMessageIds = pending
        .filter((message) => message.inputType === 'file')
        .map((message) => message.id)
      const throughRefreshed = refreshed[refreshed.length - 1]
      try {
        await db.transaction(async (trx) => {
          await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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
          this.calls.logStale(conversationId, task.id, 'before_first_leg')
          return 'stale'
        }
        throw error
      }
      messages = await this.buildMessages(userId, conversationId, conversation.kind, systemText)
    }

    const turn: AssistantToolTurn = {
      channel: identity?.channel ?? null,
      asksAlways: askAlways,
      ...offered,
    }
    const pinnedTools = await this.pinnedTools.getPinnedTools(userId)
    const loadedCategories = await this.calls.seedLoadedCategories(userId, conversationId, task.id)
    let stepsUsed = 0
    let tokensUsed = 0
    let legIndex = 0
    let finalText: string | null = null
    let finalExternalMessageId: string | null = null
    let failure: unknown = null
    let parkedToolName: string | null = null
    let refusedToolName: string | null = null
    let unknownToolName: string | null = null
    let notApprovedTool = false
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
      if (!(await this.calls.isFenceCurrent(handle, userId, conversationId, task.id))) {
        this.calls.logStale(conversationId, task.id, 'before_leg')
        return 'stale'
      }

      const tools = this.toolRegistry.definitions(turn, loadedCategories, pinnedTools)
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
          thinking: conversation.thinkingLevel,
        })
      } catch (error) {
        stepsUsed++
        try {
          await db.transaction(async (trx) => {
            await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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
            this.calls.logStale(conversationId, task.id, 'after_failed_leg')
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
          await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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
          this.calls.logStale(conversationId, task.id, 'after_leg')
          return 'stale'
        }
        throw appendError
      }

      if (leg.toolCalls.length === 0) {
        finalText = leg.text
        finalExternalMessageId = leg.externalMessageId ?? null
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
          const sensitive = await classifyValidatedCall(tool, call.args, {
            userId,
            conversationId,
            taskId: task.id,
            signal: new AbortController().signal,
          })
          // K068: a non-sensitive isolated tool dispatches through
          // the executor (EX-02) instead of parking; a sensitive one
          // still parks for approval exactly like an inline call.
          const isolated =
            !sensitive && tool !== undefined && toolExecutionKind(tool) === 'isolated'

          if (
            parkedToolName !== null ||
            refusedToolName !== null ||
            unknownToolName !== null ||
            notApprovedTool
          ) {
            // K039-R3: calls after the parking call in this leg still
            // get their rows — skipped with redacted args, never run.
            stepsUsed++
            await db.transaction(async (trx) => {
              await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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

          if (sensitive || (askAlways && !tool?.neverAsks)) {
            stepsUsed++
            const handled = await this.calls.handleSensitiveCall({
              tool,
              call,
              userId,
              conversationId,
              taskId: task.id,
              handle,
              sensitive,
              isolated,
              toolTimeoutMs: limits.toolTimeoutMs,
              actor,
              identity,
              locale,
            })
            if (handled.kind === 'parked') {
              parkedToolName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'approval_required' },
              })
            } else if (handled.kind === 'unknown') {
              unknownToolName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'tool_unknown_outcome' },
              })
            } else if (handled.kind === 'not_approved') {
              notApprovedTool = true
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'approval_not_approved' },
              })
            } else if (handled.kind === 'refused') {
              refusedToolName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'password_sharing_refused' },
              })
            } else {
              this.calls.absorbLoadedCategories(call.name, handled.output, loadedCategories)
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: handled.output,
              })
            }
            continue
          }

          const hitBeforeCall = limitHit()
          if (hitBeforeCall) {
            limitReason = hitBeforeCall
            stepsUsed++
            await db.transaction(async (trx) => {
              await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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
          const result = await this.calls.runToolStep({
            tool: tool as AssistantTool,
            call,
            userId,
            conversationId,
            taskId: task.id,
            toolTimeoutMs: limits.toolTimeoutMs,
            handle,
            attachmentMessageIds,
            actor,
            identity,
            locale,
            screenControl: offered.screenControl,
          })
          if (result.unknownOutcome) {
            unknownToolName = call.name
          }
          this.calls.absorbLoadedCategories(call.name, result.output, loadedCategories)
          toolResults.push({ toolCallId: call.id, toolName: call.name, output: result.output })
        }
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.calls.logStale(conversationId, task.id, 'during_tools')
          return 'stale'
        }
        throw error
      }

      if (
        parkedToolName !== null ||
        refusedToolName !== null ||
        unknownToolName !== null ||
        notApprovedTool
      ) {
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

    if (unknownToolName !== null) {
      // K040-R1: the executor already parked the task in
      // `waiting_input` and sent the user the unknown-outcome notice.
      return 'waiting_input'
    }

    if (notApprovedTool) {
      return this.finishWithPlainReply({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        text: this.calls.approvalText(locale, 'withdrawnNotice'),
        toStatus: 'failed',
        outcome: 'failed',
      })
    }

    if (refusedToolName !== null) {
      // APR-06: a password/secret share is refused outright — no
      // approval is asked and nothing executes.
      return this.finishWithPlainReply({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        text: this.calls.approvalText(locale, 'refusedNotice'),
        toStatus: 'failed',
        outcome: 'failed',
      })
    }

    if (parkedToolName !== null) {
      const text = this.turnText(locale, 'approvalPending')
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
            await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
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
            this.calls.logStale(conversationId, task.id, 'limit_step')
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

    return this.finishWithModelReply({
      userId,
      conversationId,
      taskId: task.id,
      handle,
      actor,
      identity,
      finalText,
      conversationKind: conversation.kind,
      userMessageIds: pending.map((message) => message.id),
      externalMessageId: finalExternalMessageId,
    })
  }

  /**
   * Completed reply (shared by the main loop and the K040 resume
   * continuation): the fencing transaction locks the conversation
   * row first (R2), then re-checks currency, appends the reply,
   * transitions the task, and records the transition step — a
   * takeover committing mid-transaction serializes behind the row
   * lock and is caught by the check that follows it. Telegram text
   * already streamed during the leg; other channels get the queued
   * final send here.
   */
  private async finishWithModelReply(args: {
    userId: string
    conversationId: string
    taskId: string
    handle: ConversationLockHandle
    actor: Actor
    identity: OutboundIdentity | null
    finalText: string
    conversationKind?: string | null
    userMessageIds?: readonly string[] | null
    externalMessageId?: string | null
  }): Promise<RunTurnOutcome> {
    const { userId, conversationId, taskId, handle, actor, identity, finalText } = args
    let sentMessage: Message | null = null
    try {
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, taskId)
        const reply = await this.conversations.appendMessage(
          actor,
          {
            conversationId,
            role: 'assistant',
            inputType: 'text',
            content: finalText,
            channel: identity?.channel ?? null,
            work: this.calls.works.get(handle)?.finish('done'),
          },
          trx
        )
        sentMessage = reply
        if (args.externalMessageId) {
          await this.messages.setExternalMessageId(
            userId,
            reply.id,
            reply.createdAt,
            args.externalMessageId,
            identity?.channel ?? undefined,
            trx
          )
        }
        const moved = await this.runRepository.transitionTask(
          userId,
          taskId,
          ['running'],
          'completed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (moved) {
          await this.calls.appendTransitionRow(trx, userId, taskId, 'running', 'completed')
          // K044 extraction (MEM-04): main/side/channel turns only —
          // never `temporary` (PRV-03) — enqueued through the outbox
          // in this same transaction (DAC-41) with the stable
          // per-run job id so a redelivery dedupes at the queue.
          // Only the winning completion transition enqueues.
          const burstUserMessageIds = args.userMessageIds
          if (
            (args.conversationKind === 'main' ||
              args.conversationKind === 'side' ||
              args.conversationKind === 'channel') &&
            burstUserMessageIds &&
            burstUserMessageIds.length > 0
          ) {
            await this.outbox.add(
              userId,
              memoryExtractionJob.name,
              {
                userId,
                conversationId,
                runId: taskId,
                userMessageIds: [...burstUserMessageIds],
                assistantMessageId: reply.id,
              },
              trx,
              { attempts: 2, jobId: `memory-extract-${taskId}` }
            )
          }
        }
      })
    } catch (error) {
      if (error instanceof StaleTurnSignal) {
        this.calls.logStale(conversationId, taskId, 'before_append')
        return 'stale'
      }
      throw error
    }

    await this.cleanupTurnAttachmentTemps(
      userId,
      conversationId,
      taskId,
      args.userMessageIds ?? null
    )

    if (identity && identity.channel !== 'telegram') {
      await this.outbound
        .send(identity, finalText, { kind: 'reply', sourceMessage: sentMessage ?? undefined })
        .catch((error: unknown) => this.calls.logDeliveryFailure(conversationId, taskId, error))
    }
    return 'completed'
  }

  /**
   * K040 resume (AG-04): continues a task parked in
   * `waiting_approval` after the owner's decision. Fence currency is
   * re-checked first (K039-Q2): a fenced-out parked step is marked
   * `skipped` and the newer turn owns the conversation. Rejected /
   * withdrawn / expired approvals resume the task as a failed-step
   * outcome with an honest localized message and never execute.
   * Approved executions re-verify the payload hash against the
   * step's current input (APR-15): a mismatch refuses execution,
   * marks the step `skipped`, and queues a FRESH approval for the
   * current payload (standing bypassed — it must be asked).
   */
  async resumeParkedTurn(input: { taskId: string; approvalId: string }): Promise<RunTurnOutcome> {
    const approval = await this.approvals.findApprovalById(input.approvalId)
    if (!approval || approval.taskId !== input.taskId) {
      return 'noop'
    }
    const userId = approval.userId
    const task = await this.runRepository.findTaskByIdForUser(userId, input.taskId)
    if (!task) {
      return 'noop'
    }
    const conversationId = task.conversationId

    const handle = await this.lockService.acquire(conversationId)
    if (!handle) {
      return 'lock_busy'
    }
    const stopRenewal = this.lockService.startAutoRenewal(handle)
    try {
      this.collectWork(userId, conversationId, handle)
      return await this.showingOutcome(userId, conversationId, () =>
        this.resumeParkedTurnLocked({
          approvalId: input.approvalId,
          userId,
          task,
          handle,
        })
      )
    } finally {
      stopRenewal()
      try {
        await this.lockService.release(handle)
      } catch (error) {
        logger.use('app').warn(
          {
            conversationId,
            taskId: input.taskId,
            reason: 'conversation_lock_release_failed',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Conversation lock release failed after the resume finished'
        )
      }
    }
  }

  private async resumeParkedTurnLocked(args: {
    approvalId: string
    userId: string
    task: Task
    handle: ConversationLockHandle
  }): Promise<RunTurnOutcome> {
    const { userId, task, handle } = args
    const conversationId = task.conversationId
    const approval = await this.approvals.findApprovalById(args.approvalId)
    if (!approval) {
      return 'noop'
    }
    const step = await this.runRepository.findStepByIdForUser(userId, approval.taskStepId)
    if (!step) {
      return 'noop'
    }
    const actor: Actor = { userId, via: 'job' }
    const conversation = await this.conversations.getConversationForUser(userId, conversationId)
    const identity = conversation.channelIdentityId
      ? await this.outbound.findOutboundIdentityById(userId, conversation.channelIdentityId)
      : null
    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? 'en'
    const throughMessageId =
      typeof task.plan?.throughMessageId === 'string' ? task.plan.throughMessageId : null

    // K039-Q2 fence contract: a newer task owns this conversation —
    // the parked step is skipped and the fresh turn answers instead.
    if (!(await this.calls.isFenceCurrent(handle, userId, conversationId, task.id))) {
      this.calls.logStale(conversationId, task.id, 'resume_fence')
      await db.transaction(async (trx) => {
        await this.runRepository.transitionStep(
          userId,
          step.id,
          ['pending'],
          { status: 'skipped', output: { approval: 'stale_fenced' } },
          trx
        )
        const moved = await this.runRepository.transitionTask(
          userId,
          task.id,
          ['waiting_approval'],
          'failed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (moved) {
          await this.calls.appendTransitionRow(trx, userId, task.id, 'waiting_approval', 'failed')
        }
      })
      return 'stale'
    }
    // Only now: an overtaken turn has nothing to show, and nothing to end it.
    this.calls.showActivity(userId, 'thinking')

    // K040-R2 re-entry recovery: a crash after the step transitioned
    // to `executing` leaves the outcome unknowable — mark it
    // `unknown`, park in waiting_input with the user notice, and
    // never re-execute. A crash after success recording continues
    // the loop from the stored output instead of no-oping.
    if (step.status === 'executing') {
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        await this.runRepository.transitionStep(
          userId,
          step.id,
          ['executing'],
          { status: 'unknown', output: { approval: 'unknown_outcome' } },
          trx
        )
      })
      await this.calls.finishUnknownOutcome({
        handle,
        userId,
        conversationId,
        taskId: task.id,
        actor,
        identity,
        locale,
        toolName: step.toolName ?? approval.actionType,
      })
      return 'waiting_input'
    }

    if (step.status === 'succeeded' && approval.status === 'approved') {
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        const moved = await this.runRepository.transitionTask(
          userId,
          task.id,
          ['waiting_approval', 'running'],
          'running',
          {},
          trx
        )
        if (moved) {
          await this.calls.appendTransitionRow(trx, userId, task.id, 'waiting_approval', 'running')
        }
      })
      return this.continueAfterApprovedTool({
        userId,
        conversationId,
        taskId: task.id,
        handle,
        actor,
        identity,
        locale,
        recipient,
        conversationKind: conversation.kind,
        thinking: conversation.thinkingLevel,
        toolName: step.toolName ?? approval.actionType,
        toolCallId: this.callIdFromStepKey(task.id, step.idempotencyKey),
        toolInput: isPlainRecord(step.input) ? step.input : {},
        toolOutput: step.output ?? null,
        userMessageIds: throughMessageId ? [throughMessageId] : null,
      })
    }

    if (approval.status === 'pending' || approval.status === 'edited') {
      // No live decision yet (edited: the successor approval owns the
      // park; its own resume job will run when it is decided).
      return 'noop'
    }

    if (
      approval.status === 'rejected' ||
      approval.status === 'withdrawn' ||
      approval.status === 'expired'
    ) {
      if (step.status !== 'pending') {
        return 'noop'
      }
      const key =
        approval.status === 'rejected'
          ? 'rejectedNotice'
          : approval.status === 'withdrawn'
            ? 'withdrawnNotice'
            : 'expiredNotice'
      const text = this.calls.approvalText(locale, key)
      let sentMessage: Message | null = null
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        await this.runRepository.transitionStep(
          userId,
          step.id,
          ['pending'],
          { status: 'skipped', output: { approval: approval.status } },
          trx
        )
        sentMessage = await this.conversations.appendMessage(
          actor,
          {
            conversationId,
            role: 'assistant',
            inputType: 'text',
            content: text,
            channel: identity?.channel ?? null,
          },
          trx
        )
        const moved = await this.runRepository.transitionTask(
          userId,
          task.id,
          ['waiting_approval'],
          'failed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (moved) {
          await this.calls.appendTransitionRow(trx, userId, task.id, 'waiting_approval', 'failed')
        }
      })
      if (identity) {
        await this.outbound
          .send(identity, text, { kind: 'reply', sourceMessage: sentMessage ?? undefined })
          .catch((error: unknown) => this.calls.logDeliveryFailure(conversationId, task.id, error))
      }
      return 'failed'
    }

    // Approved: re-verify the hash against the step's CURRENT input.
    const stepInput = isPlainRecord(step.input) ? step.input : {}
    if (!this.approvals.payloadMatchesApproval(approval, stepInput)) {
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        await this.runRepository.transitionStep(
          userId,
          step.id,
          ['pending'],
          { status: 'skipped', output: { approval: 'hash_mismatch' } },
          trx
        )
      })
      await this.approvals.requestApproval(actor, {
        taskId: task.id,
        stepId: step.id,
        actionType: approval.actionType,
        display: {
          where: approval.targetAccount,
          to: approval.recipient,
          amountMinor: approval.amountMinor !== null ? Number(approval.amountMinor) : null,
          currency: approval.currency,
          reversible: approval.reversible,
        },
        payload: stepInput,
        bypassStanding: true,
      })
      const text = this.calls.approvalText(locale, 'hashMismatchNotice')
      let sentMessage: Message | null = null
      try {
        await db.transaction(async (trx) => {
          await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
          sentMessage = await this.conversations.appendMessage(
            actor,
            {
              conversationId,
              role: 'assistant',
              inputType: 'text',
              content: text,
              channel: identity?.channel ?? null,
            },
            trx
          )
        })
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.calls.logStale(conversationId, task.id, 'resume_hash_mismatch')
          return 'stale'
        }
        throw error
      }
      if (identity) {
        await this.outbound
          .send(identity, text, { kind: 'reply', sourceMessage: sentMessage ?? undefined })
          .catch((error: unknown) => this.calls.logDeliveryFailure(conversationId, task.id, error))
      }
      return 'parked'
    }

    if (
      step.status !== 'pending' &&
      !(
        step.status === 'skipped' &&
        isPlainRecord(step.output) &&
        step.output.approval === 'hash_mismatch'
      )
    ) {
      return 'noop'
    }

    // Back to running, then execute the approved step on its own row.
    await db.transaction(async (trx) => {
      await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
      const moved = await this.runRepository.transitionTask(
        userId,
        task.id,
        ['waiting_approval'],
        'running',
        {},
        trx
      )
      if (moved) {
        await this.calls.appendTransitionRow(trx, userId, task.id, 'waiting_approval', 'running')
      }
    })

    const limits = await this.runLimits.getSettings()
    const tool = step.toolName ? this.toolRegistry.get(step.toolName) : undefined
    let executed: ToolExecutionResult
    try {
      executed = await this.calls.executeApprovedStep({
        tool,
        stepId: step.id,
        payload: isPlainRecord(approval.payload) ? approval.payload : stepInput,
        userId,
        conversationId,
        taskId: task.id,
        handle,
        toolTimeoutMs: limits.toolTimeoutMs,
        allowSkipped: step.status === 'skipped',
        approvalId: approval.id,
        actor,
        identity,
        locale,
        toolName: step.toolName ?? approval.actionType,
      })
      this.calls.works.get(handle)?.endStep(hasFailed(executed.output) ? 'failed' : 'done')
    } catch (error) {
      if (error instanceof StaleTurnSignal) {
        this.calls.logStale(conversationId, task.id, 'resume_execute')
        return 'stale'
      }
      throw error
    }

    if (executed.unknownOutcome) {
      // K040-R1: the executor already stopped the turn — no leg runs.
      return 'waiting_input'
    }

    if (executed.notApprovedStatus !== undefined) {
      // K040-R4: withdrawn/not-approved between the resume read and
      // the execution claim — never executed; land the honest stop.
      const text = this.calls.approvalText(locale, 'withdrawnNotice')
      let sentMessage: Message | null = null
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, task.id)
        await this.runRepository.transitionStep(
          userId,
          step.id,
          ['pending', 'skipped'],
          {
            status: 'skipped',
            output: {
              approval: executed.notApprovedStatus === 'withdrawn' ? 'withdrawn' : 'not_approved',
            },
          },
          trx
        )
        sentMessage = await this.conversations.appendMessage(
          actor,
          {
            conversationId,
            role: 'assistant',
            inputType: 'text',
            content: text,
            channel: identity?.channel ?? null,
          },
          trx
        )
        const moved = await this.runRepository.transitionTask(
          userId,
          task.id,
          ['running'],
          'failed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (moved) {
          await this.calls.appendTransitionRow(trx, userId, task.id, 'running', 'failed')
        }
      })
      if (identity) {
        await this.outbound
          .send(identity, text, { kind: 'reply', sourceMessage: sentMessage ?? undefined })
          .catch((error: unknown) => this.calls.logDeliveryFailure(conversationId, task.id, error))
      }
      return 'failed'
    }

    return this.continueAfterApprovedTool({
      userId,
      conversationId,
      taskId: task.id,
      handle,
      actor,
      identity,
      locale,
      recipient,
      conversationKind: conversation.kind,
      thinking: conversation.thinkingLevel,
      toolName: step.toolName ?? approval.actionType,
      toolCallId: this.callIdFromStepKey(task.id, step.idempotencyKey),
      toolInput: stepInput,
      toolOutput: executed.output,
      userMessageIds: throughMessageId ? [throughMessageId] : null,
    })
  }

  /**
   * Model-leg continuation after an approved execution (K040): the
   * history is rebuilt, the approved call + its tool result are
   * appended synthetically, and the loop runs legs with the same
   * helpers as the main loop — including parking a further
   * sensitive call back into `waiting_approval`.
   */
  private async continueAfterApprovedTool(args: {
    userId: string
    conversationId: string
    taskId: string
    handle: ConversationLockHandle
    actor: Actor
    identity: OutboundIdentity | null
    locale: string
    recipient: { timezone: string } | null
    conversationKind: string
    thinking: ThinkingLevel
    toolName: string
    toolCallId: string
    toolInput: Record<string, unknown>
    toolOutput: unknown
    userMessageIds?: readonly string[] | null
  }): Promise<RunTurnOutcome> {
    const { userId, conversationId, taskId, handle, actor, identity, locale } = args
    const limits = await this.runLimits.getSettings()
    const deadlineMs = this.nowFn() + limits.turnTimeoutMs
    const askAlways = (await this.theme.getDefaultAskLevel(userId)) === 'always'
    const { systemText, ...offered } = await this.context.assembleSystemText(
      userId,
      locale,
      args.recipient,
      conversationId,
      {
        kind: args.conversationKind,
        queryText: null,
      },
      { channel: identity?.channel ?? null, asksAlways: askAlways }
    )
    const messages = await this.buildMessages(
      userId,
      conversationId,
      args.conversationKind,
      systemText
    )
    messages.push({
      role: 'assistant',
      content: [
        {
          type: 'tool-call' as const,
          toolCallId: args.toolCallId,
          toolName: args.toolName,
          input: args.toolInput,
        },
      ],
    })
    messages.push({
      role: 'tool',
      content: [
        {
          type: 'tool-result' as const,
          toolCallId: args.toolCallId,
          toolName: args.toolName,
          output: args.toolOutput,
        },
      ],
    })

    const turn: AssistantToolTurn = {
      channel: identity?.channel ?? null,
      asksAlways: askAlways,
      ...offered,
    }
    const pinnedTools = await this.pinnedTools.getPinnedTools(userId)
    const loadedCategories = await this.calls.seedLoadedCategories(userId, conversationId, taskId, {
      includeCurrentTaskSteps: true,
      extraToolNames: [args.toolName],
    })
    let stepsUsed = 0
    let tokensUsed = 0
    let legIndex = 0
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
      if (limitHit()) {
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          text: this.turnText(locale, 'limitReached'),
          toStatus: 'completed',
          outcome: 'completed',
        })
      }
      if (!(await this.calls.isFenceCurrent(handle, userId, conversationId, taskId))) {
        this.calls.logStale(conversationId, taskId, 'resume_before_leg')
        return 'stale'
      }

      const tools = this.toolRegistry.definitions(turn, loadedCategories, pinnedTools)
      let leg: LegResult
      try {
        leg = await this.streamLeg({
          userId,
          conversationId,
          identity,
          messages,
          taskId,
          tools,
          handle,
          thinking: args.thinking,
        })
      } catch (error) {
        stepsUsed++
        try {
          await db.transaction(async (trx) => {
            await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, taskId)
            await this.appendModelStep(
              userId,
              taskId,
              legIndex,
              { textLength: 0, toolCalls: [] },
              'failed',
              sanitizeError(error),
              trx
            )
          })
        } catch (appendError) {
          if (appendError instanceof StaleTurnSignal) {
            this.calls.logStale(conversationId, taskId, 'resume_after_failed_leg')
            return 'stale'
          }
          throw appendError
        }
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          text: this.turnText(locale, 'unavailable'),
          toStatus: 'failed',
          outcome: 'failed',
        })
      }
      stepsUsed++
      if (leg.usage) {
        tokensUsed += leg.usage.inputTokens + leg.usage.outputTokens
      }
      try {
        await db.transaction(async (trx) => {
          await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, taskId)
          await this.appendModelStep(
            userId,
            taskId,
            legIndex,
            { textLength: leg.text.length, toolCalls: leg.toolCalls.map((call) => call.name) },
            'succeeded',
            null,
            trx
          )
        })
      } catch (appendError) {
        if (appendError instanceof StaleTurnSignal) {
          this.calls.logStale(conversationId, taskId, 'resume_after_leg')
          return 'stale'
        }
        throw appendError
      }

      if (leg.toolCalls.length === 0) {
        if (leg.text.trim() === '') {
          return this.finishWithPlainReply({
            userId,
            conversationId,
            taskId,
            handle,
            actor,
            identity,
            text: this.turnText(locale, 'unavailable'),
            toStatus: 'failed',
            outcome: 'failed',
          })
        }
        return this.finishWithModelReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          finalText: leg.text,
          conversationKind: args.conversationKind,
          userMessageIds: args.userMessageIds ?? null,
          externalMessageId: leg.externalMessageId ?? null,
        })
      }

      messages.push({
        role: 'assistant',
        content: [
          ...(leg.text.trim() !== '' ? [{ type: 'text' as const, text: leg.text }] : []),
          ...leg.toolCalls.map((call) => ({
            type: 'tool-call' as const,
            toolCallId: call.id,
            toolName: call.name,
            input: call.args,
          })),
        ],
      })

      const toolResults: Array<{ toolCallId: string; toolName: string; output: unknown }> = []
      let parkedName: string | null = null
      let refusedName: string | null = null
      let unknownName: string | null = null
      let notApprovedCall = false
      try {
        for (const call of leg.toolCalls) {
          const tool = this.toolRegistry.get(call.name)
          const sensitive = await classifyValidatedCall(tool, call.args, {
            userId,
            conversationId,
            taskId,
            signal: new AbortController().signal,
          })
          const isolated =
            !sensitive && tool !== undefined && toolExecutionKind(tool) === 'isolated'
          if (
            parkedName !== null ||
            refusedName !== null ||
            unknownName !== null ||
            notApprovedCall
          ) {
            stepsUsed++
            await db.transaction(async (trx) => {
              await this.calls.assertFenceCurrent(trx, handle, userId, conversationId, taskId)
              await this.runRepository.appendStep(
                {
                  userId,
                  taskId,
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
          if (sensitive || (askAlways && !tool?.neverAsks)) {
            stepsUsed++
            const handled = await this.calls.handleSensitiveCall({
              tool,
              call,
              userId,
              conversationId,
              taskId,
              handle,
              sensitive,
              isolated,
              toolTimeoutMs: limits.toolTimeoutMs,
              actor,
              identity,
              locale,
            })
            if (handled.kind === 'parked') {
              parkedName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'approval_required' },
              })
            } else if (handled.kind === 'unknown') {
              unknownName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'tool_unknown_outcome' },
              })
            } else if (handled.kind === 'not_approved') {
              notApprovedCall = true
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'approval_not_approved' },
              })
            } else if (handled.kind === 'refused') {
              refusedName = call.name
              toolResults.push({
                toolCallId: call.id,
                toolName: call.name,
                output: { error: 'password_sharing_refused' },
              })
            } else {
              this.calls.absorbLoadedCategories(call.name, handled.output, loadedCategories)
              toolResults.push({ toolCallId: call.id, toolName: call.name, output: handled.output })
            }
            continue
          }
          stepsUsed++
          const result = await this.calls.runToolStep({
            tool: tool as AssistantTool,
            call,
            userId,
            conversationId,
            taskId,
            toolTimeoutMs: limits.toolTimeoutMs,
            handle,
            attachmentMessageIds: await this.calls.attachmentIdsForTask(
              userId,
              conversationId,
              taskId
            ),
            actor,
            identity,
            locale,
            screenControl: offered.screenControl,
          })
          if (result.unknownOutcome) {
            unknownName = call.name
          }
          this.calls.absorbLoadedCategories(call.name, result.output, loadedCategories)
          toolResults.push({ toolCallId: call.id, toolName: call.name, output: result.output })
        }
      } catch (error) {
        if (error instanceof StaleTurnSignal) {
          this.calls.logStale(conversationId, taskId, 'resume_during_tools')
          return 'stale'
        }
        throw error
      }

      if (unknownName !== null) {
        // K040-R1: executor already parked in waiting_input + noticed.
        return 'waiting_input'
      }
      if (notApprovedCall) {
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          text: this.calls.approvalText(locale, 'withdrawnNotice'),
          toStatus: 'failed',
          outcome: 'failed',
        })
      }
      if (parkedName !== null) {
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          text: this.turnText(locale, 'approvalPending'),
          toStatus: null,
          outcome: 'parked',
        })
      }
      if (refusedName !== null) {
        return this.finishWithPlainReply({
          userId,
          conversationId,
          taskId,
          handle,
          actor,
          identity,
          text: this.calls.approvalText(locale, 'refusedNotice'),
          toStatus: 'failed',
          outcome: 'failed',
        })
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
  }

  private callIdFromStepKey(taskId: string, idempotencyKey: string | null): string {
    const prefix = `turn:${taskId}:`
    if (idempotencyKey && idempotencyKey.startsWith(prefix)) {
      return idempotencyKey.slice(prefix.length)
    }
    return idempotencyKey ?? 'approved-call'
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
    thinking: ThinkingLevel
  }): Promise<LegResult> {
    const work = this.calls.works.get(args.handle)
    const stream = await this.gateway.streamText({
      userId: args.userId,
      messages: args.messages,
      taskId: args.taskId,
      sessionId: args.conversationId,
      tools: args.tools,
      thinking: args.thinking,
      onThinking: (thought) => work?.think(thought),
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
    // K089 (RT-01..04): dashboard-side turns (no channel identity)
    // stream their draft to the open page over LiveUpdates instead of
    // the Telegram snapshot queue — throttled to one broadcast per
    // DRAFT_EVERY_MS, the fence check included in that throttle, and silent
    // once fenced out. The page replaces the draft with the stored
    // message on conversationChanged (fired at the final append).
    let lastDraftAtMs = 0
    let draftFencedOut = false
    // K091: telegram turns stream drafts to the site too, beside the
    // Telegram snapshot queue; other channels keep the queue only.
    const draftEligible = args.identity === null || args.identity.channel === 'telegram'
    try {
      for await (const chunk of stream.textStream) {
        if (text === '') {
          work?.endStep()
        }
        text += chunk
        // R1: the fence guard also runs at the snapshot push site —
        // once this turn is fenced out, nothing more reaches the
        // channel (consumption continues silently so the leg's
        // promises settle; post-leg guards abort the turn).
        if (queue && !fencedOut) {
          if (
            await this.calls.isFenceCurrent(
              args.handle,
              args.userId,
              args.conversationId,
              args.taskId
            )
          ) {
            queue.push(text)
          } else {
            fencedOut = true
          }
        }
        if (draftEligible && !draftFencedOut) {
          const nowMs = this.nowFn()
          if (nowMs - lastDraftAtMs >= DRAFT_EVERY_MS) {
            lastDraftAtMs = nowMs
            if (
              await this.calls.isFenceCurrent(
                args.handle,
                args.userId,
                args.conversationId,
                args.taskId
              )
            ) {
              this.liveUpdates.conversationDraft(
                args.userId,
                args.conversationId,
                args.taskId,
                text
              )
            } else {
              draftFencedOut = true
            }
          }
        }
      }
    } catch (error) {
      streamError = error
    }
    work?.endStep()
    queue?.finish()

    let deliveryExternalMessageId: string | null = null
    if (delivery) {
      const outcome = await delivery
      if (outcome.ok) {
        deliveryExternalMessageId = outcome.value.externalMessageId || null
      } else if (!(outcome.error instanceof EmptyStreamError)) {
        this.calls.logDeliveryFailure(args.conversationId, args.taskId, outcome.error)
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
    return { text, toolCalls, usage, externalMessageId: deliveryExternalMessageId }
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
    let sentMessage: Message | null = null
    try {
      await db.transaction(async (trx) => {
        await this.calls.assertFenceCurrent(
          trx,
          args.handle,
          args.userId,
          args.conversationId,
          args.taskId
        )
        sentMessage = await this.conversations.appendMessage(
          args.actor,
          {
            conversationId: args.conversationId,
            role: 'assistant',
            inputType: 'text',
            content: args.text,
            channel: args.identity?.channel ?? null,
            work: this.calls.works
              .get(args.handle)
              ?.finish(args.outcome === 'failed' ? 'failed' : 'done'),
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
            await this.calls.appendTransitionRow(
              trx,
              args.userId,
              args.taskId,
              'running',
              args.toStatus
            )
          }
        }
      })
    } catch (error) {
      if (error instanceof StaleTurnSignal) {
        this.calls.logStale(args.conversationId, args.taskId, 'before_append')
        return 'stale'
      }
      throw error
    }

    await this.cleanupTurnAttachmentTemps(args.userId, args.conversationId, args.taskId)

    if (args.identity) {
      await this.outbound
        .send(args.identity, args.text, { kind: 'reply', sourceMessage: sentMessage ?? undefined })
        .catch((error: unknown) =>
          this.calls.logDeliveryFailure(args.conversationId, args.taskId, error)
        )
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

    const replyIds = [
      ...new Set(
        history
          .map((m) => m.replyToMessageId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      ),
    ]
    const messageIds = history.map((m) => m.id)
    const [quotedRows, reactionRows] = await Promise.all([
      this.conversations.getMessagesByIds(userId, replyIds),
      this.conversations.getReactionsForMessages(userId, messageIds),
    ])
    const quotedById = new Map(quotedRows.map((row) => [row.id, row]))
    const reactionsByMsg = new Map<
      string,
      Array<{ actor: string; emoji: string | null; fallback: string }>
    >()
    for (const row of reactionRows) {
      const list = reactionsByMsg.get(row.messageId) ?? []
      list.push({ actor: row.actor, emoji: row.emoji, fallback: row.fallback })
      reactionsByMsg.set(row.messageId, list)
    }

    const folded: string[] = []
    const messages: AiGatewayMessage[] = []
    for (const message of history) {
      let content = message.content?.trim() ?? ''
      // K051 R2: an attachment's status line always rides along —
      // captioned files get caption AND summary/marker; only the
      // short line ever enters a prompt, never bytes/full text.
      if (message.role === 'user' && message.inputType === 'file') {
        const summaryLine = attachmentSummaryText(message)
        if (summaryLine !== null) {
          content = content === '' ? summaryLine : `${content}\n${summaryLine}`
        }
      }
      // K083 / OVR-50: attach replied-to message context as data.
      if (message.role === 'user' && content !== '') {
        if (message.replyToMessageId) {
          const quoted = quotedById.get(message.replyToMessageId)
          if (quoted?.content) {
            content = formatReplyContext({
              role: quoted.role,
              time: quoted.createdAt,
              text: quoted.content,
              userMessage: content,
            })
          }
        } else if (message.replyQuote) {
          content = formatReplyContext({
            role: 'user',
            time: null,
            text: message.replyQuote,
            userMessage: content,
          })
        }
      }
      // K084 / OVR-52: append reaction marker when present.
      const msgReactions = reactionsByMsg.get(message.id)
      if (msgReactions && msgReactions.length > 0 && content !== '') {
        content = `${content}\n${formatReactionMarker(msgReactions)}`
      }
      if (content === '') {
        continue
      }
      if (message.role === 'system') {
        folded.push(content)
      } else {
        messages.push({
          role: message.role as 'user' | 'assistant',
          content,
        })
      }
    }
    const systemText =
      folded.length > 0 ? `${baseSystemText}\n\n${folded.join('\n\n')}` : baseSystemText
    messages.unshift({ role: 'system', content: systemText })
    return messages
  }

  /**
   * K051 R6: bounded wait for chat-attachment understanding
   * to reach a terminal status. Only real ingest stubs (file_id
   * stamped, non-terminal status) wait; legacy shapes proceed at
   * once. On timeout the turn proceeds with the pending marker.
   */
  private async waitForAttachmentReadiness(userId: string, pending: Message[]): Promise<Message[]> {
    const isWaiting = (message: Message): boolean => {
      if (message.inputType !== 'file') {
        return false
      }
      const summary = message.attachmentSummary as Record<string, unknown> | null
      // K090: web uploads carry `source: 'upload'` instead of a telegram
      // file_id; both shapes wait for a terminal understanding status.
      const isStaged = typeof summary?.file_id === 'string' || summary?.source === 'upload'
      return isStaged && ATTACHMENT_TERMINAL_STATUSES[attachmentStatus(message) ?? ''] !== true
    }
    if (!pending.some(isWaiting)) {
      return pending
    }
    let deadlineMs = Date.now() + LONGEST_ATTACHMENT_WAIT_MS
    let current = pending
    let waiting = pending.filter(isWaiting).length
    while (Date.now() < deadlineMs) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      current = await this.pendingUserMessages(userId, pending[0].conversationId)
      const left = current.filter(isWaiting).length
      if (left === 0) {
        break
      }
      if (left < waiting) {
        deadlineMs = Date.now() + LONGEST_ATTACHMENT_WAIT_MS
      }
      waiting = left
    }
    return current
  }

  /**
   * K051 R5 post-turn cleanup: chat temp bytes + staging for this
   * turn's attachments die when the turn completes. Best-effort —
   * the 24h orphan sweeper is the backstop, never the mechanism.
   */
  private async cleanupTurnAttachmentTemps(
    userId: string,
    conversationId: string,
    taskId: string,
    knownIds?: readonly string[] | null
  ): Promise<void> {
    try {
      const ids =
        knownIds && knownIds.length > 0
          ? knownIds
          : await this.calls.attachmentIdsForTask(userId, conversationId, taskId)
      if (ids.length > 0) {
        await this.understanding.cleanupChatAttachmentTemp(ids, userId)
      }
    } catch (error) {
      logger.use('app').warn(
        {
          conversationId,
          taskId,
          reason: 'chat_temp_cleanup_failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Chat attachment temp cleanup failed; orphan sweeper will retry'
      )
    }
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

  private turnText(locale: string, key: string, params?: Record<string, string>): string {
    return i18nManager.locale(locale).t(`common.assistant.turns.${key}`, params)
  }
}
