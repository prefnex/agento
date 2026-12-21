/**
 * Ephemeral daily cache of each user's top-5 pinned tool names
 * (K086, AG-19): avoids re-aggregating 30 days of `task_steps` on
 * every turn. Postgres `task_steps` remains the source of truth —
 * losing this cache only costs one aggregation query per user per
 * day.
 *
 * This abstract class is the container token (ARC-21). The production
 * implementation is Redis-backed (`integrations/queue`), so worker
 * processes share the cache; the in-memory implementation remains for
 * tests.
 */
export abstract class PinnedToolsStore {
  /** Cached pinned tool names for `(userId, dayKey)`, or `null` on cache miss. */
  abstract get(userId: string, dayKey: string): Promise<string[] | null>
  /** Caches pinned tool names for `(userId, dayKey)` (TTL ~24h). */
  abstract set(userId: string, dayKey: string, toolNames: readonly string[]): Promise<void>
}
