import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

const KEY_PREFIX = 'pinned_tools'
const PINNED_TOOLS_TTL_SECONDS = 86_400

/**
 * Redis-backed {@link PinnedToolsStore} (K086, AG-19): caches each
 * user's daily top-5 pinned tool list for 24 hours (`EX 86400`).
 * Reuses the queue integration's connection factory
 * (`createQueueRedisConnection`, same `config/queue.ts` connection) —
 * this file lives in `integrations/queue` beside it per ARC-21.
 * The client connects lazily on first use.
 */
export default class RedisPinnedToolsStore extends PinnedToolsStore {
  private client: Redis | undefined
  private readyPromise: Promise<Redis> | undefined

  constructor(private config: QueueConfig = queueConfig) {
    super()
  }

  /** Disconnects the lazy client (provider shutdown). Safe when unused. */
  close(): void {
    this.client?.disconnect()
    this.client = undefined
    this.readyPromise = undefined
  }

  async get(userId: string, dayKey: string): Promise<string[] | null> {
    const redis = await this.redis()
    const raw = await redis.get(this.key(userId, dayKey))
    if (raw === null) {
      return null
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }

  async set(userId: string, dayKey: string, toolNames: readonly string[]): Promise<void> {
    const redis = await this.redis()
    await redis.set(
      this.key(userId, dayKey),
      JSON.stringify([...toolNames]),
      'EX',
      PINNED_TOOLS_TTL_SECONDS
    )
  }

  private redis(): Promise<Redis> {
    if (!this.client) {
      const client = createQueueRedisConnection(this.config, { failFast: true })
      this.client = client
      if (client.status === 'ready') {
        this.readyPromise = Promise.resolve(client)
      } else {
        const ready = Promise.withResolvers<Redis>()
        const onReady = () => {
          client.off('error', onError)
          ready.resolve(client)
        }
        const onError = (error: Error) => {
          client.off('ready', onReady)
          ready.reject(error)
        }
        client.once('ready', onReady)
        client.once('error', onError)
        this.readyPromise = ready.promise
      }
    }
    return this.readyPromise as Promise<Redis>
  }

  private key(userId: string, dayKey: string): string {
    return `${KEY_PREFIX}:${userId}:${dayKey}`
  }
}
