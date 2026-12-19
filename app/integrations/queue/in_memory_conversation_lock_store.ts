import { ConversationLockStore } from '#contracts/conversation_lock_store'

/**
 * In-memory {@link ConversationLockStore} for tests (production binds
 * the Redis implementation). Each method's check-and-set runs
 * synchronously (no `await` between read and write), mirroring the
 * Redis atomicity. Locks expire lazily against the caller's clock.
 */
export default class InMemoryConversationLockStore extends ConversationLockStore {
  private locks = new Map<string, { token: string; expiresAtMs: number }>()

  async acquire(key: string, token: string, ttlMs: number, nowMs: number): Promise<boolean> {
    const existing = this.locks.get(key)
    if (existing && existing.expiresAtMs > nowMs) {
      return false
    }
    this.locks.set(key, { token, expiresAtMs: nowMs + ttlMs })
    return true
  }

  async renew(key: string, token: string, ttlMs: number, nowMs: number): Promise<boolean> {
    const existing = this.locks.get(key)
    if (!existing || existing.token !== token || existing.expiresAtMs <= nowMs) {
      return false
    }
    existing.expiresAtMs = nowMs + ttlMs
    return true
  }

  async release(key: string, token: string): Promise<void> {
    const existing = this.locks.get(key)
    if (existing && existing.token === token) {
      this.locks.delete(key)
    }
  }
}
