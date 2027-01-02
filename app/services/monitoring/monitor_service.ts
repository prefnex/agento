import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import { createHash } from 'node:crypto'
import Monitor from '#models/monitor'
import MonitorRepository, {
  intervalToMinutes,
  minutesToInterval,
} from '#repositories/monitoring/monitor_repository'
import ActivityService from '#services/activity/activity_service'
import OutboxService from '#services/queue/outbox_service'
import UserRecipientService from '#services/account/user_recipient_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ConversationService from '#services/conversations/conversation_service'
import ApprovalService from '#services/approvals/approval_service'
import NotificationService from '#services/tasks/notification_service'
import ReminderService, { effectiveFireAt } from '#services/schedule/reminder_service'
import MemoryService from '#services/memory/memory_service'
import TaskPlanningService, { type PlannerStepInput } from '#services/tasks/task_planning_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'

import { DateMonitorSource } from '#services/monitoring/date_monitor_source'
import type { MonitorSource, MonitorState } from '#contracts/monitor_source'
import type { Actor } from '#services/actor'
import type UsageLifecycle from '#contracts/extensions/usage_lifecycle'
import ResourceLimits from '#contracts/extensions/resource_limits'
import ResourcePolicy, {
  policyAllowsFeature,
  tightestLimit,
} from '#contracts/extensions/resource_policy'
import MonitorNotFoundException from '#exceptions/monitoring/monitor_not_found_exception'
import InvalidMonitorRequestException from '#exceptions/monitoring/invalid_monitor_request_exception'

/** Check job name (definition in `app/jobs/monitoring/`). */
export const MONITOR_CHECK_JOB_NAME = 'monitors.check'
/** Reconciler job name: re-enqueues active monitors whose jobs vanished (Q-06). */
export const MONITOR_RECONCILE_JOB_NAME = 'monitors.reconcile'

/**
 * Instance settings (Database changes, flat `{value}` records like
 * the K055 reminders cap): `monitor_default_days` (MON-03 default
 * 30), `monitor_expiry_warn_days` (default 3),
 * `monitor_min_check_minutes` (the `check_every` floor; plan
 * minimums refine in R44), `monitor_coalesce_window_minutes`
 * (MON-06 grouping window, default 15), and the optional
 * `monitors_max_active` `{maxActive}` cap (absent/null = unlimited).
 */
export const MONITOR_DEFAULT_DAYS_SETTING_KEY = 'monitor_default_days'
export const MONITOR_EXPIRY_WARN_DAYS_SETTING_KEY = 'monitor_expiry_warn_days'
export const MONITOR_MIN_CHECK_MINUTES_SETTING_KEY = 'monitor_min_check_minutes'
export const MONITOR_COALESCE_WINDOW_MINUTES_SETTING_KEY = 'monitor_coalesce_window_minutes'
export const MONITORS_MAX_ACTIVE_SETTING_KEY = 'monitors_max_active'

/** Digest sections known to the composer (MON-05); unknown keys are skipped. */
export const DIGEST_SECTIONS = ['reminders', 'tasks', 'commitments', 'approvals'] as const
export type DigestSection = (typeof DIGEST_SECTIONS)[number]
export const DEFAULT_DIGEST_TIME = '08:00'

const ALERTING_KINDS = ['change', 'price', 'date'] as const
const STEP_KINDS = ['model', 'tool', 'input', 'approval'] as const
const TASK_SECTION_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'paused',
] as const

export interface MonitorSettings {
  defaultDays: number
  expiryWarnDays: number
  minCheckMinutes: number
  coalesceWindowMinutes: number
  maxActive: number | null
}

/** An action routed on trigger (MON-04): planner steps, or a bare approval step. */
export interface MonitorAction {
  title: string
  steps?: PlannerStepInput[]
  payload?: Record<string, unknown>
}

export interface CreateMonitorInput {
  kind: string
  condition?: Record<string, unknown>
  checkEveryMinutes?: number
  endsAt?: string | DateTime
  connectionId?: string | null
  targetUrl?: string | null
  standingApprovalId?: string | null
}

export interface DigestInput {
  enabled: boolean
  time?: string
  sections?: string[]
}

export interface DigestResource {
  enabled: boolean
  monitorId: string | null
  time: string
  sections: string[]
  knownSections: string[]
}

export type CheckOutcome = 'checked' | 'triggered' | 'skipped' | 'expired' | 'digest_sent'

/** Deterministic BullMQ job id per scheduled check (Q-03 idempotency). */
export function monitorCheckJobId(monitorId: string, at: DateTime): string {
  return `monitor:${monitorId}:${at.toMillis()}`
}

function isValidTimezone(timezone: string): boolean {
  return DateTime.now().setZone(timezone).isValid
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/

/** Next daily wall-clock `HH:MM` in `timezone` strictly after `from`. */
export function nextDailyAt(time: string, timezone: string, from: DateTime): DateTime {
  const zone = isValidTimezone(timezone) ? timezone : 'UTC'
  const [hour, minute] = time.split(':').map(Number)
  let candidate = from.setZone(zone).startOf('day').set({ hour, minute })
  if (candidate.toMillis() <= from.toMillis()) {
    candidate = candidate.plus({ days: 1 })
  }
  return candidate
}

/**
 * Monitoring engine (K057, P015 MON-01..06, T400 Q-01/Q-04/Q-06):
 * Postgres rows are the source of truth; each check is a delayed
 * BullMQ job through the outbox (deterministic per-occurrence id),
 * rebuilt by the reconciler after any Redis loss. A check resolves
 * the monitor's source, hashes the state text, and stays silent
 * while the hash is unchanged (MON-06); a changed, triggered
 * state alerts once (grouped by coalescing-window bucket through
 * K053 notifications) and routes any MON-04 action through the
 * approval layer via the task planner + runner — never directly.
 */
@inject()
export default class MonitorService {
  private nowFn: () => number = () => Date.now()
  private sources = new Map<string, MonitorSource>()

  constructor(
    private monitors: MonitorRepository,
    private activity: ActivityService,
    private outbox: OutboxService,
    private recipients: UserRecipientService,
    private instanceSettings: InstanceSettingStoreService,
    private conversations: ConversationService,
    private approvals: ApprovalService,
    private notifications: NotificationService,
    private reminders: ReminderService,
    private memories: MemoryService,
    private planning: TaskPlanningService,
    private outbound: OutboundDeliveryService,
    private lifecycle: UsageLifecycle,
    private resourceLimits: ResourceLimits,
    private resourcePolicy: ResourcePolicy
  ) {
    this.sources.set('date', new DateMonitorSource())
  }

  /** Test seam (precedent): fake wall clock, returns a restore fn. */
  setClockForTesting(nowFn: () => number): () => void {
    const previous = this.nowFn
    this.nowFn = nowFn
    return () => {
      this.nowFn = previous
    }
  }

  private now(): DateTime {
    return DateTime.fromJSDate(new Date(this.nowFn()))
  }

  /** The single completion signal for one admitted check (EXT-15). */
  private async finishMonitorAttempt(
    attemptId: string,
    actor: Actor,
    snapshot: Monitor,
    startedAt: number,
    outcome: 'succeeded' | 'failed'
  ): Promise<void> {
    try {
      await this.lifecycle.after({
        attemptId,
        actor,
        operation: 'monitor',
        source: snapshot.kind,
        taskId: null,
        outcome,
        providerId: snapshot.kind,
        modelId: '',
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        providerCostUsd: 0,
        durationMs: performance.now() - startedAt,
        viaByok: false,
        fallbackUsed: false,
      })
    } catch (error) {
      logger.use('app').warn(
        {
          monitorId: snapshot.id,
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Monitor usage lifecycle completion failed'
      )
    }
  }

  /**
   * Registers (or replaces) the source for a kind (T800 extension
   * point): connector/web sources land in their tasks; tests
   * register fakes for the price/change contract.
   */
  registerSource(source: MonitorSource): void {
    this.sources.set(source.kind, source)
  }

  /** Registered source kinds (creation refuses kinds without one). */
  registeredSourceKinds(): string[] {
    return [...this.sources.keys()]
  }

  private async recipientFor(userId: string): Promise<{ locale: string; timezone: string }> {
    const recipient = await this.recipients.findRecipientById(userId)
    return {
      locale: recipient?.locale ?? i18nManager.defaultLocale,
      timezone:
        recipient?.timezone && isValidTimezone(recipient.timezone) ? recipient.timezone : 'UTC',
    }
  }

  /** Instance monitor settings with bounded fallbacks, read fresh (DAC-45). */
  async getSettings(): Promise<MonitorSettings> {
    const pick = async (key: string, field: string, fallback: number, min: number, max: number) => {
      const row = await this.instanceSettings.read(key)
      const raw = row?.value[field]
      return typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max
        ? raw
        : fallback
    }
    const capRow = await this.instanceSettings.read(MONITORS_MAX_ACTIVE_SETTING_KEY)
    const cap = capRow?.value.maxActive
    return {
      defaultDays: await pick(MONITOR_DEFAULT_DAYS_SETTING_KEY, 'days', 30, 1, 3650),
      expiryWarnDays: await pick(MONITOR_EXPIRY_WARN_DAYS_SETTING_KEY, 'days', 3, 0, 90),
      minCheckMinutes: await pick(MONITOR_MIN_CHECK_MINUTES_SETTING_KEY, 'minutes', 15, 1, 10080),
      coalesceWindowMinutes: await pick(
        MONITOR_COALESCE_WINDOW_MINUTES_SETTING_KEY,
        'minutes',
        15,
        1,
        1440
      ),
      maxActive: typeof cap === 'number' && Number.isInteger(cap) && cap >= 0 ? cap : null,
    }
  }

  /**
   * K150 (EXT-04/14): the actor's effective monitor limits — the
   * tightest of the instance cap, `ResourceLimits.maxMonitors` and
   * the supplementary policy count, and the highest check floor
   * among the instance setting and the policy. A null tightest
   * count keeps instance behaviour (unlimited).
   */
  private async monitorLimitsFor(actor: Actor): Promise<{
    maxActive: number | null
    minCheckMinutes: number
    allowed: boolean
  }> {
    const settings = await this.getSettings()
    const [limits, policy] = await Promise.all([
      this.resourceLimits.forActor(actor),
      this.resourcePolicy.forActor(actor),
    ])
    return {
      maxActive: tightestLimit(settings.maxActive, limits.maxMonitors, policy.maxMonitors),
      minCheckMinutes: Math.max(settings.minCheckMinutes, policy.minMonitorCheckMinutes ?? 0),
      allowed: policyAllowsFeature(policy, 'monitors'),
    }
  }

  /** Failed create attempts stay visible (P018): ids + reason only. */
  private async recordMonitorRefusal(actor: Actor, reason: string): Promise<void> {
    try {
      await db.transaction(async (trx) => {
        await this.activity.append(
          actor,
          {
            action: 'monitor.create_refused',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'failed',
            params: { reason },
          },
          trx
        )
      })
    } catch (error) {
      logger
        .use('app')
        .warn(
          { errName: error instanceof Error ? error.name : 'UnknownError', reason },
          'Monitor refusal activity failed'
        )
    }
  }

  /** The monitor's effective check cadence in minutes (floor applied). */
  async checkEveryMinutesOf(monitor: Monitor): Promise<number> {
    const settings = await this.getSettings()
    const policy = await this.resourcePolicy.forActor({ userId: monitor.userId, via: 'job' })
    return Math.max(
      intervalToMinutes(monitor.checkEvery),
      settings.minCheckMinutes,
      policy.minMonitorCheckMinutes ?? 0
    )
  }

  private stateHash(stateText: string): Buffer {
    return createHash('sha256').update(stateText).digest()
  }

  private hashEquals(stored: Buffer | string | null, next: Buffer): boolean {
    if (!stored) {
      return false
    }
    const buffer = Buffer.isBuffer(stored) ? stored : Buffer.from(stored as unknown as Uint8Array)
    return buffer.equals(next)
  }

  private sourceFor(kind: string): MonitorSource {
    const source = this.sources.get(kind)
    if (!source) {
      throw new InvalidMonitorRequestException('source_unavailable')
    }
    return source
  }

  /** Unsaved row carrying just the fields a source resolution reads. */
  private transientMonitor(input: {
    userId: string
    kind: string
    condition: Record<string, unknown>
  }): Monitor {
    const monitor = new Monitor()
    monitor.fill({ userId: input.userId, kind: input.kind, condition: input.condition })
    return monitor
  }

  private async resolveState(
    monitor: Monitor,
    now: DateTime,
    timezone: string
  ): Promise<MonitorState> {
    return this.sourceFor(monitor.kind).resolve(monitor, now, timezone)
  }

  private async enqueueCheck(
    userId: string,
    monitor: Monitor,
    at: DateTime,
    trx: TransactionClientContract
  ): Promise<void> {
    const delay = Math.max(0, at.toMillis() - this.now().toMillis())
    await this.outbox.add(
      userId,
      MONITOR_CHECK_JOB_NAME,
      { monitorId: monitor.id, occurrenceAt: at.toISO() },
      trx,
      { delay, jobId: monitorCheckJobId(monitor.id, at) }
    )
  }

  /**
   * The next check instant for an alerting monitor: the plain
   * cadence, pulled in to the MON-03 ask moment and the end date
   * so expiry asks and stops are never late by a whole interval.
   */
  private nextCheckFrom(
    input: { checkEveryMinutes: number; endsAt: DateTime | null; expiryAskedAt: DateTime | null },
    settings: MonitorSettings,
    now: DateTime
  ): DateTime {
    let next = now.plus({ minutes: input.checkEveryMinutes })
    if (input.endsAt) {
      if (!input.expiryAskedAt && settings.expiryWarnDays > 0) {
        const askAt = input.endsAt.minus({ days: settings.expiryWarnDays })
        if (askAt.toMillis() <= now.toMillis()) {
          // K057-R4: the warn window is already open — pull the next
          // check to one minute out so the ask fires on the next
          // sweep instead of silently expiring at ends_at.
          const soon = now.plus({ minutes: 1 })
          if (soon.toMillis() < next.toMillis()) {
            next = soon
          }
        } else if (askAt.toMillis() < next.toMillis()) {
          next = askAt
        }
      }
      if (input.endsAt.toMillis() > now.toMillis() && input.endsAt.toMillis() < next.toMillis()) {
        next = input.endsAt
      }
    }
    return next
  }

  private validateAction(raw: unknown): MonitorAction | undefined {
    if (raw === undefined || raw === null) {
      return undefined
    }
    const action = asRecord(raw)
    const title = typeof action.title === 'string' ? action.title.trim() : ''
    if (!title || title.length > 200) {
      throw new InvalidMonitorRequestException('invalid_action')
    }
    if (
      action.payload !== undefined &&
      (typeof action.payload !== 'object' ||
        action.payload === null ||
        Array.isArray(action.payload))
    ) {
      throw new InvalidMonitorRequestException('invalid_action')
    }
    let steps: PlannerStepInput[] | undefined
    if (action.steps !== undefined) {
      if (!Array.isArray(action.steps) || action.steps.length === 0 || action.steps.length > 25) {
        throw new InvalidMonitorRequestException('invalid_action')
      }
      steps = action.steps.map((step) => {
        const record = asRecord(step)
        const stepTitle = typeof record.title === 'string' ? record.title.trim() : ''
        const kind = record.kind
        if (
          !stepTitle ||
          typeof kind !== 'string' ||
          !(STEP_KINDS as readonly string[]).includes(kind)
        ) {
          throw new InvalidMonitorRequestException('invalid_action')
        }
        if (record.input !== undefined && typeof record.input !== 'object') {
          throw new InvalidMonitorRequestException('invalid_action')
        }
        return {
          kind: kind as PlannerStepInput['kind'],
          title: stepTitle,
          toolName: typeof record.toolName === 'string' ? record.toolName : null,
          input:
            typeof record.input === 'object' && record.input !== null
              ? (record.input as Record<string, unknown>)
              : null,
          dependsOnIndexes:
            Array.isArray(record.dependsOnIndexes) &&
            record.dependsOnIndexes.every((dep) => Number.isInteger(dep))
              ? (record.dependsOnIndexes as number[])
              : undefined,
        }
      })
    }
    return {
      title,
      steps,
      payload:
        action.payload !== undefined ? (action.payload as Record<string, unknown>) : undefined,
    }
  }

  /** The MON-04 action carried by a condition, if any. */
  actionOf(monitor: Monitor): MonitorAction | null {
    const condition = asRecord(monitor.condition)
    if (condition.action === undefined || condition.action === null) {
      return null
    }
    try {
      return this.validateAction(condition.action) ?? null
    } catch {
      return null
    }
  }

  private validateCondition(kind: string, raw: Record<string, unknown>): Record<string, unknown> {
    const condition: Record<string, unknown> = { ...raw }
    if (typeof condition.label === 'string') {
      const label = condition.label.trim()
      if (!label || label.length > 200) {
        throw new InvalidMonitorRequestException('invalid_condition')
      }
      condition.label = label
    }
    if (kind === 'date') {
      const target =
        typeof condition.targetDate === 'string' ? DateTime.fromISO(condition.targetDate) : null
      if (!target || !target.isValid) {
        throw new InvalidMonitorRequestException('invalid_target_date')
      }
      condition.targetDate = target.toISO()
      if (condition.thresholdDays !== undefined) {
        if (
          typeof condition.thresholdDays !== 'number' ||
          !Number.isInteger(condition.thresholdDays) ||
          condition.thresholdDays < 0 ||
          condition.thresholdDays > 3650
        ) {
          throw new InvalidMonitorRequestException('invalid_threshold')
        }
      } else {
        condition.thresholdDays = 0
      }
    }
    if (kind === 'price') {
      if (typeof condition.threshold !== 'number' || !Number.isFinite(condition.threshold)) {
        throw new InvalidMonitorRequestException('invalid_threshold')
      }
    }
    const action = this.validateAction(condition.action)
    if (action) {
      condition.action = action
    } else {
      delete condition.action
    }
    return condition
  }

  /**
   * Creates an alerting monitor (MON-01/03): validates the
   * condition per kind, floors `check_every` at the instance
   * minimum, seeds the state hash (creation itself never alerts),
   * and enqueues the first check through the outbox. `ends_at`
   * defaults to now + instance `monitor_default_days` (30).
   */
  async createMonitor(actor: Actor, input: CreateMonitorInput): Promise<Monitor> {
    if (!(ALERTING_KINDS as readonly string[]).includes(input.kind)) {
      throw new InvalidMonitorRequestException('invalid_kind')
    }
    const condition = this.validateCondition(input.kind, asRecord(input.condition))
    const source = this.sourceFor(input.kind)
    void source
    const settings = await this.getSettings()
    // K150 (EXT-14): the actor's own policy/refined caps apply on
    // every entry point (web, API, chat tool, job) because they all
    // funnel through this service.
    const effective = await this.monitorLimitsFor(actor)
    if (!effective.allowed) {
      await this.recordMonitorRefusal(actor, 'feature_disabled')
      throw new InvalidMonitorRequestException('feature_disabled')
    }
    const effectiveSettings = { ...settings, minCheckMinutes: effective.minCheckMinutes }
    const now = this.now()
    const endsAt =
      input.endsAt !== undefined
        ? input.endsAt instanceof DateTime
          ? input.endsAt
          : DateTime.fromISO(input.endsAt)
        : now.plus({ days: settings.defaultDays })
    if (!endsAt.isValid || endsAt.toMillis() <= now.toMillis()) {
      throw new InvalidMonitorRequestException('invalid_ends_at')
    }
    if (
      input.checkEveryMinutes !== undefined &&
      (!Number.isInteger(input.checkEveryMinutes) || input.checkEveryMinutes < 1)
    ) {
      throw new InvalidMonitorRequestException('invalid_condition')
    }
    const requested =
      input.checkEveryMinutes ??
      (input.kind === 'date' ? 1440 : Math.max(60, effectiveSettings.minCheckMinutes))
    const checkEveryMinutes = Math.max(requested, effectiveSettings.minCheckMinutes)

    if (input.standingApprovalId) {
      const standing = await this.approvals.listStandingApprovals(actor.userId)
      if (!standing.some((row) => row.id === input.standingApprovalId)) {
        throw new InvalidMonitorRequestException('invalid_standing_approval')
      }
    }

    const { timezone } = await this.recipientFor(actor.userId)
    const seeded = await this.resolveState(
      this.transientMonitor({ userId: actor.userId, kind: input.kind, condition }),
      now,
      timezone
    )
    const nextCheckAt = this.nextCheckFrom(
      { checkEveryMinutes, endsAt, expiryAskedAt: null },
      settings,
      now
    )

    return db.transaction(async (trx) => {
      if (effective.maxActive !== null) {
        const active = await this.monitors.countActiveForUser(actor.userId, trx)
        if (active >= effective.maxActive) {
          throw new InvalidMonitorRequestException('over_limit')
        }
      }
      const monitor = await this.monitors.create(
        {
          userId: actor.userId,
          kind: input.kind,
          condition,
          connectionId: input.connectionId ?? null,
          targetUrl: input.targetUrl ?? null,
          checkEvery: minutesToInterval(checkEveryMinutes),
          nextCheckAt,
          endsAt,
          lastStateHash: this.stateHash(seeded.stateText),
          // K057-R3: the human value is what rows/tools display; the
          // hash above still keys on the stable state text.
          lastStateText: seeded.value,
          expiryAskedAt: null,
          standingApprovalId: input.standingApprovalId ?? null,
          status: 'active',
        },
        trx
      )
      await this.enqueueCheck(actor.userId, monitor, nextCheckAt, trx)
      await this.activity.append(
        actor,
        {
          action: 'monitor.created',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          // Id + kind only (P018): condition/state text never rides the log.
          params: { monitorId: monitor.id, kind: monitor.kind },
        },
        trx
      )
      return monitor
    })
  }

  /** The owner's alerting monitors (dashboard tab + chat list tool). */
  async listMonitorsForUser(userId: string): Promise<Monitor[]> {
    return this.monitors.findForUser(userId)
  }

  /** One owned monitor; foreign/unknown ids 404 (existence hiding). */
  async getForUser(userId: string, monitorId: string): Promise<Monitor> {
    const monitor = await this.monitors.findByIdForUser(userId, monitorId)
    if (!monitor) {
      throw new MonitorNotFoundException()
    }
    return monitor
  }

  /**
   * Non-throwing twin of {@link getForUser} (K069 spaces, OVR-24):
   * another module's ownership check reads null for foreign ids.
   */
  async findForUser(
    userId: string,
    monitorId: string,
    trx?: TransactionClientContract
  ): Promise<Monitor | null> {
    return this.monitors.findByIdForUser(userId, monitorId, trx)
  }

  /**
   * Stops a monitor (MON-03 always-available stop): active →
   * stopped. A digest row stops by deletion (no row = off, MON-05).
   * Stopping a stopped/expired row is an idempotent no-op.
   */
  async stopMonitor(actor: Actor, monitorId: string): Promise<Monitor> {
    return db.transaction(async (trx) => {
      const monitor = await this.monitors.findByIdForUser(actor.userId, monitorId, trx)
      if (!monitor) {
        throw new MonitorNotFoundException()
      }
      if (monitor.kind === 'digest') {
        await this.monitors.deleteById(monitor.id, trx)
        await this.activity.append(
          actor,
          {
            action: 'monitor.stopped',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'success',
            params: { monitorId: monitor.id, kind: 'digest' },
          },
          trx
        )
        return monitor
      }
      if (monitor.status === 'active') {
        await this.monitors.update(monitor.id, { status: 'stopped', stoppedReason: 'user' }, trx)
        await this.activity.append(
          actor,
          {
            action: 'monitor.stopped',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'success',
            params: { monitorId: monitor.id, kind: monitor.kind },
          },
          trx
        )
      }
      return (await this.monitors.findByIdForUser(actor.userId, monitorId, trx))!
    })
  }

  /**
   * Extends a monitor past its end (MON-03 "أكمل؟" yes): the new
   * end is the later of the current end / now plus `days` (instance
   * default), the ask re-arms, and an expired monitor revives to
   * active with a fresh check schedule.
   */
  async extendMonitor(actor: Actor, monitorId: string, days?: number): Promise<Monitor> {
    const settings = await this.getSettings()
    const effective = await this.monitorLimitsFor(actor)
    const extendDays = days ?? settings.defaultDays
    if (!Number.isInteger(extendDays) || extendDays < 1 || extendDays > 3650) {
      throw new InvalidMonitorRequestException('invalid_ends_at')
    }
    const now = this.now()
    return db.transaction(async (trx) => {
      const monitor = await this.monitors.findByIdForUser(actor.userId, monitorId, trx)
      if (!monitor) {
        throw new MonitorNotFoundException()
      }
      if (monitor.kind === 'digest' || !monitor.endsAt || monitor.status === 'stopped') {
        throw new InvalidMonitorRequestException('not_active')
      }
      const wasExpiredBefore = monitor.status === 'expired'
      // K150: reviving an expired monitor is a new activation —
      // feature access and the active count apply, so extending
      // cannot bypass the limit. Extending an active one is not.
      if (wasExpiredBefore) {
        if (!effective.allowed) {
          throw new InvalidMonitorRequestException('feature_disabled')
        }
        if (effective.maxActive !== null) {
          const active = await this.monitors.countActiveForUser(actor.userId, trx)
          if (active >= effective.maxActive) {
            throw new InvalidMonitorRequestException('over_limit')
          }
        }
      }
      const base = monitor.endsAt.toMillis() > now.toMillis() ? monitor.endsAt : now
      const endsAt = base.plus({ days: extendDays })
      const checkEveryMinutes = Math.max(
        intervalToMinutes(monitor.checkEvery),
        effective.minCheckMinutes
      )
      const nextCheckAt = this.nextCheckFrom(
        { checkEveryMinutes, endsAt, expiryAskedAt: null },
        settings,
        now
      )
      const wasExpired = monitor.status === 'expired'
      const existingNext = monitor.status === 'active' ? monitor.nextCheckAt : null
      const effectiveNext =
        existingNext && existingNext.toMillis() > now.toMillis()
          ? DateTime.fromMillis(Math.min(existingNext.toMillis(), nextCheckAt.toMillis()))
          : nextCheckAt
      await this.monitors.update(
        monitor.id,
        {
          endsAt,
          expiryAskedAt: null,
          status: wasExpired ? 'active' : monitor.status,
          nextCheckAt: effectiveNext,
        },
        trx
      )
      const updated = (await this.monitors.findByIdForUser(actor.userId, monitorId, trx))!
      await this.enqueueCheck(actor.userId, updated, effectiveNext, trx)
      await this.activity.append(
        actor,
        {
          action: 'monitor.extended',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { monitorId: monitor.id, kind: monitor.kind, days: extendDays },
        },
        trx
      )
      return updated
    })
  }

  /** Plain-words condition label for rows/cards/alerts (screens §3.7). */
  labelOf(monitor: Monitor): string {
    const condition = asRecord(monitor.condition)
    if (typeof condition.label === 'string' && condition.label.trim()) {
      return condition.label.trim()
    }
    return monitor.kind
  }

  /** Localized one-line condition summary (MON-01, T103). */
  conditionSummary(monitor: Monitor, locale: string, timezone: string): string {
    const messages = i18nManager.locale(locale)
    const condition = asRecord(monitor.condition)
    const zone = isValidTimezone(timezone) ? timezone : 'UTC'
    if (monitor.kind === 'date') {
      const target = DateTime.fromISO(
        typeof condition.targetDate === 'string' ? condition.targetDate : ''
      )
      const days = typeof condition.thresholdDays === 'number' ? condition.thresholdDays : 0
      return messages.t('schedule.monitor.summary.date', {
        date: target.isValid ? target.setZone(zone).toLocaleString(DateTime.DATE_MED) : '',
        days: String(days),
      })
    }
    if (monitor.kind === 'price') {
      return messages.t('schedule.monitor.summary.price', {
        threshold: String(condition.threshold ?? ''),
      })
    }
    if (monitor.kind === 'digest') {
      return messages.t('schedule.monitor.summary.digest')
    }
    return messages.t('schedule.monitor.summary.change')
  }

  /**
   * MON-04 routing (after the alert transaction commits): the
   * action becomes a K052 planned task; a sensitive plan parks
   * `waiting_input` at planning, `resumeTask(confirmPlan)` queues
   * it, and the K053 runner's sensitive-step gate then decides —
   * a matching standing pre-approval (by the step's action type +
   * display scope) executes it in-turn and reports, otherwise the
   * runner parks the task `waiting_approval` and nothing executes.
   * The monitor's own `standing_approval_id` is the owner's stated
   * preference; the authoritative match stays the K040 lookup.
   */
  private async routeAction(actor: Actor, monitor: Monitor): Promise<string | null> {
    const action = this.actionOf(monitor)
    if (!action) {
      return null
    }
    const conversation = await this.conversations.getOrProvisionMain(monitor.userId)
    const steps: PlannerStepInput[] =
      action.steps && action.steps.length > 0
        ? action.steps
        : [{ kind: 'approval', title: action.title, input: action.payload ?? null }]
    const planned = await this.planning.planTask(actor, {
      title: action.title,
      conversationId: conversation.id,
      steps,
    })
    if (planned.needsReview) {
      await this.planning.resumeTask(actor, planned.taskId, { confirmPlan: true })
    }
    await db.transaction(async (trx) =>
      this.activity.append(
        actor,
        {
          action: 'monitor.action_routed',
          decisionSource: 'automatic',
          result: 'success',
          params: { monitorId: monitor.id, kind: monitor.kind, taskId: planned.taskId },
          taskId: planned.taskId,
        },
        trx
      )
    )
    return planned.taskId
  }

  /**
   * One scheduled check (the BullMQ job entry point, Q-03
   * idempotent): conditional advance keyed on the expected
   * `next_check_at`, so a replayed/superseded job alerts and
   * routes nothing. Unchanged state only reschedules (MON-06
   * silence); a changed triggered state alerts through K053
   * (coalescing-bucket group key) and routes any MON-04 action
   * after commit. Expiry asks fire once inside the warn window;
   * at `ends_at` the row expires (MON-03).
   */
  async checkMonitor(monitorId: string, occurrenceAtIso: string): Promise<CheckOutcome> {
    const expected = DateTime.fromISO(occurrenceAtIso)
    if (!expected.isValid) {
      return 'skipped'
    }
    const snapshot = await this.monitors.findById(monitorId)
    if (!snapshot || snapshot.status !== 'active') {
      return 'skipped'
    }
    if (!snapshot.nextCheckAt || snapshot.nextCheckAt.toMillis() !== expected.toMillis()) {
      return 'skipped'
    }
    const now = this.now()
    const { locale, timezone } = await this.recipientFor(snapshot.userId)
    const actor: Actor = { userId: snapshot.userId, via: 'job' }
    const settings = await this.getSettings()

    if (snapshot.kind === 'digest') {
      return this.fireDigest(snapshot, expected, now, locale, timezone, actor)
    }

    // Expiry wins over resolution: past ends_at the monitor stops
    // asking and stops (MON-03, no-answer path).
    if (snapshot.endsAt && now.toMillis() >= snapshot.endsAt.toMillis()) {
      const expired = await db.transaction(async (trx) => {
        const advanced = await this.monitors.advanceCheck(
          snapshot.id,
          expected,
          { status: 'expired', stoppedReason: 'expired' },
          trx
        )
        if (!advanced) {
          return false
        }
        await this.activity.append(
          actor,
          {
            action: 'monitor.expired',
            decisionSource: 'automatic',
            result: 'success',
            params: { monitorId: snapshot.id, kind: snapshot.kind },
          },
          trx
        )
        return true
      })
      return expired ? 'expired' : 'skipped'
    }

    // EXT-15: a monitor check is metered work even when its source is
    // not a model. Admission runs before the source is touched, so a
    // refusal makes zero upstream calls and the row stays due for a
    // later occurrence; the attempt is completed once, after it.
    const admission = await this.lifecycle.before({
      actor,
      operation: 'monitor',
      source: snapshot.kind,
      taskId: null,
      providerId: snapshot.kind,
      modelId: '',
    })
    if (!admission.allowed) {
      await db.transaction(async (trx) => {
        await this.activity.append(
          actor,
          {
            action: 'monitor.check_refused',
            decisionSource: 'automatic',
            result: 'failed',
            params: {
              monitorId: snapshot.id,
              kind: snapshot.kind,
              reasonCode: admission.reasonCode,
            },
          },
          trx
        )
      })
      return 'skipped'
    }
    const attemptStartedAt = performance.now()
    let state: MonitorState
    try {
      state = await this.resolveState(snapshot, now, timezone)
    } catch (error) {
      await this.finishMonitorAttempt(
        admission.attemptId,
        actor,
        snapshot,
        attemptStartedAt,
        'failed'
      )
      // K057-R2: fail the job so BullMQ backoff retries apply (the
      // row stays due on the same occurrence; the reconciler also
      // treats the failed job as absent). Never complete silently.
      logger.use('app').warn(
        {
          monitorId: snapshot.id,
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Monitor source resolution failed; throwing so the check job retries'
      )
      throw error
    }
    await this.finishMonitorAttempt(
      admission.attemptId,
      actor,
      snapshot,
      attemptStartedAt,
      'succeeded'
    )

    const hash = this.stateHash(state.stateText)
    const changed = !this.hashEquals(snapshot.lastStateHash, hash)
    const triggered = state.triggered && changed
    const checkEveryMinutes = Math.max(
      intervalToMinutes(snapshot.checkEvery),
      settings.minCheckMinutes
    )
    const messages = i18nManager.locale(locale)
    // Filled inside the transaction when the expiry ask fires; the
    // channel button sends run after commit (K057-R5).
    const expiryAsk: { text: string | null; monitorId: string | null } = {
      text: null,
      monitorId: null,
    }

    const outcome = await db.transaction(async (trx): Promise<CheckOutcome> => {
      const monitor = await this.monitors.findById(snapshot.id, trx)
      if (!monitor || monitor.status !== 'active') {
        return 'skipped'
      }
      if (monitor.endsAt && now.toMillis() >= monitor.endsAt.toMillis()) {
        const advanced = await this.monitors.advanceCheck(
          monitor.id,
          expected,
          { status: 'expired', stoppedReason: 'expired' },
          trx
        )
        if (!advanced) {
          return 'skipped'
        }
        await this.activity.append(
          actor,
          {
            action: 'monitor.expired',
            decisionSource: 'automatic',
            result: 'success',
            params: { monitorId: monitor.id, kind: monitor.kind },
          },
          trx
        )
        return 'expired'
      }

      const patch: Parameters<MonitorRepository['advanceCheck']>[2] = {
        lastStateHash: hash,
        // K057-R3: persist the human-readable value, not the bucket text.
        lastStateText: state.value,
      }
      // MON-03 pre-expiry ask, exactly once (stamp rides the patch).
      let askText: string | null = null
      if (
        monitor.endsAt &&
        !monitor.expiryAskedAt &&
        settings.expiryWarnDays > 0 &&
        now.toMillis() >= monitor.endsAt.minus({ days: settings.expiryWarnDays }).toMillis()
      ) {
        patch.expiryAskedAt = now
        askText = messages.t('schedule.monitor.expiryAsk', {
          label: this.labelOf(monitor),
          date: monitor.endsAt.setZone(timezone).toLocaleString(DateTime.DATE_MED),
        })
      }
      const nextCheckAt = this.nextCheckFrom(
        {
          checkEveryMinutes,
          endsAt: monitor.endsAt,
          expiryAskedAt: patch.expiryAskedAt ?? monitor.expiryAskedAt,
        },
        settings,
        now
      )
      patch.nextCheckAt = nextCheckAt

      const advanced = await this.monitors.advanceCheck(monitor.id, expected, patch, trx)
      if (!advanced) {
        return 'skipped'
      }
      await this.enqueueCheck(monitor.userId, monitor, nextCheckAt, trx)

      if (askText) {
        expiryAsk.text = askText
        expiryAsk.monitorId = monitor.id
        const conversation = await this.conversations.getOrProvisionMain(monitor.userId, trx)
        await this.conversations.appendMessage(
          actor,
          {
            conversationId: conversation.id,
            role: 'system',
            inputType: 'text',
            content: askText,
          },
          trx
        )
        await this.notifications.createTaskNotification(
          {
            userId: monitor.userId,
            kind: 'monitor.expiry_ask',
            taskId: null,
            text: askText,
            urgent: true,
            groupKey: `monitor-expiry:${monitor.id}`,
          },
          trx
        )
        await this.activity.append(
          actor,
          {
            action: 'monitor.expiry_asked',
            decisionSource: 'automatic',
            result: 'success',
            params: { monitorId: monitor.id, kind: monitor.kind },
          },
          trx
        )
      }

      if (triggered) {
        await this.activity.append(
          actor,
          {
            action: 'monitor.triggered',
            decisionSource: 'automatic',
            result: 'success',
            params: { monitorId: monitor.id, kind: monitor.kind },
          },
          trx
        )
        // K057-R1 (MON-06): alerts inside one coalescing bucket
        // GROUP into a single notification row — the first creates
        // it with deliver_after at bucket close, later ones append
        // their line into the still-undelivered row. Nothing is
        // dropped; the hash advance above already landed.
        const windowMs = Math.max(1, settings.coalesceWindowMinutes * 60_000)
        const bucketStartMs = Math.floor(now.toMillis() / windowMs) * windowMs
        const groupKey = `monitor-alert:${bucketStartMs}`
        const alertLine = messages.t('schedule.monitor.alert', {
          label: this.labelOf(monitor),
          value: state.value,
        })
        const appended = await this.notifications.appendToGroupedNotification(
          monitor.userId,
          groupKey,
          alertLine,
          trx
        )
        if (!appended) {
          await this.notifications.createGroupedNotification(
            {
              userId: monitor.userId,
              kind: 'monitor.alert',
              text: alertLine,
              groupKey,
              deliverAfter: DateTime.fromMillis(bucketStartMs + windowMs),
            },
            trx
          )
        }
        return 'triggered'
      }
      return 'checked'
    })
    if (outcome === 'skipped') {
      return 'skipped'
    }
    // K057-R5: the ask row + chat message landed in the transaction
    // above (the durable record); channel buttons go out after
    // commit like the reminder fire sends (extend/stop callbacks).
    if (expiryAsk.text && expiryAsk.monitorId) {
      await this.sendExpiryAskButtons(snapshot.userId, expiryAsk.monitorId, expiryAsk.text, locale)
    }
    if (outcome === 'triggered' && this.actionOf(snapshot)) {
      try {
        await this.routeAction(actor, snapshot)
      } catch (error) {
        logger.use('app').warn(
          {
            monitorId: snapshot.id,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Monitor action routing failed after the alert landed; the alert stands'
        )
      }
    }
    return outcome
  }

  /** Digest condition as stored: `{time, sections}` with defaults. */
  private digestCondition(monitor: Monitor): { time: string; sections: string[] } {
    const condition = asRecord(monitor.condition)
    const time =
      typeof condition.time === 'string' && HH_MM.test(condition.time)
        ? condition.time
        : DEFAULT_DIGEST_TIME
    const sections = Array.isArray(condition.sections)
      ? condition.sections.filter((item): item is string => typeof item === 'string')
      : [...DIGEST_SECTIONS]
    return { time, sections }
  }

  /**
   * Composes one digest text from live reads (MON-05): today's
   * reminders, open task states, due commitment memories, and the
   * pending-approval count — only the user's chosen sections, in
   * canonical order; unknown section keys are skipped.
   */
  private async composeDigest(
    userId: string,
    sections: string[],
    timezone: string,
    locale: string,
    now: DateTime
  ): Promise<{ text: string; rendered: string[] }> {
    const messages = i18nManager.locale(locale)
    const requested = new Set(sections)
    const lines: string[] = [messages.t('schedule.monitor.digest.title')]
    const rendered: string[] = []

    if (requested.has('reminders')) {
      rendered.push('reminders')
      lines.push(messages.t('schedule.monitor.digest.sections.reminders'))
      const zone = isValidTimezone(timezone) ? timezone : 'UTC'
      const dayStart = now.setZone(zone).startOf('day')
      const dayEnd = dayStart.plus({ days: 1 })
      const allReminders = await this.reminders.listRemindersForUser(userId)
      const todays = allReminders
        .filter((reminder) => reminder.status === 'active')
        .map((reminder) => ({ reminder, at: effectiveFireAt(reminder) }))
        .filter(
          (entry) =>
            entry.at &&
            entry.at.toMillis() >= dayStart.toMillis() &&
            entry.at.toMillis() < dayEnd.toMillis()
        )
        .slice(0, 5)
      if (todays.length === 0) {
        lines.push(messages.t('schedule.monitor.digest.none'))
      } else {
        for (const entry of todays) {
          const at = entry.at!.setZone(zone).toFormat('HH:mm')
          lines.push(`${at} ${entry.reminder.body}`)
        }
      }
    }

    if (requested.has('tasks')) {
      rendered.push('tasks')
      lines.push(messages.t('schedule.monitor.digest.sections.tasks'))
      const tasks = await this.conversations.listTasksForUserByStatuses(
        userId,
        TASK_SECTION_STATUSES
      )
      if (tasks.length === 0) {
        lines.push(messages.t('schedule.monitor.digest.none'))
      } else {
        for (const task of tasks.slice(0, 5)) {
          lines.push(task.title?.trim() ? task.title : task.id.slice(0, 8))
        }
      }
    }

    if (requested.has('commitments')) {
      rendered.push('commitments')
      lines.push(messages.t('schedule.monitor.digest.sections.commitments'))
      const commitments = await this.memories.listSaved(userId, { type: 'commitment' })
      if (commitments.length === 0) {
        lines.push(messages.t('schedule.monitor.digest.none'))
      } else {
        for (const memory of commitments.slice(0, 5)) {
          lines.push(memory.content)
        }
      }
    }

    if (requested.has('approvals')) {
      rendered.push('approvals')
      lines.push(messages.t('schedule.monitor.digest.sections.approvals'))
      const pending = await this.approvals.countPendingApprovalsForUser(userId)
      lines.push(messages.t('schedule.monitor.digest.pendingApprovals', { count: String(pending) }))
    }

    return { text: lines.join('\n'), rendered }
  }

  /**
   * Sends the expiry ask to the owner's notification channels WITH
   * extend/stop buttons (K057-R5, reminder-fire pattern): the
   * notification row + chat message from the check transaction
   * remain the durable record, so identities without a supporting
   * channel simply keep the text ask. Button presses land in
   * {@link handleChannelCallback} via the telegram inbound job.
   */
  private async sendExpiryAskButtons(
    userId: string,
    monitorId: string,
    text: string,
    locale: string
  ): Promise<void> {
    const labels = i18nManager.locale(locale)
    const identities = await this.outbound.listOutboundIdentitiesForUser(userId)
    for (const identity of identities.filter((item) => item.notificationsEnabled)) {
      try {
        await this.outbound.send(identity, text, {
          kind: 'monitor_expiry',
          deliveryKey: `monitor-expiry-ask:${monitorId}:${identity.id}`,
          buttons: [
            {
              label: labels.t('schedule.monitor.extend'),
              callbackData: `monitor_extend:${monitorId}`,
            },
            {
              label: labels.t('schedule.monitor.stop'),
              callbackData: `monitor_stop:${monitorId}`,
            },
          ],
        })
      } catch (error) {
        logger.use('app').warn(
          {
            monitorId,
            identityId: identity.id,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Monitor expiry-ask channel delivery failed; the notification row stands'
        )
      }
    }
  }

  /** Fires one digest occurrence: compose, notify (urgent — user-set time), reschedule daily. */
  private async fireDigest(
    snapshot: Monitor,
    expected: DateTime,
    now: DateTime,
    locale: string,
    timezone: string,
    actor: Actor
  ): Promise<CheckOutcome> {
    const { time, sections } = this.digestCondition(snapshot)
    const { text, rendered } = await this.composeDigest(
      snapshot.userId,
      sections,
      timezone,
      locale,
      now
    )
    const nextCheckAt = nextDailyAt(time, timezone, now)
    const outcome = await db.transaction(async (trx): Promise<CheckOutcome> => {
      const advanced = await this.monitors.advanceCheck(snapshot.id, expected, { nextCheckAt }, trx)
      if (!advanced) {
        return 'skipped'
      }
      await this.enqueueCheck(snapshot.userId, snapshot, nextCheckAt, trx)
      const dayKey = now.setZone(timezone).toFormat('yyyy-MM-dd')
      const createdId = await this.notifications.createTaskNotification(
        {
          userId: snapshot.userId,
          kind: 'monitor.digest',
          taskId: null,
          text,
          urgent: true,
          groupKey: `digest:${snapshot.userId}:${dayKey}`,
        },
        trx
      )
      // K057-R1 (corroborated): suppressed as a same-day duplicate —
      // honestly NOT sent: no digest_sent activity, no sent outcome.
      if (!createdId) {
        logger
          .use('app')
          .warn(
            { monitorId: snapshot.id },
            'Monitor digest suppressed as a same-day duplicate; not marked sent'
          )
        return 'checked'
      }
      await this.activity.append(
        actor,
        {
          action: 'monitor.digest_sent',
          decisionSource: 'automatic',
          result: 'success',
          params: {
            monitorId: snapshot.id,
            kind: 'digest',
            sectionCount: rendered.length,
          },
        },
        trx
      )
      return 'digest_sent'
    })
    return outcome
  }

  /** The owner's digest configuration (off = no row, MON-05). */
  async getDigest(userId: string): Promise<DigestResource> {
    const row = await this.monitors.findActiveDigestForUser(userId)
    if (!row) {
      return {
        enabled: false,
        monitorId: null,
        time: DEFAULT_DIGEST_TIME,
        sections: [...DIGEST_SECTIONS],
        knownSections: [...DIGEST_SECTIONS],
      }
    }
    const { time, sections } = this.digestCondition(row)
    return {
      enabled: true,
      monitorId: row.id,
      time,
      sections,
      knownSections: [...DIGEST_SECTIONS],
    }
  }

  /**
   * Enables/updates/disables the morning digest (MON-05): the
   * summaries-tab switch creates/updates the single digest row,
   * turning it off deletes the row. User-set time fires even in
   * quiet hours (urgent delivery at the chosen minute).
   */
  async setDigest(actor: Actor, input: DigestInput): Promise<DigestResource> {
    const now = this.now()
    if (!input.enabled) {
      await db.transaction(async (trx) => {
        const existing = await this.monitors.findActiveDigestForUser(actor.userId, trx)
        if (existing) {
          await this.monitors.deleteById(existing.id, trx)
          await this.activity.append(
            actor,
            {
              action: 'monitor.digest_disabled',
              decisionSource: actor.via === 'job' ? 'automatic' : 'user',
              result: 'success',
              params: { monitorId: existing.id, kind: 'digest' },
            },
            trx
          )
        }
      })
      return {
        enabled: false,
        monitorId: null,
        time: DEFAULT_DIGEST_TIME,
        sections: [...DIGEST_SECTIONS],
        knownSections: [...DIGEST_SECTIONS],
      }
    }
    const time = input.time ?? DEFAULT_DIGEST_TIME
    if (!HH_MM.test(time)) {
      throw new InvalidMonitorRequestException('invalid_time')
    }
    let sections: string[]
    if (input.sections !== undefined) {
      if (
        !Array.isArray(input.sections) ||
        input.sections.length > 20 ||
        !input.sections.every((item) => typeof item === 'string' && item.length <= 40)
      ) {
        throw new InvalidMonitorRequestException('invalid_sections')
      }
      // The summaries form posts a `__none__` sentinel so an
      // all-unchecked submit still arrives as an (empty) array.
      sections = [...new Set(input.sections.filter((item) => item !== '__none__'))]
    } else {
      sections = [...DIGEST_SECTIONS]
    }
    const { timezone } = await this.recipientFor(actor.userId)
    const nextCheckAt = nextDailyAt(time, timezone, now)
    const condition = { time, sections }

    return db.transaction(async (trx) => {
      const existing = await this.monitors.findActiveDigestForUser(actor.userId, trx)
      let row: Monitor
      if (existing) {
        await this.monitors.update(
          existing.id,
          { condition, nextCheckAt, checkEvery: minutesToInterval(1440) },
          trx
        )
        row = (await this.monitors.findByIdForUser(actor.userId, existing.id, trx))!
      } else {
        row = await this.monitors.create(
          {
            userId: actor.userId,
            kind: 'digest',
            condition,
            connectionId: null,
            targetUrl: null,
            checkEvery: minutesToInterval(1440),
            nextCheckAt,
            endsAt: null,
            lastStateHash: null,
            lastStateText: null,
            expiryAskedAt: null,
            standingApprovalId: null,
            status: 'active',
          },
          trx
        )
      }
      await this.enqueueCheck(actor.userId, row, nextCheckAt, trx)
      await this.activity.append(
        actor,
        {
          action: existing ? 'monitor.digest_updated' : 'monitor.digest_enabled',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { monitorId: row.id, kind: 'digest', sectionCount: sections.length },
        },
        trx
      )
      return {
        enabled: true,
        monitorId: row.id,
        time,
        sections,
        knownSections: [...DIGEST_SECTIONS],
      }
    })
  }

  /**
   * Q-06 reconciler: every active monitor whose BullMQ job is
   * missing (Redis wipe, dropped queue) gets its next check
   * re-enqueued from the DB with the deterministic job id, so a
   * live job is never duplicated. Digest rows ride the same path
   * (`next_check_at` is their daily fire instant).
   */
  async reconcileSchedules(): Promise<number> {
    const queue = await app.container.make('queue')
    const definition = queue.getDefinition(MONITOR_CHECK_JOB_NAME)
    const now = this.now()
    const active = await this.monitors.findActiveScheduled(500)
    let enqueued = 0
    for (const monitor of active) {
      if (!monitor.nextCheckAt) {
        continue
      }
      const jobId = monitorCheckJobId(monitor.id, monitor.nextCheckAt)
      try {
        const state = await queue.getJobState(MONITOR_CHECK_JOB_NAME, jobId)
        if (state !== undefined && state !== 'completed' && state !== 'failed') {
          continue
        }
        // K057-R2: a completed/failed job under this id is a dead
        // end — BullMQ would dedupe a re-enqueue against it. Remove
        // it first so the fresh occurrence actually lands.
        if (state !== undefined) {
          await queue.removeJob(MONITOR_CHECK_JOB_NAME, jobId).catch(() => false)
        }
        await queue.enqueue(
          MONITOR_CHECK_JOB_NAME,
          { monitorId: monitor.id, occurrenceAt: monitor.nextCheckAt.toISO() },
          {
            jobId,
            version: definition?.version,
            delay: Math.max(0, monitor.nextCheckAt.toMillis() - now.toMillis()),
          }
        )
        enqueued++
      } catch (error) {
        logger.use('app').warn(
          {
            monitorId: monitor.id,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Monitor reconcile enqueue failed; the next sweep retries'
        )
      }
    }
    return enqueued
  }

  /**
   * Channel buttons on the expiry ask: `monitor_extend:<id>`
   * extends by the instance default, `monitor_stop:<id>` stops.
   * Foreign ids answer "not available" (existence hiding).
   */
  async handleChannelCallback(input: {
    userId: string
    callbackData: string | undefined | null
  }): Promise<{ outcome: 'extended' | 'stopped' | 'ignored'; text: string }> {
    const data = input.callbackData ?? ''
    const extend = data.match(/^monitor_extend:([0-9a-f-]{36})$/i)
    const stop = data.match(/^monitor_stop:([0-9a-f-]{36})$/i)
    const actor: Actor = { userId: input.userId, via: 'channel' }
    try {
      if (extend) {
        await this.extendMonitor(actor, extend[1])
        return {
          outcome: 'extended',
          text: await this.localeText(input.userId, 'schedule.monitor.callback.extended'),
        }
      }
      if (stop) {
        await this.stopMonitor(actor, stop[1])
        return {
          outcome: 'stopped',
          text: await this.localeText(input.userId, 'schedule.monitor.callback.stopped'),
        }
      }
    } catch (error) {
      if (
        error instanceof MonitorNotFoundException ||
        error instanceof InvalidMonitorRequestException
      ) {
        return {
          outcome: 'ignored',
          text: await this.localeText(input.userId, 'schedule.monitor.callback.notAvailable'),
        }
      }
      throw error
    }
    return {
      outcome: 'ignored',
      text: await this.localeText(input.userId, 'schedule.monitor.callback.notAvailable'),
    }
  }

  private async localeText(userId: string, key: string): Promise<string> {
    const { locale } = await this.recipientFor(userId)
    return i18nManager.locale(locale).t(key)
  }

  /**
   * Tx-joining connection cascade (K062, INT-21/23): stops every
   * active monitor bound to the connection inside the caller's
   * transaction, one `monitor.stopped` activity line each. Returns
   * the rows that changed so the caller can name them in its notice.
   */
  async stopMonitorsForConnectionInTransaction(
    actor: Actor,
    connectionId: string,
    trx: TransactionClientContract
  ): Promise<Monitor[]> {
    const bound = await this.monitors.findByConnectionForUser(actor.userId, connectionId, trx)
    const stopped: Monitor[] = []
    for (const monitor of bound) {
      if (monitor.kind === 'digest' || monitor.status !== 'active') {
        continue
      }
      await this.monitors.update(
        monitor.id,
        { status: 'stopped', stoppedReason: 'connection' },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'monitor.stopped',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { monitorId: monitor.id, kind: monitor.kind, connectionId },
        },
        trx
      )
      stopped.push(monitor)
    }
    return stopped
  }

  /**
   * Tx-joining reconnect resume (K062, INT-23): reactivates the
   * stopped monitors bound to the connection inside the caller's
   * transaction and re-arms their next check at now; the reconciler
   * picks them up from Postgres state (Q-06). One
   * `monitor.resumed` activity line each.
   */
  async resumeMonitorsForConnectionInTransaction(
    actor: Actor,
    connectionId: string,
    trx: TransactionClientContract
  ): Promise<Monitor[]> {
    const effective = await this.monitorLimitsFor(actor)
    const bound = await this.monitors.findByConnectionForUser(actor.userId, connectionId, trx)
    const resumed: Monitor[] = []
    for (const monitor of bound) {
      // K062-R8: only connection-stopped monitors resume — a
      // user-stopped or expired watch stays stopped (INT-23).
      if (
        monitor.kind === 'digest' ||
        monitor.status !== 'stopped' ||
        monitor.stoppedReason !== 'connection'
      ) {
        continue
      }
      // K150: reconnect-resume cannot bypass the actor's limits —
      // a refused monitor stays stopped (existing data untouched)
      // and the refusal is logged in the caller's transaction.
      const active =
        effective.maxActive !== null ? await this.monitors.countActiveForUser(actor.userId, trx) : 0
      if (!effective.allowed || (effective.maxActive !== null && active >= effective.maxActive)) {
        await this.activity.append(
          actor,
          {
            action: 'monitor.resume_refused',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'rejected',
            params: {
              monitorId: monitor.id,
              kind: monitor.kind,
              reason: !effective.allowed ? 'feature_disabled' : 'over_limit',
            },
          },
          trx
        )
        continue
      }
      await this.monitors.update(
        monitor.id,
        { status: 'active', nextCheckAt: DateTime.now(), stoppedReason: null },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'monitor.resumed',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { monitorId: monitor.id, kind: monitor.kind, connectionId },
        },
        trx
      )
      resumed.push(monitor)
    }
    return resumed
  }

  /** Tx-joining wipe of every monitor of the owner (K046 everything erasure). */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.monitors.deleteAllForUser(userId, trx)
  }
}
