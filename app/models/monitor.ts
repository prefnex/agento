import { scope } from '@adonisjs/lucid/orm'
import { MonitorSchema } from '#database/schema'

/** Monitor kinds (database.md §7), mirrored by the migration CHECK. */
export const MONITOR_KINDS = ['change', 'price', 'date', 'digest'] as const
export type MonitorKind = (typeof MONITOR_KINDS)[number]

/** Monitor states (database.md §7), mirrored by the migration CHECK. */
export const MONITOR_STATUSES = ['active', 'expired', 'stopped'] as const
export type MonitorStatus = (typeof MONITOR_STATUSES)[number]

/**
 * Parses a Postgres interval value (read back as text like
 * `1 day`, `00:15:00`, `7 00:00:00`) into whole minutes. Unknown
 * shapes read 0 — callers treat a non-positive result as broken
 * scheduling data rather than guessing (K057).
 */
export function intervalToMinutes(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value)
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const num = (key: string) => (typeof record[key] === 'number' ? (record[key] as number) : 0)
    return Math.round(num('days') * 1440 + num('hours') * 60 + num('minutes') + num('seconds') / 60)
  }
  if (typeof value !== 'string') {
    return 0
  }
  const text = value.trim().toLowerCase()
  let total = 0
  const days = text.match(/(\d+(?:\.\d+)?)\s*days?/)
  if (days) {
    total += Number(days[1]) * 1440
  }
  const clock = text.match(/(?:(\d+)\s+)?(\d+):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?/)
  if (!days && clock) {
    total += Number(clock[2]) * 60 + Number(clock[3]) + Number(clock[4] ?? 0) / 60
  }
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*minutes?/)
  if (minutes && !clock) {
    total += Number(minutes[1])
  }
  const hours = text.match(/(\d+(?:\.\d+)?)\s*hours?/)
  if (hours && !clock && !days) {
    total += Number(hours[1]) * 60
  }
  return Math.round(total)
}

/** Interval text for `minutes` (the unit the service schedules in). */
export function minutesToInterval(minutes: number): string {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440
    return days === 1 ? '1 day' : `${days} days`
  }
  return `${minutes} minutes`
}

export default class Monitor extends MonitorSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
