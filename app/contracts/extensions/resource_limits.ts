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
  /**
   * Active+stopped connections per user (K062, INT-05). Optional so
   * existing implementations keep satisfying the contract;
   * absent reads as unlimited. The core default fills it from the
   * `connections_max_active` instance setting.
   */
  maxConnections?: number | null
  /**
   * Spaces per user (K069, SPC-06). Optional so existing
   * implementations keep satisfying the contract; `null`/absent =
   * unlimited. The core default leaves it unlimited.
   */
  maxSpaces?: number | null
}

export default abstract class ResourceLimits {
  abstract forActor(actor: Actor): Promise<UserResourceLimits>
}
