/**
 * Ephemeral per-conversation turn lock state (QL-13): one holder token
 * per conversation lock key, with a TTL the holder renews while its
 * turn runs. This is queue-local bookkeeping, not source-of-truth
 * data — Postgres fencing (latest task per conversation) is the truth
 * (DAC-44), so losing a lock only costs serialization precision, never
 * correctness.
 *
 * This abstract class is the container token (ARC-21). The production
 * implementation is Redis-backed (integrations/queue), so locks are
 * atomic across worker processes; the in-memory implementation remains
 * for tests. Ownership is by token: renew/release only ever succeed
 * for the token that acquired the lock.
 */
export abstract class ConversationLockStore {
  /**
   * Takes the lock for `token` when it is free or expired. Resolves
   * `true` when this caller now holds it.
   */
  abstract acquire(key: string, token: string, ttlMs: number, nowMs: number): Promise<boolean>
  /**
   * Extends the lock's TTL when `token` still owns it. Resolves `false`
   * when ownership was lost (expired and taken over, or released).
   */
  abstract renew(key: string, token: string, ttlMs: number, nowMs: number): Promise<boolean>
  /** Releases the lock when `token` still owns it; a no-op otherwise. */
  abstract release(key: string, token: string): Promise<void>
}
