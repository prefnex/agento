import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-14, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * This supplements `ResourceLimits` (EXT-04) for dimensions that contract
 * does not name: the monitor count is read through both, and the remaining
 * limits here cover the monitor check floor, the active reminder count,
 * the per-file size cap, the hosted storage quota, linked accounts, the
 * voice session duration, parallel tasks, feature access and retention.
 * Existing `ResourceLimits` signatures keep working unchanged (EXT-14).
 *
 * Every numeric field is `null` when no limit is enforced for that
 * dimension, so a `null` policy retains instance-setting behaviour.
 * `allowedFeatures: null` means every known feature may be used; a list
 * means only the named features may be used.
 */
export interface ActorResourcePolicy {
  maxMonitors: number | null
  minMonitorCheckMinutes: number | null
  maxReminders: number | null
  maxFileSizeBytes: number | null
  maxHostedStorageBytes: number | null
  maxLinkedAccounts: number | null
  maxVoiceSeconds: number | null
  maxParallelTasks: number | null
  maxRetentionDays: number | null
  allowedFeatures: readonly string[] | null
}

/** Feature keys a policy may allow or refuse (neutral names, EXT-14). */
export const RESOURCE_FEATURES = ['monitors', 'reminders', 'files', 'voice', 'connections'] as const
export type ResourceFeature = (typeof RESOURCE_FEATURES)[number]

/** The tightest non-null limit among the given values; `null` when all are unset. */
export function tightestLimit(...values: readonly (number | null | undefined)[]): number | null {
  let tightest: number | null = null
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      tightest = tightest === null ? value : Math.min(tightest, value)
    }
  }
  return tightest
}

/** Whether `policy` permits `feature`; a null allow-list permits everything. */
export function policyAllowsFeature(
  policy: Pick<ActorResourcePolicy, 'allowedFeatures'>,
  feature: ResourceFeature
): boolean {
  return policy.allowedFeatures === null || policy.allowedFeatures.includes(feature)
}

export default abstract class ResourcePolicy {
  abstract forActor(actor: Actor): Promise<ActorResourcePolicy>
}
