import { PinnedToolsStore } from '#contracts/pinned_tools_store'

/**
 * In-memory {@link PinnedToolsStore} for tests (production binds the
 * Redis implementation).
 */
export default class InMemoryPinnedToolsStore extends PinnedToolsStore {
  private entries = new Map<string, string[]>()

  async get(userId: string, dayKey: string): Promise<string[] | null> {
    const entry = this.entries.get(this.key(userId, dayKey))
    return entry ? [...entry] : null
  }

  async set(userId: string, dayKey: string, toolNames: readonly string[]): Promise<void> {
    this.entries.set(this.key(userId, dayKey), [...toolNames])
  }

  private key(userId: string, dayKey: string): string {
    return `${userId}:${dayKey}`
  }
}
