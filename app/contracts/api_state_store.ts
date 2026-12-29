/**
 * Short-lived state of an API sign-in or device (T109 API-14): what the
 * site keeps in the session, such as a pending 2FA challenge or the last
 * re-authentication. Losing it only makes the user repeat the step.
 *
 * This abstract class is the container token (ARC-21). Production binds
 * the Redis implementation, so every server sees the same state.
 */
export abstract class ApiStateStore {
  /** Stores a JSON value under `(kind, key)` for `ttlSeconds`. */
  abstract put(kind: string, key: string, value: unknown, ttlSeconds: number): Promise<void>
  /** The stored value, or `null` when missing or expired. */
  abstract get(kind: string, key: string): Promise<unknown>
  /** Returns the value and deletes it in one step: only one caller gets it. */
  abstract take(kind: string, key: string): Promise<unknown>
}
