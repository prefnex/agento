import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import AssistantToolRegistry from '#agent/tools/registry'
import { isSensitiveTool, resolveToolSensitive } from '#contracts/assistant_tool'
import ConversationService, {
  type TaskStatus,
  type TaskStepKind,
} from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import OutboxService from '#services/queue/outbox_service'
import { TASK_DISPATCH_JOB_NAME, taskDispatchJobId } from '#services/approvals/approval_service'
import type { Actor } from '#services/actor'
import TaskNotFoundException from '#exceptions/tasks/task_not_found_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import InvalidTaskTransitionException from '#exceptions/tasks/invalid_task_transition_exception'
import TaskCapExceededException from '#exceptions/tasks/task_cap_exceeded_exception'

/** One planner-emitted step (K052): the model plans, this service persists. */
export interface PlannerStepInput {
  kind: TaskStepKind
  toolName?: string | null
  title: string
  input?: Record<string, unknown> | null
  /**
   * The planner's own sensitivity guess. Accepted for shape parity
   * with the tool schema but NEVER authoritative: the registry
   * classification (or the `approval` kind) decides, so a hint can
   * never downgrade a sensitive tool (AG-02).
   */
  sensitiveHint?: boolean
  /** Planner indexes (0-based) this step depends on; stored in the plan only. */
  dependsOnIndexes?: number[]
}

export interface PlanTaskInput {
  title: string
  goalId?: string | null
  conversationId: string
  steps: PlannerStepInput[]
  /** TSK-04: long/hard-to-undo plans the planner flags for review. */
  requiresReview?: boolean
  /** Optional planner time estimate (seconds); refused when over the cap. */
  estimatedSeconds?: number
  /** Simple assumptions (TSK-05) announced with the plan. */
  assumptions?: string[]
}

export interface UpdateTaskInput {
  title?: string
  steps?: PlannerStepInput[]
  requiresReview?: boolean
  estimatedSeconds?: number
  assumptions?: string[]
}

export interface PlanTaskResult {
  taskId: string
  status: TaskStatus
  stepCount: number
  needsReview: boolean
  hasInputStep: boolean
  outcome: 'queued' | 'waiting_input'
}

export interface TaskStepView {
  id: string
  seq: number
  kind: string
  title: string
  toolName: string | null
  sensitive: boolean
  status: string
  dependsOnIndexes: number[]
  createdAt: string | null
}

export interface TaskView {
  id: string
  title: string | null
  status: string
  pausedReason: string | null
  goalId: string | null
  conversationId: string
  createdAt: string | null
  startedAt: string | null
  finishedAt: string | null
  currentStepTitle: string | null
  tools: string[]
  steps: TaskStepView[]
  resultSummary: string | null
}

/** Per-task caps (TSK-15) + retry attempts (TSK-09), instance settings. */
export interface TaskCaps {
  maxSteps: number
  maxSeconds: number
  maxStepAttempts: number
  /** K053-R12: instance cost ceiling in USD; null = unset/unlimited. */
  maxCostUsd: number | null
  /** K053-R12: default per-user concurrency when plans don't narrow it. */
  concurrencyDefault: number | null
}

const TASK_STEP_KINDS: readonly TaskStepKind[] = ['model', 'tool', 'input', 'approval']

export const DEFAULT_TASK_CAPS: TaskCaps = {
  maxSteps: 25,
  maxSeconds: 14_400,
  maxStepAttempts: 3,
  maxCostUsd: null,
  concurrencyDefault: null,
}

/**
 * Caps storage (K052 Database changes): three instance-setting keys
 * — `task_max_steps`, `task_max_seconds`, `task_step_max_attempts` —
 * each holding jsonb `{ value: number }`. Anything missing or out of
 * range falls back to the TSK-15/TSK-09 starting defaults. Read
 * fresh on every plan (never cached, DAC-45); the Cloud plan
 * narrowing (BG-04) reads the same keys later.
 */
async function resolveTaskCaps(store: InstanceSettingStoreService): Promise<TaskCaps> {
  const pick = async (key: string, fallback: number, min: number, max: number) => {
    const record = await store.read(key)
    const raw = record?.value.value
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max
      ? raw
      : fallback
  }
  const costRecord = await store.read('task_max_cost_usd')
  const costRaw = costRecord?.value.value
  const concurrencyRecord = await store.read('task_concurrency_default')
  const concurrencyRaw = concurrencyRecord?.value.value
  return {
    maxSteps: await pick('task_max_steps', DEFAULT_TASK_CAPS.maxSteps, 1, 1_000),
    maxSeconds: await pick('task_max_seconds', DEFAULT_TASK_CAPS.maxSeconds, 60, 604_800),
    maxStepAttempts: await pick('task_step_max_attempts', DEFAULT_TASK_CAPS.maxStepAttempts, 1, 20),
    // K053-R12: 0/absent/malformed cost = unset (no cost cap).
    maxCostUsd:
      typeof costRaw === 'number' && Number.isFinite(costRaw) && costRaw > 0 ? costRaw : null,
    concurrencyDefault:
      typeof concurrencyRaw === 'number' &&
      Number.isInteger(concurrencyRaw) &&
      concurrencyRaw >= 1 &&
      concurrencyRaw <= 50
        ? concurrencyRaw
        : null,
  }
}

interface PlannedStep {
  index: number
  kind: TaskStepKind
  toolName: string | null
  title: string
  sensitive: boolean
  dependsOnIndexes: number[]
  input: Record<string, unknown> | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Task planning (K052, P012 TSK-02..05/08/15): turns planner output
 * into `tasks` + `task_steps` rows through the conversations
 * doorway (ARC-31 — that module owns the rows). Sensitivity comes
 * from the tool registry, never the planner. A plan with any
 * sensitive step, a planner `requiresReview` flag, or an `input`
 * step (missing critical info, TSK-05) parks `waiting_input` and is
 * presented in chat with a `{type:'task', id}` card (TSK-04);
 * all-readonly plans queue immediately. Execution is K053 — this
 * service only creates, plans, presents and manages statuses.
 */
@inject()
export default class TaskPlanningService {
  constructor(
    private conversations: ConversationService,
    private goals: GoalService,
    private registry: AssistantToolRegistry,
    private capStore: InstanceSettingStoreService,
    private activity: ActivityService,
    private recipients: UserRecipientService,
    private outbox: OutboxService
  ) {}

  /** Current instance caps (TSK-15); K053 reads the same snapshot shape. */
  async getCaps(): Promise<TaskCaps> {
    return resolveTaskCaps(this.capStore)
  }

  /**
   * Admin caps editor write (K052-R4): persists the three
   * instance-setting keys in their `{value}` jsonb shape through
   * the settings doorway, with an activity entry. Bounds were
   * validated by the HTTP validator; out-of-range stored values
   * still fall back to defaults on read (`resolveTaskCaps`).
   */
  async saveCaps(actor: Actor, caps: TaskCaps): Promise<TaskCaps> {
    await db.transaction(async (trx) => {
      await this.capStore.upsert('task_max_steps', { value: caps.maxSteps }, null, trx)
      await this.capStore.upsert('task_max_seconds', { value: caps.maxSeconds }, null, trx)
      await this.capStore.upsert(
        'task_step_max_attempts',
        { value: caps.maxStepAttempts },
        null,
        trx
      )
      // K053-R12: optional caps are removed when unset so the read
      // side falls back to the unlimited default.
      if (caps.maxCostUsd !== null) {
        await this.capStore.upsert('task_max_cost_usd', { value: caps.maxCostUsd }, null, trx)
      } else {
        await this.capStore.remove('task_max_cost_usd', trx)
      }
      if (caps.concurrencyDefault !== null) {
        await this.capStore.upsert(
          'task_concurrency_default',
          { value: caps.concurrencyDefault },
          null,
          trx
        )
      } else {
        await this.capStore.remove('task_concurrency_default', trx)
      }
      await this.activity.append(
        actor,
        {
          action: 'settings.task_caps_updated',
          decisionSource: actor.via === 'admin' ? 'instance_admin' : 'user',
          result: 'success',
          params: {
            taskMaxSteps: caps.maxSteps,
            taskMaxSeconds: caps.maxSeconds,
            taskStepMaxAttempts: caps.maxStepAttempts,
          },
        },
        trx
      )
    })
    return caps
  }

  /**
   * Validate + normalize planner steps: kinds, tool existence in the
   * registry, dependency indexes, and registry-authoritative
   * sensitivity. Throws typed refusals; persists nothing.
   */
  private async validateSteps(
    actor: Actor,
    conversationId: string,
    steps: PlannerStepInput[]
  ): Promise<PlannedStep[]> {
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new InvalidTaskPlanException('empty_steps')
    }
    const planned: PlannedStep[] = []
    for (const [index, step] of steps.entries()) {
      const title = typeof step.title === 'string' ? step.title.trim() : ''
      if (!title) {
        throw new InvalidTaskPlanException('missing_title')
      }
      if (!TASK_STEP_KINDS.includes(step.kind)) {
        throw new InvalidTaskPlanException('invalid_kind')
      }
      const toolName =
        typeof step.toolName === 'string' && step.toolName.trim() ? step.toolName.trim() : null
      if (step.kind === 'tool' && !toolName) {
        throw new InvalidTaskPlanException('missing_tool_name')
      }
      let sensitive = false
      if (toolName) {
        const tool = this.registry.get(toolName)
        if (!tool) {
          throw new InvalidTaskPlanException('unknown_tool', toolName)
        }
        // K064-R2: dynamic classifiers (INT-31) are authoritative at
        // plan time too — validate-then-classify (R3); malformed args
        // keep the static classification and fail at execution.
        if (tool.classifySensitivity) {
          try {
            const validated: unknown = await tool.parametersValidator.validate(step.input ?? {})
            sensitive = await resolveToolSensitive(
              tool,
              {
                userId: actor.userId,
                conversationId,
                taskId: '',
                signal: new AbortController().signal,
                gatedConnectionId:
                  isRecord(step.input) && typeof step.input.connectionId === 'string'
                    ? step.input.connectionId
                    : undefined,
              },
              isRecord(validated) ? validated : {}
            )
          } catch {
            sensitive = isSensitiveTool(tool)
          }
        } else {
          sensitive = isSensitiveTool(tool)
        }
      }
      if (step.kind === 'approval') {
        sensitive = true
      }
      const dependsOnIndexes = step.dependsOnIndexes ?? []
      for (const dep of dependsOnIndexes) {
        if (!Number.isInteger(dep) || dep < 0 || dep >= steps.length || dep === index) {
          throw new InvalidTaskPlanException('invalid_dependency')
        }
      }
      if (step.input !== undefined && step.input !== null && !isRecord(step.input)) {
        throw new InvalidTaskPlanException('invalid_input')
      }
      planned.push({
        index,
        kind: step.kind,
        toolName,
        title,
        sensitive,
        dependsOnIndexes: [...dependsOnIndexes],
        input: step.input ?? null,
      })
    }
    return planned
  }

  private assertWithinCaps(caps: TaskCaps, stepCount: number, estimatedSeconds?: number): void {
    if (stepCount > caps.maxSteps) {
      throw new TaskCapExceededException('max_steps', caps.maxSteps, stepCount)
    }
    if (estimatedSeconds !== undefined) {
      if (!Number.isInteger(estimatedSeconds) || estimatedSeconds < 0) {
        throw new InvalidTaskPlanException('invalid_estimate')
      }
      if (estimatedSeconds > caps.maxSeconds) {
        throw new TaskCapExceededException('max_seconds', caps.maxSeconds, estimatedSeconds)
      }
    }
  }

  private buildPlan(input: {
    title: string
    steps: PlannedStep[]
    requiresReview: boolean
    estimatedSeconds?: number
    assumptions?: string[]
    caps: TaskCaps
  }): Record<string, unknown> {
    return {
      source: 'planner',
      version: 1,
      title: input.title,
      requiresReview: input.requiresReview,
      ...(input.estimatedSeconds !== undefined ? { estimatedSeconds: input.estimatedSeconds } : {}),
      ...(input.assumptions?.length ? { assumptions: input.assumptions } : {}),
      caps: {
        maxSteps: input.caps.maxSteps,
        maxSeconds: input.caps.maxSeconds,
        maxStepAttempts: input.caps.maxStepAttempts,
        maxCostUsd: input.caps.maxCostUsd,
        concurrencyDefault: input.caps.concurrencyDefault,
      },
      steps: input.steps.map((step) => ({
        index: step.index,
        kind: step.kind,
        toolName: step.toolName,
        title: step.title,
        sensitive: step.sensitive,
        dependsOnIndexes: step.dependsOnIndexes,
        input: step.input,
      })),
    }
  }

  private stepRecords(steps: PlannedStep[]) {
    return steps.map((step) => ({
      kind: step.kind,
      toolName: step.toolName,
      sensitive: step.sensitive,
      input: step.input,
      status: 'pending' as const,
      // K053: planner dependencies persist as step UUIDs — an
      // explicit empty list stays empty (independent step); the
      // sequential default applies only to rows with no plan data.
      dependsOnIndexes: step.dependsOnIndexes,
    }))
  }

  private needsReviewFor(steps: PlannedStep[], requiresReview: boolean): boolean {
    return (
      requiresReview ||
      steps.some((step) => step.sensitive) ||
      steps.some((s) => s.kind === 'input')
    )
  }

  /** Localized plan presentation text (chat card body; titles only). */
  private async planPresentation(
    userId: string,
    title: string,
    steps: PlannedStep[],
    assumptions: string[] | undefined,
    hasInputStep: boolean
  ): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    const t = (key: string, params?: Record<string, unknown>) =>
      i18nManager.locale(recipient?.locale ?? 'en').t(key, params)
    const lines = [t('tasks.planReview.heading', { title })]
    steps.forEach((step, i) => {
      lines.push(`${i + 1}. ${step.title}`)
    })
    for (const assumption of assumptions ?? []) {
      lines.push(t('tasks.planReview.assumption', { text: assumption }))
    }
    lines.push(t(hasInputStep ? 'tasks.planReview.inputNeeded' : 'tasks.planReview.confirm'))
    return lines.join('\n')
  }

  private async appendPlanCard(
    actor: Actor,
    conversationId: string,
    taskId: string,
    text: string,
    trx: Parameters<ConversationService['appendMessage']>[2]
  ): Promise<void> {
    await this.conversations.appendMessage(
      actor,
      {
        conversationId,
        role: 'assistant',
        inputType: 'text',
        content: text,
        card: { type: 'task', id: taskId },
      },
      trx
    )
  }

  /** Persist a planner output as a new planned task (TSK-03/04/05). */
  async planTask(actor: Actor, input: PlanTaskInput): Promise<PlanTaskResult> {
    const title = input.title?.trim()
    if (!title) {
      throw new InvalidTaskPlanException('missing_title')
    }
    const caps = await this.getCaps()
    const steps = await this.validateSteps(actor, input.conversationId, input.steps)
    this.assertWithinCaps(caps, steps.length, input.estimatedSeconds)
    if (input.goalId) {
      // Foreign/unknown goals 404 before anything is persisted.
      await this.goals.getForUser(actor.userId, input.goalId)
    }
    const hasInputStep = steps.some((step) => step.kind === 'input')
    const needsReview = this.needsReviewFor(steps, input.requiresReview === true)
    const status: TaskStatus = needsReview ? 'waiting_input' : 'queued'
    const plan = this.buildPlan({
      title,
      steps,
      requiresReview: input.requiresReview === true,
      estimatedSeconds: input.estimatedSeconds,
      assumptions: input.assumptions,
      caps,
    })
    const presentation = needsReview
      ? await this.planPresentation(actor.userId, title, steps, input.assumptions, hasInputStep)
      : null

    const task = await db.transaction(async (trx) => {
      const created = await this.conversations.createPlannedTask(
        {
          userId: actor.userId,
          conversationId: input.conversationId,
          title,
          goalId: input.goalId ?? null,
          status,
          startedAt: null,
          plan,
        },
        this.stepRecords(steps),
        trx
      )
      if (presentation) {
        await this.appendPlanCard(actor, input.conversationId, created.id, presentation, trx)
      }
      await this.activity.append(
        actor,
        {
          action: 'task.created',
          decisionSource: 'user',
          result: 'success',
          params: { taskId: created.id, stepCount: steps.length, status },
          taskId: created.id,
        },
        trx
      )
      if (needsReview) {
        await this.activity.append(
          actor,
          {
            action: 'task.plan_presented',
            decisionSource: 'user',
            result: 'success',
            params: { taskId: created.id, stepCount: steps.length },
            taskId: created.id,
          },
          trx
        )
      }
      // K053: immediately-runnable plans wake the background runner
      // through the outbox in the creation transaction (DAC-22);
      // review/input plans dispatch on resume instead.
      if (status === 'queued') {
        await this.outbox.add(actor.userId, TASK_DISPATCH_JOB_NAME, { taskId: created.id }, trx, {
          jobId: taskDispatchJobId(created.id),
        })
      }
      return created
    })

    return {
      taskId: task.id,
      status,
      stepCount: steps.length,
      needsReview,
      hasInputStep,
      outcome: needsReview ? 'waiting_input' : 'queued',
    }
  }

  /** One owned planned task row (structural view); foreign ids 404. */
  async getTaskForUser(userId: string, taskId: string) {
    const task = await this.conversations.findTaskForUser(userId, taskId)
    if (!task) {
      throw new TaskNotFoundException()
    }
    return task
  }

  /** Status read for tools/dashboard (TSK-08): ids, counts, current step. */
  async getTaskStatus(userId: string, taskId: string): Promise<TaskView> {
    const task = await this.getTaskForUser(userId, taskId)
    const steps = await this.conversations.findStepsForTask(userId, taskId)
    return this.toView(task, steps)
  }

  /** Every owned task in the given states as dashboard views, newest first. */
  async listTaskViews(userId: string, statuses: readonly TaskStatus[]): Promise<TaskView[]> {
    const tasks = await this.conversations.listTasksForUserByStatuses(userId, statuses)
    return Promise.all(
      tasks.map(async (task) => {
        const steps = await this.conversations.findStepsForTask(userId, task.id)
        return this.toView(task, steps)
      })
    )
  }

  private toView(
    task: {
      id: string
      title: string | null
      status: string
      pausedReason: string | null
      goalId: string | null
      conversationId: string
      createdAt: { toISO(): string | null }
      startedAt: { toISO(): string | null } | null
      finishedAt: { toISO(): string | null } | null
      plan: unknown
    },
    steps: Array<{
      id: string
      seq: number
      kind: string
      toolName: string | null
      sensitive: boolean
      status: string
      input: unknown
      createdAt: { toISO(): string | null }
    }>
  ): TaskView {
    const planSteps = isRecord(task.plan) && Array.isArray(task.plan.steps) ? task.plan.steps : []
    const views: TaskStepView[] = steps.map((step) => {
      const planned = isRecord(planSteps[step.seq - 1])
        ? (planSteps[step.seq - 1] as Record<string, unknown>)
        : null
      const inputTitle =
        isRecord(step.input) && typeof step.input.title === 'string' ? step.input.title : null
      const title =
        (planned && typeof planned.title === 'string' ? planned.title : null) ??
        inputTitle ??
        step.toolName ??
        step.kind
      return {
        id: step.id,
        seq: step.seq,
        kind: step.kind,
        title,
        toolName: step.toolName,
        sensitive: step.sensitive,
        status: step.status,
        dependsOnIndexes:
          planned && Array.isArray(planned.dependsOnIndexes)
            ? (planned.dependsOnIndexes as number[])
            : [],
        createdAt: step.createdAt?.toISO() ?? null,
      }
    })
    const current = views.find((step) => step.status === 'pending' || step.status === 'executing')
    const tools = [...new Set(views.map((s) => s.toolName).filter((n): n is string => !!n))]
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      pausedReason: task.pausedReason,
      goalId: task.goalId,
      conversationId: task.conversationId,
      createdAt: task.createdAt?.toISO() ?? null,
      startedAt: task.startedAt?.toISO() ?? null,
      finishedAt: task.finishedAt?.toISO() ?? null,
      currentStepTitle: current?.title ?? null,
      tools,
      steps: views,
      resultSummary:
        isRecord(task.plan) && typeof task.plan.resultSummary === 'string'
          ? task.plan.resultSummary
          : null,
    }
  }

  /**
   * Re-plan a not-yet-started task (TSK-08 edit): steps are replaced
   * wholesale and caps/review rules re-validated. Only `queued` /
   * `waiting_input` planner tasks with every step still pending.
   */
  async updateTask(actor: Actor, taskId: string, input: UpdateTaskInput): Promise<PlanTaskResult> {
    const existing = await this.getTaskForUser(actor.userId, taskId)
    if (existing.status !== 'queued' && existing.status !== 'waiting_input') {
      throw new InvalidTaskTransitionException('not_editable')
    }
    if (!isRecord(existing.plan) || existing.plan.source !== 'planner') {
      throw new InvalidTaskTransitionException('not_planned_task')
    }
    const currentSteps = await this.conversations.findStepsForTask(actor.userId, taskId)
    if (currentSteps.some((step) => step.status !== 'pending')) {
      throw new InvalidTaskTransitionException('not_editable')
    }

    const caps = await this.getCaps()
    const title = input.title?.trim() ? input.title.trim() : (existing.title ?? '')
    let steps: PlannedStep[]
    let requiresReview: boolean
    if (input.steps !== undefined) {
      steps = await this.validateSteps(actor, existing.conversationId, input.steps)
      requiresReview = input.requiresReview === true
    } else {
      // Re-derive normalized steps from the stored plan (seq order).
      const planSteps = Array.isArray(existing.plan.steps) ? existing.plan.steps : []
      steps = currentSteps.map((step, i) => {
        const planned = isRecord(planSteps[i]) ? planSteps[i] : {}
        return {
          index: i,
          kind: step.kind as TaskStepKind,
          toolName: step.toolName,
          title:
            typeof planned.title === 'string'
              ? planned.title
              : typeof (step.input as Record<string, unknown> | null)?.title === 'string'
                ? ((step.input as Record<string, unknown>).title as string)
                : (step.toolName ?? step.kind),
          sensitive: step.sensitive,
          dependsOnIndexes: Array.isArray(planned.dependsOnIndexes)
            ? (planned.dependsOnIndexes as number[])
            : [],
          input: isRecord(step.input) ? step.input : null,
        }
      })
      requiresReview = input.requiresReview ?? existing.plan.requiresReview === true
    }

    // K052-R5: caps (incl. the time estimate) gate EVERY update
    // branch — a title-only edit carrying an over-cap estimate is
    // refused before anything is persisted.
    this.assertWithinCaps(caps, steps.length, input.estimatedSeconds)

    const hasInputStep = steps.some((step) => step.kind === 'input')
    const needsReview = this.needsReviewFor(steps, requiresReview)
    const newStatus: TaskStatus = needsReview ? 'waiting_input' : 'queued'
    const plan = this.buildPlan({
      title,
      steps,
      requiresReview,
      estimatedSeconds: input.estimatedSeconds,
      assumptions: input.assumptions,
      caps,
    })

    await db.transaction(async (trx) => {
      if (input.title?.trim()) {
        await this.conversations.updateTaskTitle(actor.userId, taskId, title, trx)
      }
      if (input.steps !== undefined) {
        await this.conversations.replacePlannedSteps(
          actor.userId,
          taskId,
          this.stepRecords(steps),
          trx
        )
      }
      await this.conversations.updateTaskPlan(actor.userId, taskId, plan, trx)
      if (newStatus !== existing.status) {
        const moved = await this.conversations.transitionTaskStatus(
          actor.userId,
          taskId,
          [existing.status as TaskStatus],
          newStatus,
          {},
          trx
        )
        if (!moved) {
          throw new InvalidTaskTransitionException('status_changed')
        }
      }
      if (
        newStatus === 'waiting_input' &&
        (input.steps !== undefined || newStatus !== existing.status)
      ) {
        const text = await this.planPresentation(
          actor.userId,
          title,
          steps,
          input.assumptions,
          hasInputStep
        )
        await this.appendPlanCard(actor, existing.conversationId, taskId, text, trx)
      }
      await this.activity.append(
        actor,
        {
          action: 'task.updated',
          decisionSource: 'user',
          result: 'success',
          params: { taskId, stepCount: steps.length, status: newStatus },
          taskId,
        },
        trx
      )
    })

    return {
      taskId,
      status: newStatus,
      stepCount: steps.length,
      needsReview,
      hasInputStep,
      outcome: newStatus === 'waiting_input' ? 'waiting_input' : 'queued',
    }
  }

  /** Pause from queued/waiting_approval-agnostic active states (TSK-08). */
  async pauseTask(actor: Actor, taskId: string): Promise<TaskStatus> {
    return db.transaction(async (trx) => {
      const moved = await this.conversations.transitionTaskStatus(
        actor.userId,
        taskId,
        ['queued', 'waiting_input', 'running'],
        'paused',
        { pausedReason: 'user' },
        trx
      )
      if (!moved) {
        const task = await this.conversations.findTaskForUser(actor.userId, taskId, trx)
        if (!task) {
          throw new TaskNotFoundException()
        }
        throw new InvalidTaskTransitionException('not_pausable')
      }
      await this.activity.append(
        actor,
        {
          action: 'task.paused',
          decisionSource: 'user',
          result: 'success',
          params: { taskId },
          taskId,
        },
        trx
      )
      return 'paused' as TaskStatus
    })
  }

  /**
   * Resume: `paused → queued`; `waiting_input → queued` only with
   * an explicit plan confirmation (the dashboard resume button and
   * a chat-confirmed plan both pass `confirmPlan: true`).
   * K052-R7: the gate derives from the STORED PLAN (requiresReview,
   * any sensitive step, any input step), not the current status —
   * a sensitive plan paused out of `waiting_input` still requires
   * confirmation to resume.
   */
  async resumeTask(
    actor: Actor,
    taskId: string,
    options: { confirmPlan?: boolean } = {}
  ): Promise<TaskStatus> {
    return db.transaction(async (trx) => {
      const task = await this.conversations.findTaskForUser(actor.userId, taskId, trx)
      if (!task) {
        throw new TaskNotFoundException()
      }
      const from = task.status as TaskStatus
      const plan = isRecord(task.plan) ? task.plan : null
      const planSteps =
        plan && plan.source === 'planner' && Array.isArray(plan.steps) ? plan.steps : []
      const planNeedsReview =
        plan?.source === 'planner' &&
        (plan.requiresReview === true ||
          planSteps.some(
            (step) => isRecord(step) && (step.sensitive === true || step.kind === 'input')
          ))
      if (planNeedsReview && options.confirmPlan !== true) {
        throw new InvalidTaskTransitionException('plan_confirmation_required')
      }
      if (from !== 'paused' && from !== 'waiting_input') {
        throw new InvalidTaskTransitionException('not_resumable')
      }
      const moved = await this.conversations.transitionTaskStatus(
        actor.userId,
        taskId,
        [from],
        'queued',
        { pausedReason: null },
        trx
      )
      if (!moved) {
        throw new InvalidTaskTransitionException('status_changed')
      }
      await this.activity.append(
        actor,
        {
          action: 'task.resumed',
          decisionSource: 'user',
          result: 'success',
          params: { taskId, fromStatus: from },
          taskId,
        },
        trx
      )
      // K053: a resumed task wakes the runner in the same transaction.
      await this.outbox.add(actor.userId, TASK_DISPATCH_JOB_NAME, { taskId }, trx, {
        jobId: taskDispatchJobId(taskId),
      })
      return 'queued' as TaskStatus
    })
  }

  /** Cancel from any non-terminal state; never un-executes a step (TSK-08). */
  async cancelTask(actor: Actor, taskId: string): Promise<TaskStatus> {
    return db.transaction(async (trx) => {
      const moved = await this.conversations.transitionTaskStatus(
        actor.userId,
        taskId,
        ['queued', 'running', 'waiting_approval', 'waiting_input', 'paused'],
        'cancelled',
        { finishedAt: DateTime.now() },
        trx
      )
      if (!moved) {
        const task = await this.conversations.findTaskForUser(actor.userId, taskId, trx)
        if (!task) {
          throw new TaskNotFoundException()
        }
        throw new InvalidTaskTransitionException('not_cancellable')
      }
      // K053/TSK-08: open steps are skipped; executed steps stand.
      await this.conversations.skipPendingStepsForTask(actor.userId, taskId, trx)
      await this.activity.append(
        actor,
        {
          action: 'task.cancelled',
          decisionSource: 'user',
          result: 'success',
          params: { taskId },
          taskId,
        },
        trx
      )
      return 'cancelled' as TaskStatus
    })
  }
}
