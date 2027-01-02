import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Conversation from '#models/conversation'
import Task, { type PausedReason, type TaskStatus } from '#models/task'
import TaskStep, { type TaskStepKind, type TaskStepStatus } from '#models/task_step'
import TaskStepKey from '#models/task_step_key'

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

/**
 * Statuses that consumed their turn's messages (the fencing watermark).
 * K039-Q2: `waiting_approval` deliberately does NOT consume — a message
 * arriving during a pending approval mints a newer task and fences the
 * parked one; K040's resume re-checks fence currency (fenced out →
 * parked step `skipped`, fresh turn answers instead).
 */
export const TURN_CONSUMING_STATUSES: readonly TaskStatus[] = ['completed', 'failed']

export interface NewTaskRecord {
  userId: string
  conversationId: string
  title?: string | null
  /** Turn bookkeeping (trigger/through message ids), stored as the plan. */
  plan?: Record<string, unknown> | null
  /** K052 planned tasks: the goal this task advances, when any. */
  goalId?: string | null
  /** K052 planned tasks: initial status (turn tasks default `running`). */
  status?: TaskStatus
  /** K052 planned tasks: turn tasks stamp `now()`; planned ones pass null. */
  startedAt?: DateTime | null
}

export interface NewStepRecord {
  userId: string
  taskId: string
  kind: TaskStepKind
  toolName?: string | null
  sensitive?: boolean
  connectionId?: string | null
  input?: Record<string, unknown> | null
  output?: Record<string, unknown> | null
  status: TaskStepStatus
  idempotencyKey?: string | null
  attempt?: number
  error?: string | null
  /** Step UUIDs this step depends on; null = sequential default (K053). */
  dependsOn?: string[] | null
  /** Planner indexes mapped to step UUIDs by the doorway after insert (K052/K053). */
  dependsOnIndexes?: number[]
}

export interface StepPatch {
  status?: TaskStepStatus
  input?: Record<string, unknown> | null
  output?: Record<string, unknown> | null
  error?: string | null
  attempt?: number
  /** Claim stamp for the executing transition (K053-R2); null clears it. */
  executingAt?: DateTime | null
}

/**
 * Turn/task/step rows for the assistant run loop (K039, T301): per-turn
 * `tasks` rows under `task_steps`, with `task_step_keys` enforcing
 * exactly-once step keys (AG-14, DAC-41). Every query is owner-scoped
 * (IAM-12); status transitions are conditional updates (DAC-33) — a
 * transition that loses its race writes nothing and reports `false`.
 *
 * Step rows are one-per-call: a step is created `pending`/`executing`
 * before any external call and updated to its terminal status after
 * (the AG-14 executing-then-result shape of database.md §6), with
 * `attempt` recording retries. The append-only guarantee that matters
 * (AG-11) is that each call's record is its own row, never a rewrite
 * of the conversation.
 */
export default class RunRepository {
  /**
   * Creates a task row. Turn tasks (K039) default to `running` with
   * `startedAt` stamped — their creation mints the fence. K052
   * planned tasks pass their initial status (`queued`/`waiting_input`),
   * an optional goal link, and `startedAt: null` (K053 stamps it).
   */
  createTask(record: NewTaskRecord, trx?: TransactionClientContract): Promise<Task> {
    return Task.create(
      {
        userId: record.userId,
        conversationId: record.conversationId,
        goalId: record.goalId ?? null,
        title: record.title ?? null,
        status: record.status ?? 'running',
        pausedReason: null,
        plan: record.plan ?? null,
        unitsSpent: '0',
        startedAt: record.startedAt !== undefined ? record.startedAt : DateTime.now(),
        finishedAt: null,
      },
      { client: trx }
    )
  }

  /**
   * Conditional status transition (DAC-33): updates only when the task
   * is still in one of `from`. Resolves whether the row changed.
   */
  async transitionTask(
    userId: string,
    taskId: string,
    from: readonly TaskStatus[],
    to: TaskStatus,
    patch: { pausedReason?: PausedReason | null; finishedAt?: DateTime | null } = {},
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', taskId)
      .whereIn('status', [...from])
      .update({
        status: to,
        pausedReason: patch.pausedReason ?? null,
        finishedAt: patch.finishedAt ?? null,
      })
    return updated > 0
  }

  /**
   * The conversation's newest TURN task (the fencing head), if any.
   * K052-R1: planner-created rows (`plan.source = 'planner'`) are
   * excluded — `create_task` inserts a newer row mid-turn, and
   * counting it would fence the live turn (reply dropped, turn task
   * stuck running). Planned tasks never mint fences or watermarks, and
   * neither do screen control sessions (K114), which outlive their turn.
   */
  findLatestTaskForConversation(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Task | null> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .whereRaw(
        `COALESCE(plan->>'source', '') NOT IN ('planner', 'screen_control', 'computer_work')`
      )
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .first()
  }

  /**
   * Turns still `running` in a conversation whose lock the caller
   * holds: their worker died, so nobody will finish them (K111).
   */
  findRunningTurnTasks(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Task[]> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .where('status', 'running')
      .whereRaw(
        `COALESCE(plan->>'source', '') NOT IN ('planner', 'screen_control', 'computer_work')`
      )
  }

  /**
   * K086 (AG-19): the conversation's latest TURN task excluding
   * `excludeTaskId` (the current turn's task), used to seed the
   * follow-up turn's loaded categories from the previous turn's
   * tool calls.
   */
  findPreviousTaskForConversation(
    userId: string,
    conversationId: string,
    excludeTaskId: string,
    trx?: TransactionClientContract
  ): Promise<Task | null> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .whereNot('id', excludeTaskId)
      .whereRaw(
        `COALESCE(plan->>'source', '') NOT IN ('planner', 'screen_control', 'computer_work')`
      )
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .first()
  }

  /**
   * The newest task that consumed a turn's messages (terminal or
   * waiting): its plan's `throughMessageId` is the pending watermark.
   * A still-`running` zombie never advances the watermark, so a
   * takeover turn re-reads the same pending messages.
   */
  findLatestConsumingTaskForConversation(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Task | null> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .whereIn('status', [...TURN_CONSUMING_STATUSES])
      .whereRaw(
        `COALESCE(plan->>'source', '') NOT IN ('planner', 'screen_control', 'computer_work')`
      )
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .first()
  }

  /**
   * Locks the conversation row `FOR UPDATE` inside the caller's
   * transaction (K039-R2): fencing writes take this lock BEFORE the
   * latest-task check and hold it through their inserts/transition,
   * so a takeover task committing mid-write either lands before the
   * check (seen, write rejected) or after the holder commits.
   */
  async lockConversationRow(
    userId: string,
    conversationId: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await Conversation.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', conversationId)
      .forUpdate()
      .first()
  }

  /** Rewrites a task's plan (the pending watermark refresh, K039-R10). */
  async updateTaskPlan(
    userId: string,
    taskId: string,
    plan: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', taskId)
      .update({ plan })
    return updated > 0
  }

  /**
   * Fencing check (QL-13, DAC-44): true when `taskId` is still the
   * conversation's latest task — no newer task row exists. Callers run
   * this inside the write transaction so the check and the write are
   * atomic.
   */
  async isLatestTaskForConversation(
    userId: string,
    conversationId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const latest = await this.findLatestTaskForConversation(userId, conversationId, trx)
    return latest?.id === taskId
  }

  /**
   * Appends one step row with the next `seq` for its task. Callers that
   * also commit an idempotency key pass the same `trx` (AG-14: step +
   * key commit together, before any external call).
   */
  async appendStep(record: NewStepRecord, trx: TransactionClientContract): Promise<TaskStep> {
    const latest = await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(record.userId))
      .where('taskId', record.taskId)
      .orderBy('seq', 'desc')
      .first()
    return TaskStep.create(
      {
        userId: record.userId,
        taskId: record.taskId,
        seq: (latest?.seq ?? 0) + 1,
        kind: record.kind,
        toolName: record.toolName ?? null,
        sensitive: record.sensitive ?? false,
        connectionId: record.connectionId ?? null,
        input: record.input ?? null,
        output: record.output ?? null,
        status: record.status,
        idempotencyKey: record.idempotencyKey ?? null,
        attempt: record.attempt ?? 1,
        error: record.error ?? null,
        dependsOn: record.dependsOn ?? null,
      },
      { client: trx }
    )
  }

  /**
   * Instance-level task read for job entry points that know the task
   * id but not yet its owner (K053 dispatch/reconciler): the caller
   * resolves the owner from the row and owner-scopes every later
   * write through it.
   */
  findTaskById(taskId: string, trx?: TransactionClientContract): Promise<Task | null> {
    return Task.query({ client: trx }).where('id', taskId).first()
  }

  /**
   * Planner tasks in the given states across all users, oldest first
   * (K053 promotion sweeper/reconciler): turn bookkeeping rows never
   * enter the background-task queues.
   */
  listPlannerTasksByStatuses(
    statuses: readonly TaskStatus[],
    limit = 100,
    trx?: TransactionClientContract
  ): Promise<Task[]> {
    return Task.query({ client: trx })
      .whereRaw(`plan->>'source' = 'planner'`)
      .whereIn('status', [...statuses])
      .orderBy('createdAt', 'asc')
      .limit(limit)
  }

  /** Running planner tasks of one owner (the BG-04 concurrency count). */
  async countRunningPlannerTasksForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const [row] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereRaw(`plan->>'source' = 'planner'`)
      .where('status', 'running')
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /**
   * Stamps `started_at` once (K053 first dispatch): a conditional
   * update so a racing re-dispatch never rewrites the start time
   * the TSK-15 wall-clock cap measures from.
   */
  async stampTaskStarted(
    userId: string,
    taskId: string,
    at: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', taskId)
      .whereNull('startedAt')
      .update({ startedAt: at.toJSDate() })
    return updated > 0
  }

  /** Rewrites one step's dependency UUIDs (K052 plan persistence). */
  async updateStepDependsOn(
    userId: string,
    stepId: string,
    dependsOn: string[] | null,
    trx?: TransactionClientContract
  ): Promise<void> {
    await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', stepId)
      // Query-builder updates do not JSON-encode PG arrays for jsonb.
      .update({ dependsOn: dependsOn ? JSON.stringify(dependsOn) : null })
  }

  /**
   * Skips every still-open step of a task (K053 cancel, TSK-08):
   * pending steps are marked `skipped`; started steps are never
   * rewritten.
   */
  async skipPendingStepsForTask(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<void> {
    await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .where('status', 'pending')
      .update({ status: 'skipped', output: { reason: 'task_cancelled' } })
  }

  /** Owner task count (K046 everything-scope external-actions note). */
  async countTasksForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Owner tasks inside the given conversations (K046 FGT-07 note). */
  async countTasksForConversations(
    userId: string,
    conversationIds: string[],
    trx?: TransactionClientContract
  ): Promise<number> {
    if (conversationIds.length === 0) {
      return 0
    }
    const [row] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('conversationId', conversationIds)
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Task ids inside the given conversations (K046 approval counting). */
  async listTaskIdsForConversations(
    userId: string,
    conversationIds: string[],
    trx?: TransactionClientContract
  ): Promise<string[]> {
    if (conversationIds.length === 0) {
      return []
    }
    const rows = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('conversationId', conversationIds)
      .select('id')
    return rows.map((row) => row.id)
  }

  /** Task id+title inside the given conversations (K046 preview items). */
  async listTasksForConversations(
    userId: string,
    conversationIds: string[],
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; title: string | null }>> {
    if (conversationIds.length === 0) {
      return []
    }
    const rows = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('conversationId', conversationIds)
      .select('id', 'title')
      .orderBy('createdAt', 'asc')
    return rows.map((row) => ({ id: row.id, title: row.title }))
  }

  /** Every task id+title of the owner (K046 everything preview items). */
  async listAllTasksForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; title: string | null }>> {
    const rows = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .select('id', 'title')
      .orderBy('createdAt', 'asc')
    return rows.map((row) => ({ id: row.id, title: row.title }))
  }

  /** One task of the owner by id (K040 resume reads), or null. */
  findTaskByIdForUser(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<Task | null> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', taskId)
      .first()
  }

  /** The names of the tools a task called so far. */
  async listToolNamesForTask(userId: string, taskId: string): Promise<string[]> {
    const steps = await TaskStep.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .whereNotNull('toolName')
      .select('toolName')
    return steps.map(({ toolName }) => toolName!)
  }

  /** One step row of the owner by id (K040 resume reads), or null. */
  findStepByIdForUser(
    userId: string,
    stepId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep | null> {
    return TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', stepId)
      .first()
  }

  /**
   * Conditional step transition (DAC-33, K040): updates only while
   * the step is still in one of `from` — the resume path's
   * `pending→executing` gate so a step can never execute twice.
   * Resolves whether the row changed.
   */
  async transitionStep(
    userId: string,
    stepId: string,
    from: readonly TaskStepStatus[],
    patch: StepPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', stepId)
      .whereIn('status', [...from])
      .update(patch)
    return updated > 0
  }

  async forgetStepNotes(
    userId: string,
    taskId: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .whereRaw(`input->>'note' IS NOT NULL`)
      .update({ input: trx.raw(`input - 'note'`) })
  }

  /** Updates one step row's outcome (terminal status, attempt, error). */
  async updateStep(
    userId: string,
    stepId: string,
    patch: StepPatch,
    trx?: TransactionClientContract
  ): Promise<void> {
    const step = await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', stepId)
      .first()
    if (!step) {
      return
    }
    step.merge(patch)
    if (trx) {
      step.useTransaction(trx)
    }
    await step.save()
  }

  /** Every task row of the owner (K047 export; caller maps plain). */
  listExportTasksForUser(userId: string): Promise<Task[]> {
    return Task.query()
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
      .exec()
  }

  /** One page of a task's steps in `seq` order (K047-R10 export streaming). */
  findStepsPageForTask(
    userId: string,
    taskId: string,
    offset: number,
    limit: number
  ): Promise<TaskStep[]> {
    return TaskStep.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .orderBy('seq', 'asc')
      .offset(offset)
      .limit(limit)
      .exec()
  }

  /**
   * Every task of the owner in the given states, newest first.
   * Dashboard-only (K052-R2): planner rows only — per-turn
   * bookkeeping tasks (null titles, turn plan shape) never leak
   * into the tasks dashboard. Turn reads elsewhere are unchanged.
   */
  listTasksForUserByStatuses(
    userId: string,
    statuses: readonly TaskStatus[],
    trx?: TransactionClientContract
  ): Promise<Task[]> {
    return Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereRaw(`plan->>'source' = 'planner'`)
      .whereIn('status', [...statuses])
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
  }

  /** Linked-task counts per goal (K052 goals tab), in request order. */
  async countTasksForGoals(
    userId: string,
    goalIds: string[],
    trx?: TransactionClientContract
  ): Promise<Array<{ goalId: string; count: number }>> {
    if (goalIds.length === 0) {
      return []
    }
    const rows = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('goalId', goalIds)
      .groupBy('goalId')
      .count('* as total')
      .select('goalId')
    return rows.map((row) => ({
      goalId: row.goalId as string,
      count: Number(row.$extras.total ?? 0),
    }))
  }

  /** Rewrites a task's title (K052 update_task); resolves whether a row changed. */
  async updateTaskTitle(
    userId: string,
    taskId: string,
    title: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Task.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', taskId)
      .update({ title })
    return updated > 0
  }

  /**
   * Deletes a task's still-`pending` steps (K052 re-plan): a queued /
   * `waiting_input` task has executed nothing, so its plan is replaced
   * wholesale; started steps are never deleted.
   */
  async deletePendingStepsForTask(
    userId: string,
    taskId: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .where('status', 'pending')
      .delete()
  }

  /** All steps of one task in `seq` order (the run record). */
  findStepsForTask(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep[]> {
    return TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .orderBy('seq', 'asc')
  }

  /**
   * K086 (AG-19): top `limit` (default 5) most-called tool names for
   * one user over `created_at >= since`, filtered by `user_id` and
   * `kind = 'tool'`, ordered by call count descending (then tool name
   * ascending for deterministic ties).
   */
  async topToolNamesForUserSince(
    userId: string,
    since: DateTime,
    options: { limit?: number; exclude?: readonly string[] } = {},
    trx?: TransactionClientContract
  ): Promise<string[]> {
    const limit = options.limit ?? 5
    const query = TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', 'tool')
      .whereNotNull('toolName')
      .where('createdAt', '>=', since.toJSDate())
    if (options.exclude && options.exclude.length > 0) {
      query.whereNotIn('toolName', [...options.exclude])
    }
    const rows = await query
      .groupBy('toolName')
      .count('* as total')
      .select('toolName')
      .orderByRaw('count(*) DESC, tool_name ASC')
      .limit(limit)
    return rows
      .map((row) => row.toolName)
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
  }

  /**
   * Every step of the owner bound to one connection (K062): the
   * disconnect/mark-stopped cascade pauses the tasks behind these
   * steps, and reconnect resumes them.
   */
  listStepsByConnectionForUser(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep[]> {
    return TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connectionId', connectionId)
      .orderBy('createdAt', 'asc')
      .exec()
  }

  /** The step row an idempotency key was committed for, if any. */
  async findStepByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
    trx?: TransactionClientContract
  ): Promise<TaskStep | null> {
    const key = await TaskStepKey.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('idempotencyKey', idempotencyKey)
      .first()
    if (!key) {
      return null
    }
    return TaskStep.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', key.taskStepId)
      .where('taskId', key.taskId)
      .first()
  }

  /**
   * Commits a step's idempotency key (AG-14). The insert runs in a
   * savepoint so a replay (PK conflict, DAC-41) reports `false`
   * without aborting the caller's transaction.
   */
  async insertStepKey(
    record: { userId: string; taskId: string; taskStepId: string; idempotencyKey: string },
    trx: TransactionClientContract
  ): Promise<boolean> {
    try {
      await trx.transaction(async (savepoint) => {
        await TaskStepKey.create(
          {
            idempotencyKey: record.idempotencyKey,
            userId: record.userId,
            taskId: record.taskId,
            taskStepId: record.taskStepId,
          },
          { client: savepoint }
        )
      })
      return true
    } catch (error) {
      if (isUniqueViolation(error)) {
        return false
      }
      throw error
    }
  }
}
