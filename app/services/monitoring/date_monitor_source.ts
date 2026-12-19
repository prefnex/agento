import { DateTime } from 'luxon'
import type Monitor from '#models/monitor'
import type { MonitorSource, MonitorState } from '#contracts/monitor_source'

/**
 * The only built-in monitor source (K057, P015 MON-01): countdowns
 * and deadlines from the condition's `{targetDate, thresholdDays}`
 * — self-contained, no external data needed. State is the
 * whole-days-remaining bucket in the owner's timezone: one stable
 * `date:pending` text while outside the threshold (silence), then
 * one bucket per day inside it, so alerts arrive at most daily.
 */
export class DateMonitorSource implements MonitorSource {
  readonly kind = 'date'

  async resolve(monitor: Monitor, now: DateTime, timezone: string): Promise<MonitorState> {
    const condition =
      typeof monitor.condition === 'object' &&
      monitor.condition !== null &&
      !Array.isArray(monitor.condition)
        ? (monitor.condition as Record<string, unknown>)
        : {}
    const target = DateTime.fromISO(
      typeof condition.targetDate === 'string' ? condition.targetDate : ''
    )
    if (!target.isValid) {
      throw new Error('date monitor condition.targetDate is missing or invalid')
    }
    const threshold =
      typeof condition.thresholdDays === 'number' &&
      Number.isInteger(condition.thresholdDays) &&
      condition.thresholdDays >= 0
        ? condition.thresholdDays
        : 0
    const zone = DateTime.now().setZone(timezone).isValid ? timezone : 'UTC'
    const targetInZone = target.setZone(zone)
    const nowInZone = now.setZone(zone)
    const days = Math.floor(targetInZone.startOf('day').diff(nowInZone.startOf('day'), 'days').days)
    const triggered = days <= threshold
    return {
      value: targetInZone.toFormat('yyyy-MM-dd'),
      stateText: triggered ? `date:${days}` : 'date:pending',
      triggered,
    }
  }
}
