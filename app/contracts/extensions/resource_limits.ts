import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-04, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * A `null` field means no limit is enforced for that dimension.
 */
export interface UserResourceLimits {
  maxParallelTasks: number | null
  maxMonitors: number | null
  maxStorageBytes: number | null
  activityLogRetentionDays: number | null
}

export default abstract class ResourceLimits {
  abstract forActor(actor: Actor): Promise<UserResourceLimits>
}
