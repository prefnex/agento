import { createHash } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AiGateway from '#contracts/ai_gateway'
import AssistantToolRegistry from '#agent/tools/registry'
import type AssistantIdea from '#models/assistant_idea'
import type { AssistantIdeaStatus } from '#models/assistant_idea'
import AssistantIdeaRepository from '#repositories/tasks/assistant_idea_repository'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import ConversationService, { TASK_STATUSES } from '#services/conversations/conversation_service'
import MemoryService from '#services/memory/memory_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService, { type PlannerStepInput } from '#services/tasks/task_planning_service'
import type { Actor } from '#services/actor'
import IdeaNotFoundException from '#exceptions/tasks/idea_not_found_exception'
import InvalidIdeaRequestException from '#exceptions/tasks/invalid_idea_request_exception'
import IdeasRefreshRateLimitedException from '#exceptions/tasks/ideas_refresh_rate_limited_exception'
/** BullMQ name of the per-user generation job (defined in `app/jobs/tasks/`). */
export const GENERATE_IDEAS_JOB_NAME = 'ideas.generate_for_user'

/**
 * Deterministic BullMQ job id for one user's manual refresh in one
 * clock hour (K054-R4): concurrent refresh POSTs in the same hour
 * dedupe to a single queued job instead of stacking runs. The
 * bucket is hyphenated rather than colon-separated because the
 * queue sanitizer drops custom ids whose colon-separated parts are
 * not exactly three (`sanitizeBullJobId`).
 */
export function ideasRefreshJobId(userId: string, now: DateTime = DateTime.now()): string {
  const bucket = Math.floor(now.toMillis() / 3_600_000)
  return `ideas:refresh:${userId}-${bucket}`
}

/** Action kinds the generator may propose today (K054 seam). */
export const GENERATABLE_IDEA_KINDS = ['task', 'goal'] as const
export type GeneratableIdeaKind = (typeof GENERATABLE_IDEA_KINDS)[number]

/** Every action kind the stored shape allows (database.md §6). */
export const IDEA_KINDS = ['task', 'goal', 'reminder', 'connect'] as const
export type IdeaKind = (typeof IDEA_KINDS)[number]

/** Hard output bound per generation run (K054): saying nothing is valid. */
export const MAX_IDEAS_PER_RUN = 3
/** Bounded input bundle sizes for the generation call (K054). */
export const MAX_BUNDLE_GOALS = 10
export const MAX_BUNDLE_TASKS = 10
export const MAX_BUNDLE_MEMORIES_PER_TYPE = 5
export const MAX_BUNDLE_RESOLVED_TITLES = 20
/** Field bounds mirrored from the stored §6 text columns (K054). */
export const MAX_IDEA_CATEGORY_LENGTH = 60
export const MAX_IDEA_TITLE_LENGTH = 200
export const MAX_IDEA_BODY_LENGTH = 2000
/** Manual refresh cap (K054): at most once per hour per user. */
export const REFRESH_CAP_HOURS = 1
/** Default expiry window when the instance setting is absent (K054). */
export const DEFAULT_IDEAS_EXPIRY_DAYS = 14

/** Goal report interval pattern, verbatim from `GoalService` (K054-R1): generation rejects drafts the goal service would refuse. */
export const REPORT_EVERY_PATTERN =
  /^\d+\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?)$/i

const STEP_KINDS = ['model', 'tool', 'input', 'approval'] as const
const MEMORY_TYPES = ['commitment', 'preference', 'fact', 'person'] as const

export interface TaskDraft {
  title?: string
  goalId?: string | null
  steps: PlannerStepInput[]
  requiresReview?: boolean
  estimatedSeconds?: number
  assumptions?: string[]
}

export interface GoalDraft {
  title?: string
  categoryKey?: string
  categoryId?: string
  reportEvery?: string
}

export interface ValidIdeaCandidate {
  category: string
  title: string
  body: string
  kind: GeneratableIdeaKind
  draft: TaskDraft | GoalDraft
}

export interface GenerationResult {
  created: AssistantIdea[]
  /** Candidates the model returned that validation or dedupe dropped. */
  rejected: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trimmedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null
}

function optionalString(value: unknown, maxLength: number): string | undefined | null {
  if (value === undefined || value === null) {
    return undefined
  }
  return trimmedString(value, maxLength)
}

/**
 * Normalizes a title for the dedupe hash (K054): NFKC, lowercased,
 * whitespace-collapsed, trailing punctuation stripped — so casing
 * or spacing variants of the same proposal still collide.
 */
export function normalizeIdeaTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?،؛:]+$/u, '')
    .trim()
}

/** `dedupe_hash` = sha256(normalized title + action kind) as bytes (K054). */
export function ideaDedupeHash(title: string, kind: string): Buffer {
  return createHash('sha256')
    .update(`${normalizeIdeaTitle(title)}|${kind}`)
    .digest()
}

function parseStep(
  value: unknown,
  index: number,
  total: number,
  toolNames?: ReadonlySet<string>
): PlannerStepInput | null {
  if (!isRecord(value)) {
    return null
  }
  const kind = value.kind
  if (typeof kind !== 'string' || !(STEP_KINDS as readonly string[]).includes(kind)) {
    return null
  }
  const title = trimmedString(value.title, 500)
  if (!title) {
    return null
  }
  const toolName = optionalString(value.toolName, 120)
  if (toolName === null) {
    return null
  }
  if (kind === 'tool' && !toolName) {
    return null
  }
  // K054-R1: at generation time every named tool must exist in the
  // registry — the same check `TaskPlanningService` runs at plan time.
  if (toolName !== undefined && toolNames !== undefined && !toolNames.has(toolName)) {
    return null
  }
  let input: Record<string, unknown> | null | undefined
  if (value.input !== undefined && value.input !== null) {
    if (!isRecord(value.input)) {
      return null
    }
    input = value.input
  }
  let dependsOnIndexes: number[] | undefined
  if (value.dependsOnIndexes !== undefined) {
    if (!Array.isArray(value.dependsOnIndexes)) {
      return null
    }
    dependsOnIndexes = []
    for (const dep of value.dependsOnIndexes) {
      if (
        typeof dep !== 'number' ||
        !Number.isInteger(dep) ||
        dep < 0 ||
        dep >= total ||
        dep === index
      ) {
        return null
      }
      dependsOnIndexes.push(dep)
    }
  }
  return {
    kind: kind as PlannerStepInput['kind'],
    title,
    ...(toolName !== undefined ? { toolName } : {}),
    ...(input !== undefined ? { input } : {}),
    ...(dependsOnIndexes !== undefined ? { dependsOnIndexes } : {}),
  }
}

function parseTaskDraft(value: unknown, toolNames?: ReadonlySet<string>): TaskDraft | null {
  if (!isRecord(value) || !Array.isArray(value.steps) || value.steps.length === 0) {
    return null
  }
  const rawSteps: unknown[] = value.steps
  if (rawSteps.length > 25) {
    return null
  }
  const steps = rawSteps.map((step, index) => parseStep(step, index, rawSteps.length, toolNames))
  if (steps.some((step) => step === null)) {
    return null
  }
  const title = optionalString(value.title, MAX_IDEA_TITLE_LENGTH)
  if (title === null) {
    return null
  }
  const goalId = optionalString(value.goalId, 120)
  if (goalId === null) {
    return null
  }
  let requiresReview: boolean | undefined
  if (value.requiresReview !== undefined) {
    if (typeof value.requiresReview !== 'boolean') {
      return null
    }
    requiresReview = value.requiresReview
  }
  let estimatedSeconds: number | undefined
  if (value.estimatedSeconds !== undefined) {
    if (
      typeof value.estimatedSeconds !== 'number' ||
      !Number.isInteger(value.estimatedSeconds) ||
      value.estimatedSeconds < 0
    ) {
      return null
    }
    estimatedSeconds = value.estimatedSeconds
  }
  let assumptions: string[] | undefined
  if (value.assumptions !== undefined) {
    if (!Array.isArray(value.assumptions)) {
      return null
    }
    assumptions = []
    for (const assumption of value.assumptions) {
      const text = trimmedString(assumption, 500)
      if (!text) {
        return null
      }
      assumptions.push(text)
    }
  }
  return {
    ...(title !== undefined ? { title } : {}),
    ...(goalId !== undefined ? { goalId } : {}),
    steps: steps as PlannerStepInput[],
    ...(requiresReview !== undefined ? { requiresReview } : {}),
    ...(estimatedSeconds !== undefined ? { estimatedSeconds } : {}),
    ...(assumptions !== undefined ? { assumptions } : {}),
  }
}

function parseGoalDraft(value: unknown): GoalDraft | null {
  if (!isRecord(value)) {
    return null
  }
  const title = optionalString(value.title, MAX_IDEA_TITLE_LENGTH)
  const categoryKey = optionalString(value.categoryKey, 120)
  const categoryId = optionalString(value.categoryId, 120)
  const reportEvery = optionalString(value.reportEvery, 60)
  if (title === null || categoryKey === null || categoryId === null || reportEvery === null) {
    return null
  }
  if (!categoryKey && !categoryId) {
    return null
  }
  // K054-R1: mirror `GoalService`'s enforced interval pattern so a
  // draft the goal service would refuse never reaches storage.
  if (reportEvery !== undefined && !REPORT_EVERY_PATTERN.test(reportEvery)) {
    return null
  }
  return {
    ...(title !== undefined ? { title } : {}),
    ...(categoryKey !== undefined ? { categoryKey } : {}),
    ...(categoryId !== undefined ? { categoryId } : {}),
    ...(reportEvery !== undefined ? { reportEvery } : {}),
  }
}

/** Grounding context a candidate must validate against (K054-R1). */
export interface IdeaCandidateContext {
  enabledCategories: ReadonlyArray<{ id: string; key: string }>
  /** Tool names registered in the assistant tool registry right now. */
  toolNames: ReadonlySet<string>
  /** Ids of the active goals included in the generation bundle. */
  goalIds: ReadonlySet<string>
}

/**
 * Validates one model-emitted candidate against the §6 shape AND
 * the grounding context: named tools must be registered, a task
 * draft's `goalId` must be one of the bundle goals, and a goal
 * draft's category/interval must be ones `GoalService` accepts —
 * generation never stores a draft the K052 services would refuse.
 * `reminder`/`connect` kinds are rejected at generation: reminder
 * proposals are enabled only once K055 wires the start dispatcher,
 * and `connect` only when a connector catalog exists (R38 seam).
 */
export function parseIdeaCandidate(
  value: unknown,
  context: IdeaCandidateContext
): ValidIdeaCandidate | null {
  if (!isRecord(value)) {
    return null
  }
  const category = trimmedString(value.category, MAX_IDEA_CATEGORY_LENGTH)
  const title = trimmedString(value.title, MAX_IDEA_TITLE_LENGTH)
  const body = trimmedString(value.body, MAX_IDEA_BODY_LENGTH)
  if (!category || !title || !body || !isRecord(value.action)) {
    return null
  }
  const kind = value.action.kind
  if (kind === 'task') {
    const draft = parseTaskDraft(value.action.draft, context.toolNames)
    if (!draft) {
      return null
    }
    if (draft.goalId !== undefined && draft.goalId !== null && !context.goalIds.has(draft.goalId)) {
      return null
    }
    return { category, title, body, kind, draft }
  }
  if (kind === 'goal') {
    const draft = parseGoalDraft(value.action.draft)
    if (!draft) {
      return null
    }
    const resolvable =
      (draft.categoryKey !== undefined &&
        context.enabledCategories.some((categoryRow) => categoryRow.key === draft.categoryKey)) ||
      (draft.categoryId !== undefined &&
        context.enabledCategories.some((categoryRow) => categoryRow.id === draft.categoryId))
    if (!resolvable) {
      return null
    }
    return { category, title, body, kind, draft }
  }
  return null
}

/** Parses the model's JSON reply; a malformed top shape yields null (drop-all). */
export function parseGenerationReply(text: string): unknown[] | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.ideas)) {
    return null
  }
  return parsed.ideas
}

const GENERATION_INSTRUCTIONS: Record<string, string> = {
  en: [
    'You suggest at most 3 concrete things the assistant can do for this user, grounded only in the context provided.',
    'Reply with JSON only: {"ideas":[{"category":"<short slug>","title":"<short>","body":"<one or two sentences>","action":{"kind":"task"|"goal","draft":{...}}}]}.',
    'For kind "task", draft is {"title":"...","goalId":"<one of the goal ids in the context, optional>","steps":[{"kind":"model"|"tool"|"input"|"approval","title":"...","toolName":"<one of the toolNames in the context, only for tool steps>","input":{...}}], optional "requiresReview", "assumptions"}. Never invent tool names or goal ids that are not in the context.',
    'For kind "goal", draft is {"title":"...","categoryKey":"<one of the enabled category keys>","reportEvery":"7 days"}.',
    'Never propose anything listed under alreadyResolvedTitles, and never repeat the open ideas. Saying nothing ({"ideas":[]}) is a valid and often correct answer when nothing is grounded.',
    'Write title and body in the user locale given in the context. Never invent facts that are not in the context.',
  ].join('\n'),
  ar: [
    'اقترح على المستخدم ٣ حاجات كحد أقصى المساعد يقدر يعملها له، مبنية بس على السياق المقدم.',
    'رد بـJSON بس: {"ideas":[{"category":"<كلمة قصيرة>","title":"<عنوان قصير>","body":"<جملة أو جملتان>","action":{"kind":"task"|"goal","draft":{...}}}]}.',
    'لو النوع "task"، الـdraft فيه {"title":"...","goalId":"<واحدة من معرّفات الأهداف في السياق، اختياري>","steps":[{"kind":"model"|"tool"|"input"|"approval","title":"...","toolName":"<واحدة من أسماء الأدوات في السياق، لخطوات الأدوات بس>","input":{...}}]} واختياري "requiresReview" و"assumptions". متخترعش أسماء أدوات ولا معرّفات أهداف مش موجودة في السياق.',
    'لو النوع "goal"، الـdraft فيه {"title":"...","categoryKey":"<واحدة من مفاتيح التصنيفات المتاحة>","reportEvery":"7 days"}.',
    'اوع تقترح حاجة موجودة في alreadyResolvedTitles، ولا تكرر الأفكار المفتوحة. لو مفيش حاجة مبنية على السياق، رد {"ideas":[]} وده صح تمامًا.',
    'اكتب العنوان والجسم بلغة المستخدم الموجودة في السياق. متخترعش حقائق مش موجودة في السياق.',
  ].join('\n'),
}

/**
 * Assistant ideas (K054, P012 TSK-13): the daily generation run
 * reviews what the assistant knows (active goals, recent tasks,
 * top memories by type, upcoming commitments, and the negative
 * memory of dismissed/started titles) and proposes 0–3 concrete
 * things through the gateway. Suggestions never execute
 * themselves: starting one goes through the K052 planning/goal
 * services, so sensitive steps still park for plan review and
 * K040 approval at execution.
 */
@inject()
export default class AssistantIdeasService {
  constructor(
    private gateway: AiGateway,
    private toolRegistry: AssistantToolRegistry,
    private ideas: AssistantIdeaRepository,
    private goals: GoalService,
    private planning: TaskPlanningService,
    private conversations: ConversationService,
    private memories: MemoryService,
    private recipients: UserRecipientService,
    private insightStore: InstanceSettingStoreService,
    private activity: ActivityService
  ) {}

  /** Ideas expiry window in days (`ideas_expiry_days`, default 14). */
  async resolveExpiryDays(): Promise<number> {
    const record = await this.insightStore.read('ideas_expiry_days')
    const raw = record?.value.value
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 90
      ? raw
      : DEFAULT_IDEAS_EXPIRY_DAYS
  }

  /** One owned idea; foreign/unknown ids 404 (existence hiding). */
  async getForUser(userId: string, ideaId: string): Promise<AssistantIdea> {
    const idea = await this.ideas.findByIdForUser(userId, ideaId)
    if (!idea) {
      throw new IdeaNotFoundException()
    }
    return idea
  }

  /** Open ideas for the page (due snoozes back, overdue expired first). */
  async listOpenForUser(userId: string): Promise<AssistantIdea[]> {
    const now = DateTime.now()
    await db.transaction(async (trx) => {
      await this.ideas.expireDueForUser(userId, now, trx)
      await this.ideas.unsnoozeDueForUser(userId, now, trx)
    })
    return this.ideas.listOpenForUser(userId, now)
  }

  /** Rail badge count: open and unexpired suggestions right now. */
  async countOpenForUser(userId: string): Promise<number> {
    return this.ideas.countOpenForUser(userId, DateTime.now())
  }

  /**
   * Tx-joining wipe of every idea of the owner (K046 everything
   * erasure, K054-R5): no activity here — the erasure writes its
   * single content-free line itself.
   */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.ideas.deleteAllForUser(userId, trx)
  }

  /** Global expiry/snooze sweep behind the daily job (K054). */
  async sweepAll(): Promise<{ expired: number; unsnoozed: number }> {
    const now = DateTime.now()
    return db.transaction(async (trx) => {
      const expired = await this.ideas.expireDueAll(now, trx)
      const unsnoozed = await this.ideas.unsnoozeDueAll(now, trx)
      return { expired, unsnoozed }
    })
  }

  /**
   * One generation run for a user (K054): builds the bounded
   * context bundle, calls the gateway once, validates 0–3
   * candidates against the §6 shape, drops near-duplicates by
   * dedupe hash (open, dismissed and started hashes are negative
   * memory), and persists survivors with an `idea.suggested`
   * activity entry each. Zero valid ideas is a silent, valid
   * outcome — no placeholder rows are ever written.
   */
  async generateForUser(userId: string): Promise<GenerationResult> {
    const actor: Actor = { userId, via: 'job' }
    const now = DateTime.now()
    await db.transaction(async (trx) => {
      await this.ideas.expireDueForUser(userId, now, trx)
      await this.ideas.unsnoozeDueForUser(userId, now, trx)
    })

    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? 'en'

    const [allGoals, enabledCategories, recentTasks, resolved, negativeHashes] = await Promise.all([
      this.goals.listGoalsForUser(userId),
      this.goals.listEnabledCategories(),
      this.conversations.listTasksForUserByStatuses(userId, TASK_STATUSES),
      this.ideas.listResolvedForUser(userId, MAX_BUNDLE_RESOLVED_TITLES),
      this.ideas.listHashesForUser(userId, ['suggested', 'snoozed', 'dismissed', 'started']),
    ])

    const memoriesByType: Record<string, string[]> = {}
    for (const type of MEMORY_TYPES) {
      const saved = await this.memories.listSaved(userId, { type })
      memoriesByType[type] = saved
        .slice(0, MAX_BUNDLE_MEMORIES_PER_TYPE)
        .map((memory) => memory.content)
    }

    const openIdeas = await this.ideas.listOpenForUser(userId, now)
    // K054-R1: the bundle carries goal ids (groundable `goalId`
    // links) and the registered tool names; candidates validate
    // against exactly these sets below.
    const bundleGoals = allGoals
      .filter((goal) => goal.status === 'active')
      .slice(0, MAX_BUNDLE_GOALS)
    const toolNames = this.toolRegistry.list().map((tool) => tool.name)
    const bundle = {
      locale,
      goals: bundleGoals.map((goal) => ({
        id: goal.id,
        title: goal.title,
        progressPercent: goal.progressPercent,
        nextReportAt: goal.nextReportAt?.toISO() ?? null,
      })),
      toolNames,
      recentTasks: recentTasks.slice(0, MAX_BUNDLE_TASKS).map((task) => ({
        title: task.title,
        status: task.status,
        createdAt: task.createdAt.toISO(),
      })),
      memoriesByType,
      upcomingCommitments: memoriesByType.commitment ?? [],
      enabledGoalCategoryKeys: enabledCategories.map((category) => category.key),
      openIdeaTitles: openIdeas.map((idea) => idea.title),
      alreadyResolvedTitles: resolved.map((idea) => idea.title),
    }

    const instruction = GENERATION_INSTRUCTIONS[locale] ?? GENERATION_INSTRUCTIONS.en
    const completion = await this.gateway.generateText({
      userId,
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: JSON.stringify(bundle) },
      ],
    })

    const rawIdeas = parseGenerationReply(completion.text)
    if (rawIdeas === null) {
      logger
        .use('app')
        .warn(
          { userId, reason: 'ideas_generation_malformed' },
          'Ideas generation dropped: malformed model output'
        )
      return { created: [], rejected: 0 }
    }

    const expiryDays = await this.resolveExpiryDays()
    const expiresAt = now.plus({ days: expiryDays })
    const seenHashes = new Set(negativeHashes.map((hash) => hash.toString('hex')))
    const accepted: ValidIdeaCandidate[] = []
    let rejected = 0
    for (const raw of rawIdeas) {
      if (accepted.length >= MAX_IDEAS_PER_RUN) {
        rejected += 1
        continue
      }
      const candidate = parseIdeaCandidate(raw, {
        enabledCategories,
        toolNames: new Set(toolNames),
        goalIds: new Set(bundleGoals.map((goal) => goal.id)),
      })
      if (!candidate) {
        rejected += 1
        continue
      }
      const hashKey = ideaDedupeHash(candidate.title, candidate.kind).toString('hex')
      if (seenHashes.has(hashKey)) {
        rejected += 1
        continue
      }
      seenHashes.add(hashKey)
      accepted.push(candidate)
    }

    if (accepted.length === 0) {
      return { created: [], rejected }
    }

    const created = await db.transaction(async (trx) => {
      const rows: AssistantIdea[] = []
      for (const candidate of accepted) {
        const row = await this.ideas.create(
          {
            userId,
            category: candidate.category,
            title: candidate.title,
            body: candidate.body,
            proposedAction: { kind: candidate.kind, draft: candidate.draft },
            dedupeHash: ideaDedupeHash(candidate.title, candidate.kind),
            expiresAt,
          },
          trx
        )
        await this.activity.append(
          actor,
          {
            action: 'idea.suggested',
            decisionSource: 'automatic',
            result: 'success',
            params: { ideaId: row.id, kind: candidate.kind, category: candidate.category },
          },
          trx
        )
        rows.push(row)
      }
      return rows
    })

    return { created, rejected }
  }

  /**
   * Manual refresh (K054): rate-limited to once per hour per user
   * through the activity log, then enqueues one generation run.
   * The generation itself stays in the job — no gateway call runs
   * inside the request.
   */
  async requestRefresh(actor: Actor): Promise<void> {
    const since = DateTime.now().minus({ hours: REFRESH_CAP_HOURS })
    if (await this.activity.hasRecentEntry(actor.userId, 'idea.refresh_requested', since)) {
      throw new IdeasRefreshRateLimitedException()
    }
    // Enqueue FIRST (K054-R4): the per-hour deterministic job id
    // dedupes concurrent POSTs in BullMQ, and a failed enqueue
    // never consumes the user's hourly cap — the activity entry
    // that enforces the cap is appended only after success.
    const queue = await app.container.make('queue')
    await queue.enqueue(
      GENERATE_IDEAS_JOB_NAME,
      { userId: actor.userId },
      {
        jobId: ideasRefreshJobId(actor.userId),
        attempts: 2,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
      }
    )
    await db.transaction(async (trx) => {
      await this.activity.append(
        actor,
        {
          action: 'idea.refresh_requested',
          decisionSource: 'user',
          result: 'success',
          params: {},
        },
        trx
      )
    })
  }

  /**
   * Dismiss an open idea (K054): idempotent on an already-dismissed
   * row; started/expired rows refuse. Conditional transition, so a
   * racing start wins exactly once.
   */
  async dismissIdea(actor: Actor, ideaId: string): Promise<AssistantIdea> {
    const idea = await this.getForUser(actor.userId, ideaId)
    if (idea.status === 'dismissed') {
      return idea
    }
    if (idea.status === 'started' || idea.status === 'expired') {
      throw new InvalidIdeaRequestException('This idea can no longer be changed.')
    }
    return db.transaction(async (trx) => {
      const updated = await this.ideas.transition(
        actor.userId,
        ideaId,
        ['suggested', 'snoozed'],
        { status: 'dismissed', snoozedUntil: null },
        trx
      )
      if (!updated) {
        const fresh = await this.getForUser(actor.userId, ideaId)
        if (fresh.status === 'dismissed') {
          return fresh
        }
        throw new InvalidIdeaRequestException('This idea can no longer be changed.')
      }
      await this.activity.append(
        actor,
        {
          action: 'idea.dismissed',
          decisionSource: 'user',
          result: 'success',
          params: { ideaId, kind: kindOf(updated), category: updated.category },
        },
        trx
      )
      return updated
    })
  }

  /** Snooze an open idea until tomorrow or for seven days (K054). */
  async snoozeIdea(
    actor: Actor,
    ideaId: string,
    choice: 'tomorrow' | 'week'
  ): Promise<AssistantIdea> {
    const idea = await this.getForUser(actor.userId, ideaId)
    if (idea.status !== 'suggested' && idea.status !== 'snoozed') {
      throw new InvalidIdeaRequestException('This idea can no longer be changed.')
    }
    const snoozedUntil = DateTime.now().plus({ days: choice === 'week' ? 7 : 1 })
    return db.transaction(async (trx) => {
      const updated = await this.ideas.transition(
        actor.userId,
        ideaId,
        ['suggested', 'snoozed'],
        { status: 'snoozed', snoozedUntil },
        trx
      )
      if (!updated) {
        throw new InvalidIdeaRequestException('This idea can no longer be changed.')
      }
      await this.activity.append(
        actor,
        {
          action: 'idea.snoozed',
          decisionSource: 'user',
          result: 'success',
          params: { ideaId, kind: kindOf(updated), category: updated.category },
        },
        trx
      )
      return updated
    })
  }

  /**
   * Start an idea (K054, TSK-13; K054-R2 claim-first): the idea
   * is conditionally claimed `started` (and its started links
   * still null) BEFORE the K052 creation call, so racing taps
   * resolve to exactly one winner that creates work — the loser
   * refuses without creating anything. On creation failure the
   * claim reverts to the prior status (restoring any snooze) and
   * the original error rethrows. `task` drafts go through K052
   * `TaskPlanningService` (plan-review rules apply when a step is
   * sensitive or long), `goal` drafts through `GoalService`;
   * `reminder` (K055) and `connect` (R38) kinds refuse here until
   * their dispatchers land. The suggestion tap itself never
   * executes anything.
   */
  async startIdea(actor: Actor, ideaId: string): Promise<AssistantIdea> {
    const idea = await this.getForUser(actor.userId, ideaId)
    if (idea.status !== 'suggested' && idea.status !== 'snoozed') {
      throw new InvalidIdeaRequestException('This idea has already been handled.')
    }
    if (idea.expiresAt <= DateTime.now()) {
      await db.transaction(async (trx) => {
        await this.ideas.transition(
          actor.userId,
          ideaId,
          ['suggested', 'snoozed'],
          { status: 'expired' },
          trx
        )
      })
      throw new InvalidIdeaRequestException('This idea has expired.')
    }

    const action = idea.proposedAction
    if (!isRecord(action) || typeof action.kind !== 'string') {
      throw new InvalidIdeaRequestException('This idea has no starting action.')
    }
    const kind = action.kind

    // Parse (and, for tasks, provision the main conversation)
    // before the claim: refusals here leave the idea untouched.
    let createWork: () => Promise<{ startedTaskId?: string; startedGoalId?: string }>
    if (kind === 'task') {
      const draft = parseTaskDraft(action.draft)
      if (!draft) {
        throw new InvalidIdeaRequestException('This idea draft is invalid.')
      }
      const conversation = await this.conversations.getOrProvisionMain(actor.userId)
      createWork = async () => {
        const planned = await this.planning.planTask(actor, {
          title: draft.title ?? idea.title,
          goalId: draft.goalId ?? null,
          conversationId: conversation.id,
          steps: draft.steps,
          requiresReview: draft.requiresReview,
          estimatedSeconds: draft.estimatedSeconds,
          assumptions: draft.assumptions,
        })
        return { startedTaskId: planned.taskId }
      }
    } else if (kind === 'goal') {
      const draft = parseGoalDraft(action.draft)
      if (!draft) {
        throw new InvalidIdeaRequestException('This idea draft is invalid.')
      }
      createWork = async () => {
        const goal = await this.goals.createGoal(actor, {
          categoryKey: draft.categoryKey,
          categoryId: draft.categoryId,
          title: draft.title ?? idea.title,
          reportEvery: draft.reportEvery,
        })
        return { startedGoalId: goal.id }
      }
    } else {
      // reminder → K055 service and connect → R38 catalog land later;
      // K055 wires the reminder branch into this dispatcher.
      throw new InvalidIdeaRequestException('This idea kind cannot be started yet.')
    }

    // Claim first (DAC-33): exactly one caller transitions the row
    // out of its prior open status; everyone else loses here and
    // never reaches the creation call.
    const priorStatus = idea.status as AssistantIdeaStatus
    const claimed = await db.transaction(async (trx) =>
      this.ideas.transition(
        actor.userId,
        ideaId,
        [priorStatus],
        { status: 'started', snoozedUntil: null },
        trx,
        { requireStartedLinksNull: true }
      )
    )
    if (!claimed) {
      throw new InvalidIdeaRequestException('This idea has already been handled.')
    }

    let links: { startedTaskId?: string; startedGoalId?: string }
    try {
      links = await createWork()
    } catch (error) {
      // Revert the claim (conditional on still-started) so the
      // idea returns to its prior open state, then rethrow the
      // creation failure untouched.
      await db
        .transaction(async (trx) => {
          await this.ideas.transition(
            actor.userId,
            ideaId,
            ['started'],
            {
              status: priorStatus,
              snoozedUntil: priorStatus === 'snoozed' ? idea.snoozedUntil : null,
            },
            trx
          )
        })
        .catch((revertError: unknown) => {
          logger.use('app').warn(
            {
              ideaId,
              userId: actor.userId,
              reason: 'idea_start_revert_failed',
              err: revertError,
            },
            'Could not revert an idea start claim after creation failure'
          )
        })
      throw error
    }

    return db.transaction(async (trx) => {
      const updated = await this.ideas.setStartedLinks(actor.userId, ideaId, links, trx)
      if (!updated) {
        throw new InvalidIdeaRequestException('This idea has already been handled.')
      }
      await this.activity.append(
        actor,
        {
          action: 'idea.started',
          decisionSource: 'user',
          result: 'success',
          params: { ideaId, kind, category: idea.category },
          ...(links.startedTaskId ? { taskId: links.startedTaskId } : {}),
        },
        trx
      )
      return updated
    })
  }
}

function kindOf(idea: AssistantIdea): string {
  const action = idea.proposedAction
  return isRecord(action) && typeof action.kind === 'string' ? action.kind : 'unknown'
}
