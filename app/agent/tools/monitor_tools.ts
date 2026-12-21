import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import type Monitor from '#models/monitor'
import { intervalToMinutes } from '#models/monitor'
import MonitorService from '#services/monitoring/monitor_service'
import type { Actor } from '#services/actor'
import MonitorNotFoundException from '#exceptions/monitoring/monitor_not_found_exception'
import InvalidMonitorRequestException from '#exceptions/monitoring/invalid_monitor_request_exception'

export interface MonitorToolDeps {
  monitors: MonitorService
}

export type MonitorToolDepsResolver = () => Promise<MonitorToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveMonitorToolDepsFromContainer(): Promise<MonitorToolDeps> {
  return { monitors: await app.container.make(MonitorService) }
}

function actorFor(ctx: AssistantToolContext): Actor {
  return { userId: ctx.userId, via: 'channel' }
}

function invalidMonitorOutcome(error: unknown): Record<string, unknown> | null {
  if (error instanceof InvalidMonitorRequestException) {
    return {
      outcome: error.reason === 'source_unavailable' ? 'source_unavailable' : 'invalid',
      reason: error.reason,
      // Honest failure (K057): the model asks the user to clarify
      // the condition; nothing was persisted.
      instruction: 'ask_user_to_clarify',
    }
  }
  if (error instanceof MonitorNotFoundException) {
    return { outcome: 'not_found' }
  }
  return null
}

function monitorSummary(monitor: Monitor): Record<string, unknown> {
  return {
    monitorId: monitor.id,
    kind: monitor.kind,
    status: monitor.status,
    condition: monitor.condition,
    checkEveryMinutes: intervalToMinutes(monitor.checkEvery),
    nextCheckAt: monitor.nextCheckAt?.toISO() ?? null,
    endsAt: monitor.endsAt?.toISO() ?? null,
    lastStateText: monitor.lastStateText,
  }
}

/**
 * `create_monitor` (K057, MON-01/03): the model parses the user's
 * words into a kind + condition object — `date` takes
 * `{targetDate, thresholdDays?, label?}`, `price` takes
 * `{threshold, label?}` — and an optional MON-04 `action` inside
 * the condition. The service validates per kind and floors the
 * cadence at the instance minimum; unregistered kinds (no source
 * implementation yet) are refused honestly. Non-sensitive inline.
 */
export class CreateMonitorTool implements AssistantTool {
  name = 'create_monitor'
  category = 'monitors' as const
  summary = 'Create a change, date, or price watch'
  description =
    'Create a monitor that watches for a change and alerts only when something actually changes. kind is one of date|price|change. For date give condition {targetDate: ISO date, thresholdDays: days-before to start alerting, label}. For price give condition {threshold: number, label}. Optionally set checkEveryMinutes (floored at the instance minimum) and endsAt (ISO; default 30 days). A condition.action {title, steps?, payload?} routes a triggered action through approvals — never auto-executed without a standing pre-approval.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      kind: { type: 'string' },
      condition: { type: 'object' },
      checkEveryMinutes: { type: 'number' },
      endsAt: { type: 'string' },
    },
    required: ['kind', 'condition'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    kind: vine.string().trim().minLength(1).maxLength(20),
    condition: vine.record(vine.any()),
    checkEveryMinutes: vine.number().withoutDecimals().min(1).max(86400).optional(),
    endsAt: vine.string().trim().minLength(1).maxLength(80).optional(),
  })

  constructor(private resolveDeps: MonitorToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { monitors } = await this.resolveDeps()
    try {
      const monitor = await monitors.createMonitor(actorFor(ctx), {
        kind: args.kind as string,
        condition: args.condition as Record<string, unknown>,
        checkEveryMinutes: args.checkEveryMinutes as number | undefined,
        endsAt: args.endsAt as string | undefined,
      })
      return { outcome: 'created', ...monitorSummary(monitor) }
    } catch (error) {
      const mapped = invalidMonitorOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/** `list_monitors` (K057, MON-01 chat half): the owner's watches with cadence, end and last state. */
export class ListMonitorsTool implements AssistantTool {
  name = 'list_monitors'
  category = 'monitors' as const
  summary = 'List active and past monitors'
  description =
    "List the user's monitors (watches) with kind, condition, check cadence, end date and last observed state."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = { type: 'object', properties: {}, additionalProperties: false }
  parametersValidator = vine.create({})

  constructor(private resolveDeps: MonitorToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, _args: Record<string, unknown>): Promise<unknown> {
    const { monitors } = await this.resolveDeps()
    const listed = await monitors.listMonitorsForUser(ctx.userId)
    return { outcome: 'listed', monitors: listed.map((monitor) => monitorSummary(monitor)) }
  }
}

/** `stop_monitor` (K057, MON-03): stop a watch by id from `list_monitors`. */
export class StopMonitorTool implements AssistantTool {
  name = 'stop_monitor'
  category = 'monitors' as const
  summary = 'Stop a monitor by id'
  description = 'Stop a monitor (watch) by its id (from list_monitors).'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      monitorId: { type: 'string' },
    },
    required: ['monitorId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    monitorId: vine.string().trim().uuid(),
  })

  constructor(private resolveDeps: MonitorToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { monitors } = await this.resolveDeps()
    try {
      const monitor = await monitors.stopMonitor(actorFor(ctx), args.monitorId as string)
      return { outcome: 'stopped', monitorId: monitor.id, status: monitor.status }
    } catch (error) {
      const mapped = invalidMonitorOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/** Every K057 monitor tool, registered in the AI provider (AG-02). */
export function createMonitorTools(resolveDeps: MonitorToolDepsResolver): AssistantTool[] {
  return [
    new CreateMonitorTool(resolveDeps),
    new ListMonitorsTool(resolveDeps),
    new StopMonitorTool(resolveDeps),
  ]
}
