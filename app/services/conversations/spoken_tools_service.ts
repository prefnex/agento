import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AssistantToolRegistry from '#agent/tools/registry'
import type { AiToolCall, AiToolDefinition } from '#contracts/ai_gateway'
import {
  LOAD_TOOLS_TOOL_NAME,
  TOOL_CATEGORY_CATALOG,
  toolExecutionKind,
  type AssistantToolTurn,
} from '#contracts/assistant_tool'
import type { ScreenControlAvailability } from '#contracts/screen_control'
import { memoryExtractionJob } from '#jobs/memory/memory_extraction_job'
import type Task from '#models/task'
import RunRepository from '#repositories/conversations/run_repository'
import type { Actor } from '#services/actor'
import ThemeService from '#services/appearance/theme_service'
import ConversationLockService, {
  type ConversationLockHandle,
} from '#services/conversations/conversation_lock_service'
import ConversationService from '#services/conversations/conversation_service'
import PinnedToolsService from '#services/conversations/pinned_tools_service'
import ToolCallService, {
  classifyValidatedCall,
  isPlainRecord,
} from '#services/conversations/tool_call_service'
import TurnContextService from '#services/conversations/turn_context_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import OutboxService from '#services/queue/outbox_service'
import RunLimitSettingsService from '#services/settings/run_limit_settings_service'

/** Calls a tool that `load_tools` explained: an open session cannot be given new tools. */
export const USE_TOOL = 'use_tool'
/** A turn recalls memories for each message; a voice conversation is opened once. */
export const RECALL_TOOL = 'recall_memories'

const ALL_CATEGORIES = TOOL_CATEGORY_CATALOG.map(({ id }) => id)
/** A written turn in the same chat may hold it for a while; the user is listening. */
const LOCK_WAIT_MS = 10_000
const LOCK_POLL_MS = 200

const SPOKEN_TOOLS: readonly AiToolDefinition[] = [
  {
    name: USE_TOOL,
    description: `Runs a tool that \`${LOAD_TOOLS_TOOL_NAME}\` explained. Load its category first, then pass its name and its arguments as its parameters describe them.`,
    parametersSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The name of the loaded tool.' },
        arguments: {
          type: 'string',
          description: 'The arguments of the tool, as a JSON object in text.',
        },
      },
      required: ['name', 'arguments'],
      additionalProperties: false,
    },
  },
  {
    name: RECALL_TOOL,
    description:
      'Searches what you remember about the user: facts, people, preferences and things they told you before. Use it before you say that you do not know something about them.',
    parametersSchema: {
      type: 'object',
      properties: { about: { type: 'string', description: 'What to look for, in a few words.' } },
      required: ['about'],
      additionalProperties: false,
    },
  },
]

export interface SpokenRequest {
  /** Which of the user's sentences it is for. Each has its own limit of steps (AG-16). */
  sentence: number
  /** The sentence's message, once it is written in the chat. */
  messageId: () => Promise<string | null>
}

/** One open conversation that works with the assistant's tools. */
export interface SpokenTools {
  systemText: string
  tools: AiToolDefinition[]
  /** Never rejects: what went wrong is an answer the model can speak about. */
  use(call: AiToolCall, request: SpokenRequest): Promise<unknown>
  /** Ends its task, and keeps what was said in memory as a written turn does. */
  close(said: { userMessageIds: string[]; answerId: string | null }): Promise<void>
}

interface Opened {
  actor: Actor
  conversationId: string
  locale: string
  /** A temporary chat knows nothing that was remembered (PRV-03). */
  recalls: boolean
  turn: AssistantToolTurn & { screenControl: ScreenControlAvailability }
  /** The task its steps belong to, while it is the newest of the chat. */
  taskId: string | null
  sentence: number
  steps: number
}

function parseArguments(value: unknown): Record<string, unknown> {
  if (isPlainRecord(value)) return value
  try {
    const parsed: unknown = JSON.parse(String(value))
    return isPlainRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * The assistant's tools in the hands of the voice model (T308 LVC-06, LVC-17).
 * Every call goes through the code of a written turn, so what is sensitive
 * waits for the button whatever the model does (AG-03, P005 ACC-34).
 */
@inject()
export default class SpokenToolsService {
  constructor(
    private calls: ToolCallService,
    private context: TurnContextService,
    private registry: AssistantToolRegistry,
    private pinnedTools: PinnedToolsService,
    private theme: ThemeService,
    private limits: RunLimitSettingsService,
    private locks: ConversationLockService,
    private runs: RunRepository,
    private conversations: ConversationService,
    private memories: MemoryRecallService,
    private outbox: OutboxService
  ) {}

  async open(
    { userId, deviceId }: Actor,
    conversationId: string,
    { locale, timezone }: { locale: string; timezone: string }
  ): Promise<SpokenTools> {
    const [conversation, askLevel, pinned] = await Promise.all([
      this.conversations.getConversationForUser(userId, conversationId),
      this.theme.getDefaultAskLevel(userId),
      this.pinnedTools.getPinnedTools(userId),
    ])
    const where = { channel: null, asksAlways: askLevel === 'always' }
    const { systemText, ...offered } = await this.context.assembleSystemText(
      userId,
      locale,
      { timezone },
      conversationId,
      { kind: conversation.kind, queryText: null },
      where,
      deviceId,
      true
    )
    const opened: Opened = {
      actor: { userId, via: 'job' },
      conversationId,
      locale,
      recalls: conversation.kind !== 'temporary',
      turn: { ...where, ...offered },
      taskId: null,
      sentence: -1,
      steps: 0,
    }
    // One after the other, as in a written turn, whatever the model asks at once.
    let last: Promise<unknown> = Promise.resolve()
    return {
      systemText,
      tools: [
        ...this.registry.definitions(opened.turn, [], pinned),
        ...SPOKEN_TOOLS.filter(({ name }) => name !== RECALL_TOOL || opened.recalls),
      ],
      use: (call, request) => {
        const answer = last.then(() => this.use(opened, call, request))
        last = answer
        return answer
      },
      close: async (said) => {
        await last
        await this.close(opened, said)
      },
    }
  }

  private async use(opened: Opened, asked: AiToolCall, request: SpokenRequest): Promise<unknown> {
    const { userId } = opened.actor
    try {
      if (asked.name === RECALL_TOOL && opened.recalls) {
        const found = await this.memories.recall(userId, String(asked.args.about ?? ''))
        return { memories: found.map(({ type, content }) => ({ type, content })) }
      }
      const call =
        asked.name === USE_TOOL
          ? {
              id: asked.id,
              name: String(asked.args.name ?? ''),
              args: parseArguments(asked.args.arguments),
            }
          : asked
      const offered = this.registry.definitions(opened.turn, ALL_CATEGORIES)
      if (!offered.some(({ name }) => name === call.name)) {
        return { error: 'unknown_tool' }
      }
      const answer = await this.holdingChat(opened, (handle) =>
        this.run(opened, call, request, handle)
      )
      return answer ?? { error: 'assistant_is_busy_in_this_chat' }
    } catch (error) {
      logger
        .use('app')
        .warn(
          { err: error, userId, conversationId: opened.conversationId, tool: asked.name },
          'A tool call of a voice conversation failed'
        )
      return { error: 'tool_failed' }
    }
  }

  private async run(
    opened: Opened,
    call: AiToolCall,
    request: SpokenRequest,
    handle: ConversationLockHandle
  ): Promise<unknown> {
    const { actor, conversationId, locale, turn } = opened
    const { userId } = actor
    const { maxStepsPerTurn, toolTimeoutMs } = await this.limits.getSettings()
    if (opened.sentence !== request.sentence) {
      opened.sentence = request.sentence
      opened.steps = 0
    }
    if (opened.steps >= maxStepsPerTurn) {
      return { error: 'limit_reached' }
    }
    opened.steps += 1

    const task = await this.currentTask(opened)
    const tool = this.registry.get(call.name)!
    const sensitive = await classifyValidatedCall(tool, call.args, {
      userId,
      conversationId,
      taskId: task.id,
      signal: new AbortController().signal,
    })
    const common = {
      tool,
      call,
      userId,
      conversationId,
      taskId: task.id,
      handle,
      toolTimeoutMs,
      actor,
      identity: null,
      locale,
    }

    if (!sensitive && (!turn.asksAlways || tool.neverAsks)) {
      const { output } = await this.calls.runToolStep({
        ...common,
        screenControl: turn.screenControl,
      })
      this.calls.showActivity(userId, null)
      return this.withSchemas(opened, call.name, output)
    }

    // A second one would leave the task with two, and the first would be lost.
    if (task.status === 'waiting_approval') {
      return {
        error: 'another_approval_is_waiting',
        next: 'Ask the user to press the button of the first one on the screen, then try again.',
      }
    }
    // What they asked for stands in the chat above the card that asks them.
    const messageId = await request.messageId()
    if (messageId) {
      await this.runs.updateTaskPlan(userId, task.id, {
        triggerMessageId: messageId,
        throughMessageId: messageId,
      })
    }
    const handled = await this.calls.handleSensitiveCall({
      ...common,
      sensitive,
      isolated: !sensitive && toolExecutionKind(tool) === 'isolated',
    })
    this.calls.showActivity(userId, handled.kind === 'parked' ? 'approval' : null)
    switch (handled.kind) {
      case 'parked':
        return {
          status: 'waiting_for_approval',
          next: 'Nothing was done yet. Tell the user to press the button on the screen.',
        }
      case 'refused':
        return { error: 'password_sharing_refused' }
      case 'unknown':
        return { error: 'tool_unknown_outcome' }
      case 'not_approved':
        return { error: 'approval_not_approved' }
      case 'executed':
        return this.withSchemas(opened, call.name, handled.output)
    }
  }

  /** What `load_tools` loaded, in full, because the session itself stays as it was. */
  private withSchemas({ turn }: Opened, name: string, output: unknown): unknown {
    if (name !== LOAD_TOOLS_TOOL_NAME || !isPlainRecord(output)) {
      return output
    }
    const loaded = new Set<string>()
    this.calls.absorbLoadedCategories(name, output, loaded)
    const tools = this.registry
      .definitions(turn, loaded, [])
      .filter((tool) => loaded.has(this.registry.get(tool.name)?.category ?? ''))
    return {
      outcome: output.outcome,
      use_with: USE_TOOL,
      tools: tools.map(({ name: id, description, parametersSchema }) => ({
        name: id,
        description,
        parameters: parametersSchema,
      })),
    }
  }

  /**
   * The conversation's own task while it is the newest of the chat and open,
   * so an approval that waits on it stays valid (K039-Q2), and a new one after.
   */
  private async currentTask(opened: Opened): Promise<Task> {
    const { conversationId } = opened
    const { userId } = opened.actor
    return db.transaction(async (trx) => {
      await this.runs.lockConversationRow(userId, conversationId, trx)
      const latest = await this.runs.findLatestTaskForConversation(userId, conversationId, trx)
      if (
        latest &&
        latest.id === opened.taskId &&
        (latest.status === 'running' || latest.status === 'waiting_approval')
      ) {
        return latest
      }
      await this.calls.closeAbandonedTurns(trx, userId, conversationId)
      const task = await this.runs.createTask({ userId, conversationId, plan: {} }, trx)
      await this.calls.appendTransitionRow(trx, userId, task.id, 'queued', 'running')
      opened.taskId = task.id
      return task
    })
  }

  private async close(
    opened: Opened,
    { userMessageIds, answerId }: { userMessageIds: string[]; answerId: string | null }
  ): Promise<void> {
    const { actor, conversationId } = opened
    const { userId } = actor
    const through = userMessageIds.at(-1)
    if (!through && !opened.taskId) return
    await this.holdingChat(opened, async () => {
      const latest = await this.runs.findLatestTaskForConversation(userId, conversationId)
      // An approval that waits is not touched: its button still works.
      if (latest?.status === 'waiting_approval') return
      const task = await this.currentTask(opened)
      await db.transaction(async (trx) => {
        if (through) {
          await this.runs.updateTaskPlan(
            userId,
            task.id,
            { triggerMessageId: userMessageIds[0], throughMessageId: through },
            trx
          )
        }
        const moved = await this.runs.transitionTask(
          userId,
          task.id,
          ['running'],
          'completed',
          { finishedAt: DateTime.now() },
          trx
        )
        if (!moved) return
        await this.calls.appendTransitionRow(trx, userId, task.id, 'running', 'completed')
        if (through && answerId) {
          await this.outbox.add(
            userId,
            memoryExtractionJob.name,
            {
              userId,
              conversationId,
              runId: task.id,
              userMessageIds,
              assistantMessageId: answerId,
            },
            trx,
            { attempts: 2, jobId: `memory-extract-${task.id}` }
          )
        }
      })
    })
  }

  /** Runs with the chat's lock, or gives null when a written turn keeps it. */
  private async holdingChat<T>(
    { conversationId }: Opened,
    work: (handle: ConversationLockHandle) => Promise<T>
  ): Promise<T | null> {
    const deadline = Date.now() + LOCK_WAIT_MS
    let handle = await this.locks.acquire(conversationId)
    while (!handle && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS))
      handle = await this.locks.acquire(conversationId)
    }
    if (!handle) return null
    const stopRenewal = this.locks.startAutoRenewal(handle)
    try {
      return await work(handle)
    } finally {
      stopRenewal()
      await this.locks.release(handle).catch((error: unknown) => {
        logger.use('app').warn({ err: error, conversationId }, 'A chat lock was not released')
      })
    }
  }
}
