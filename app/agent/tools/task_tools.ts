import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService, { type PlannerStepInput } from '#services/tasks/task_planning_service'
import type { Actor } from '#services/actor'
import GoalNotFoundException from '#exceptions/tasks/goal_not_found_exception'
import GoalCategoryNotFoundException from '#exceptions/tasks/goal_category_not_found_exception'
import GoalCategoryDisabledException from '#exceptions/tasks/goal_category_disabled_exception'
import InvalidGoalRequestException from '#exceptions/tasks/invalid_goal_request_exception'
import TaskNotFoundException from '#exceptions/tasks/task_not_found_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import InvalidTaskTransitionException from '#exceptions/tasks/invalid_task_transition_exception'
import TaskCapExceededException from '#exceptions/tasks/task_cap_exceeded_exception'

export interface TaskToolDeps {
  goals: GoalService
  planning: TaskPlanningService
}

export type TaskToolDepsResolver = () => Promise<TaskToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveTaskToolDepsFromContainer(): Promise<TaskToolDeps> {
  return {
    goals: await app.container.make(GoalService),
    planning: await app.container.make(TaskPlanningService),
  }
}

function actorFor(ctx: AssistantToolContext): Actor {
  return { userId: ctx.userId, via: 'channel' }
}

function asSteps(raw: unknown): PlannerStepInput[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.map((entry) => {
    const step = (entry ?? {}) as Record<string, unknown>
    return {
      kind: step.kind as PlannerStepInput['kind'],
      toolName: typeof step.toolName === 'string' ? step.toolName : null,
      title: typeof step.title === 'string' ? step.title : '',
      input:
        typeof step.input === 'object' && step.input !== null && !Array.isArray(step.input)
          ? (step.input as Record<string, unknown>)
          : null,
      sensitiveHint: typeof step.sensitiveHint === 'boolean' ? step.sensitiveHint : undefined,
      dependsOnIndexes: Array.isArray(step.dependsOnIndexes)
        ? (step.dependsOnIndexes as number[])
        : undefined,
    }
  })
}

function planErrorOutcome(error: unknown): Record<string, unknown> | null {
  if (error instanceof TaskCapExceededException) {
    return { outcome: 'over_cap', reason: error.reason, limit: error.limit, actual: error.actual }
  }
  if (error instanceof InvalidTaskPlanException) {
    return {
      outcome: 'invalid_plan',
      reason: error.reason,
      ...(error.toolName ? { toolName: error.toolName } : {}),
    }
  }
  if (error instanceof GoalNotFoundException) {
    return { outcome: 'goal_not_found' }
  }
  if (error instanceof TaskNotFoundException) {
    return { outcome: 'not_found' }
  }
  if (error instanceof InvalidTaskTransitionException) {
    return { outcome: 'invalid_transition', reason: error.reason }
  }
  return null
}

const stepSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['model', 'tool', 'input', 'approval'] },
    toolName: { type: 'string' },
    title: { type: 'string' },
    input: { type: 'object' },
    sensitiveHint: { type: 'boolean' },
    dependsOnIndexes: { type: 'array', items: { type: 'integer' } },
  },
  required: ['kind', 'title'],
  additionalProperties: false,
}

const stepValidator = vine.object({
  kind: vine.enum(['model', 'tool', 'input', 'approval'] as const),
  toolName: vine.string().trim().minLength(1).maxLength(120).optional(),
  title: vine.string().trim().minLength(1).maxLength(500),
  input: vine.any().optional(),
  sensitiveHint: vine.boolean().optional(),
  dependsOnIndexes: vine.array(vine.number().withoutDecimals().min(0)).maxLength(50).optional(),
})

/**
 * `create_goal` (K052, TSK-14): persists a goal under a ready
 * category (by key); the assistant converses the details with the
 * user, the tool only stores. Non-sensitive inline.
 */
export class CreateGoalTool implements AssistantTool {
  name = 'create_goal'
  category = 'tasks' as const
  summary = 'Create a user goal under a category'
  description =
    'Create a goal under a ready category (health, relationships, finance, work, interests, productivity, other). The category is required; converse the details with the user around this call.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      categoryKey: { type: 'string' },
      title: { type: 'string' },
      reportEvery: { type: 'string' },
    },
    required: ['categoryKey', 'title'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    categoryKey: vine.string().trim().minLength(1).maxLength(60),
    title: vine.string().trim().minLength(1).maxLength(500),
    reportEvery: vine.string().trim().minLength(1).maxLength(60).optional(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { goals } = await this.resolveDeps()
    try {
      const goal = await goals.createGoal(actorFor(ctx), {
        categoryKey: args.categoryKey as string,
        title: args.title as string,
        reportEvery: args.reportEvery as string | undefined,
      })
      return { outcome: 'created', goalId: goal.id, status: goal.status }
    } catch (error) {
      if (error instanceof GoalCategoryNotFoundException) {
        return { outcome: 'category_not_found' }
      }
      if (error instanceof GoalCategoryDisabledException) {
        return { outcome: 'category_disabled' }
      }
      if (error instanceof InvalidGoalRequestException) {
        return { outcome: 'invalid', reason: 'invalid_goal' }
      }
      throw error
    }
  }
}

/**
 * `create_task` (K052, TSK-03/04/05/15): persists the model's plan.
 * Sensitive steps, a `requiresReview` flag, or an `input` step park
 * the task `waiting_input` with the plan presented in chat;
 * all-readonly plans queue immediately. Over-cap and invalid plans
 * are refused with a stable reason and persist nothing.
 */
export class CreateTaskTool implements AssistantTool {
  name = 'create_task'
  category = 'tasks' as const
  summary = 'Plan and persist a multi-step task'
  description =
    'Plan a multi-step task and persist it. Steps have kinds model|tool|input|approval; tool steps name a registered tool. Plans with sensitive steps, requiresReview=true, or an input step wait for the user to confirm (waiting_input); all-readonly plans start queued. Report simple assumptions in assumptions.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      goalId: { type: 'string' },
      steps: { type: 'array', items: stepSchema },
      requiresReview: { type: 'boolean' },
      estimatedSeconds: { type: 'integer' },
      assumptions: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'steps'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    title: vine.string().trim().minLength(1).maxLength(500),
    goalId: vine.string().trim().uuid().optional(),
    steps: vine.array(stepValidator).minLength(1).maxLength(200),
    requiresReview: vine.boolean().optional(),
    estimatedSeconds: vine.number().withoutDecimals().min(0).optional(),
    assumptions: vine
      .array(vine.string().trim().minLength(1).maxLength(500))
      .maxLength(20)
      .optional(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { planning } = await this.resolveDeps()
    try {
      const result = await planning.planTask(actorFor(ctx), {
        title: args.title as string,
        goalId: (args.goalId as string | undefined) ?? null,
        conversationId: ctx.conversationId,
        steps: asSteps(args.steps),
        requiresReview: args.requiresReview as boolean | undefined,
        estimatedSeconds: args.estimatedSeconds as number | undefined,
        assumptions: args.assumptions as string[] | undefined,
      })
      return {
        outcome: 'created',
        taskId: result.taskId,
        status: result.status,
        stepCount: result.stepCount,
        needsReview: result.needsReview,
        hasInputStep: result.hasInputStep,
      }
    } catch (error) {
      const outcome = planErrorOutcome(error)
      if (outcome) {
        return outcome
      }
      throw error
    }
  }
}

/** `task_status` (K052, TSK-08): owner-scoped status read. */
export class TaskStatusTool implements AssistantTool {
  name = 'task_status'
  category = 'tasks' as const
  summary = 'Read a task status and current step'
  description = "Read a task's status, current step and step count."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: { taskId: { type: 'string' } },
    required: ['taskId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    taskId: vine.string().trim().uuid(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { planning } = await this.resolveDeps()
    try {
      const view = await planning.getTaskStatus(ctx.userId, args.taskId as string)
      return {
        outcome: 'ok',
        taskId: view.id,
        status: view.status,
        title: view.title,
        currentStep: view.currentStepTitle,
        stepCount: view.steps.length,
        goalId: view.goalId,
      }
    } catch (error) {
      const outcome = planErrorOutcome(error)
      if (outcome) {
        return outcome
      }
      throw error
    }
  }
}

/** Shared shape of the three status-write tools (K052, TSK-08). */
abstract class ManageTaskTool implements AssistantTool {
  abstract name: string
  category = 'tasks' as const
  abstract summary: string
  abstract description: string
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: { taskId: { type: 'string' } },
    required: ['taskId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    taskId: vine.string().trim().uuid(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  protected async runManage(
    _ctx: AssistantToolContext,
    args: Record<string, unknown>,
    action: (planning: TaskPlanningService) => Promise<unknown>
  ): Promise<unknown> {
    const { planning } = await this.resolveDeps()
    try {
      const status = await action(planning)
      return { outcome: this.outcome, taskId: args.taskId as string, status }
    } catch (error) {
      const outcome = planErrorOutcome(error)
      if (outcome) {
        return outcome
      }
      throw error
    }
  }

  protected abstract outcome: string
  abstract execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown>
}

/** `pause_task` (K052, TSK-08): queued/waiting_input/running → paused. */
export class PauseTaskTool extends ManageTaskTool {
  name = 'pause_task'
  summary = 'Pause a task'
  description = 'Pause a task (queued, waiting_input or running → paused).'
  protected outcome = 'paused'

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    return this.runManage(ctx, args, (planning) =>
      planning.pauseTask(actorFor(ctx), args.taskId as string)
    )
  }
}

/**
 * `resume_task` (K052, TSK-08): paused → queued; a waiting_input
 * plan resumes to queued only with confirmPlan=true (pass it when
 * the user confirmed the presented plan).
 */
export class ResumeTaskTool extends ManageTaskTool {
  name = 'resume_task'
  summary = 'Resume a paused or reviewed task'
  description =
    'Resume a paused task to queued. For a plan waiting for review (waiting_input), pass confirmPlan=true when the user confirmed the plan.'
  protected outcome = 'resumed'
  override parametersSchema = {
    type: 'object',
    properties: {
      taskId: { type: 'string' },
      confirmPlan: { type: 'boolean' },
    },
    required: ['taskId'],
    additionalProperties: false,
  }
  override parametersValidator = vine.create({
    taskId: vine.string().trim().uuid(),
    confirmPlan: vine.boolean().optional(),
  })

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    return this.runManage(ctx, args, (planning) =>
      planning.resumeTask(actorFor(ctx), args.taskId as string, {
        confirmPlan: args.confirmPlan as boolean | undefined,
      })
    )
  }
}

/** `cancel_task` (K052, TSK-08): → cancelled; executed steps are never undone. */
export class CancelTaskTool extends ManageTaskTool {
  name = 'cancel_task'
  summary = 'Cancel a task'
  description = 'Cancel a task. Cancellation never un-executes steps that already ran.'
  protected outcome = 'cancelled'

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    return this.runManage(ctx, args, (planning) =>
      planning.cancelTask(actorFor(ctx), args.taskId as string)
    )
  }
}

/**
 * `update_task` (K052, TSK-08): re-plan a queued/waiting_input task;
 * caps and review rules are re-validated and nothing persists on
 * refusal.
 */
export class UpdateTaskTool implements AssistantTool {
  name = 'update_task'
  category = 'tasks' as const
  summary = 'Edit a queued or waiting task plan'
  description =
    'Edit a queued or waiting_input task: replace its title and/or steps. Steps, caps and the plan-review rule are re-validated like create_task.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      taskId: { type: 'string' },
      title: { type: 'string' },
      steps: { type: 'array', items: stepSchema },
      requiresReview: { type: 'boolean' },
      estimatedSeconds: { type: 'integer' },
      assumptions: { type: 'array', items: { type: 'string' } },
    },
    required: ['taskId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    taskId: vine.string().trim().uuid(),
    title: vine.string().trim().minLength(1).maxLength(500).optional(),
    steps: vine.array(stepValidator).minLength(1).maxLength(200).optional(),
    requiresReview: vine.boolean().optional(),
    estimatedSeconds: vine.number().withoutDecimals().min(0).optional(),
    assumptions: vine
      .array(vine.string().trim().minLength(1).maxLength(500))
      .maxLength(20)
      .optional(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { planning } = await this.resolveDeps()
    try {
      const result = await planning.updateTask(actorFor(ctx), args.taskId as string, {
        title: args.title as string | undefined,
        steps: args.steps !== undefined ? asSteps(args.steps) : undefined,
        requiresReview: args.requiresReview as boolean | undefined,
        estimatedSeconds: args.estimatedSeconds as number | undefined,
        assumptions: args.assumptions as string[] | undefined,
      })
      return {
        outcome: 'updated',
        taskId: result.taskId,
        status: result.status,
        stepCount: result.stepCount,
        needsReview: result.needsReview,
      }
    } catch (error) {
      const outcome = planErrorOutcome(error)
      if (outcome) {
        return outcome
      }
      throw error
    }
  }
}

/** `report_goal_progress` (K052, TSK-10): explicit percent 0..100. */
export class ReportGoalProgressTool implements AssistantTool {
  name = 'report_goal_progress'
  category = 'tasks' as const
  summary = 'Report progress percent on a goal'
  description = "Report a goal's progress percent (0..100). 100 marks the goal done."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      goalId: { type: 'string' },
      percent: { type: 'integer' },
      note: { type: 'string' },
    },
    required: ['goalId', 'percent'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    goalId: vine.string().trim().uuid(),
    percent: vine.number().withoutDecimals().min(0).max(100),
    note: vine.string().trim().minLength(1).maxLength(500).optional(),
  })

  constructor(private resolveDeps: TaskToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { goals } = await this.resolveDeps()
    try {
      const goal = await goals.reportProgress(
        actorFor(ctx),
        args.goalId as string,
        args.percent as number,
        args.note as string | undefined
      )
      return {
        outcome: 'reported',
        goalId: goal.id,
        progressPercent: goal.progressPercent,
        status: goal.status,
      }
    } catch (error) {
      if (error instanceof GoalNotFoundException) {
        return { outcome: 'not_found' }
      }
      if (error instanceof InvalidGoalRequestException) {
        return { outcome: 'invalid', reason: 'invalid_percent' }
      }
      throw error
    }
  }
}

/** Every K052 tool, registered in the AI provider (AG-02). */
export function createTaskTools(resolveDeps: TaskToolDepsResolver): AssistantTool[] {
  return [
    new CreateGoalTool(resolveDeps),
    new CreateTaskTool(resolveDeps),
    new TaskStatusTool(resolveDeps),
    new PauseTaskTool(resolveDeps),
    new ResumeTaskTool(resolveDeps),
    new CancelTaskTool(resolveDeps),
    new UpdateTaskTool(resolveDeps),
    new ReportGoalProgressTool(resolveDeps),
  ]
}
