import { ApiStateStore } from '#contracts/api_state_store'

/** In-memory {@link ApiStateStore} for tests. */
export default class InMemoryApiStateStore extends ApiStateStore {
  private entries = new Map<string, { value: string; expiresAt: number }>()

  async put(kind: string, key: string, value: unknown, ttlSeconds: number): Promise<void> {
    this.entries.set(`${kind}:${key}`, {
      value: JSON.stringify(value),
      expiresAt: Date.now() + ttlSeconds * 1000,
    })
  }

  async get(kind: string, key: string): Promise<unknown> {
    const entry = this.entries.get(`${kind}:${key}`)
    return entry && entry.expiresAt > Date.now() ? JSON.parse(entry.value) : null
  }

  async take(kind: string, key: string): Promise<unknown> {
    const value = await this.get(kind, key)
    this.entries.delete(`${kind}:${key}`)
    return value
  }
}
