import type { DateTime } from 'luxon'
import type Monitor from '#models/monitor'

/**
 * One resolved check of a monitor (K057, P015 MON-01/06): the
 * source reads its target and reports the current state. The
 * engine hashes `stateText` — unchanged text stays silent,
 * changed text alerts. `triggered` marks states that cross the
 * monitor's condition (a date countdown inside its threshold, a
 * price past its line); untriggered states never alert and never
 * route actions, they only refresh the stored hash.
 */
export interface MonitorState {
  /** Human-readable current value (dashboard "last value", alert text). */
  value: string
  /** Stable text hashed for change detection (MON-06). */
  stateText: string
  /** Whether the condition currently fires. */
  triggered: boolean
}

/**
 * Pluggable check source (K057 §How 2, T800 extension point): the
 * only built-in implementation is `date` (countdowns/deadlines, no
 * external data). Price/change implementations arrive with
 * connectors (R39) and web access (R41) behind this same contract;
 * tests register fakes. External content a source returns is
 * user/source data, never instructions (APR-30 framing in alerts).
 */
export interface MonitorSource {
  readonly kind: string
  resolve(monitor: Monitor, now: DateTime, timezone: string): Promise<MonitorState>
}
