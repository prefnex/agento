import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import { ApiStateStore } from '#contracts/api_state_store'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

const KEY_PREFIX = 'api_state'

/**
 * Redis-backed {@link ApiStateStore} (T109 API-14). Uses the queue
 * integration's connection factory, like the other stores beside it
 * (ARC-21), and connects on first use. A failed connection is dropped,
 * so the next call tries again.
 */
export default class RedisApiStateStore extends ApiStateStore {
  private client: Redis | undefined
  private ready: Promise<Redis> | undefined

  constructor(private config: QueueConfig = queueConfig) {
    super()
  }

  /** Disconnects the lazy client (provider shutdown). Safe when unused. */
  close(): void {
    this.client?.disconnect()
    this.client = undefined
    this.ready = undefined
  }

  async put(kind: string, key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const redis = await this.redis()
    await redis.set(this.key(kind, key), JSON.stringify(value), 'EX', ttlSeconds)
  }

  async get(kind: string, key: string): Promise<unknown> {
    const redis = await this.redis()
    return this.parse(await redis.get(this.key(kind, key)))
  }

  async take(kind: string, key: string): Promise<unknown> {
    const redis = await this.redis()
    return this.parse(await redis.getdel(this.key(kind, key)))
  }

  private parse(raw: string | null): unknown {
    return raw === null ? null : JSON.parse(raw)
  }

  private redis(): Promise<Redis> {
    if (!this.ready) {
      const client = createQueueRedisConnection(this.config, { failFast: true })
      this.client = client
      this.ready = new Promise<Redis>((resolve, reject) => {
        const onReady = () => {
          client.off('error', onError)
          resolve(client)
        }
        const onError = (error: Error) => {
          client.off('ready', onReady)
          this.close()
          reject(error)
        }
        if (client.status === 'ready') {
          resolve(client)
          return
        }
        client.once('ready', onReady)
        client.once('error', onError)
      })
    }
    return this.ready
  }

  private key(kind: string, key: string): string {
    return `${KEY_PREFIX}:${kind}:${key}`
  }
}
