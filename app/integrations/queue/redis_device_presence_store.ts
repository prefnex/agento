import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

const KEY_PREFIX = 'device_presence'

/**
 * Redis-backed {@link DevicePresenceStore} (T306 DC-02): a sorted set per
 * device, with one member per open stream scored by when it ends. Uses the
 * queue integration's connection factory, like the other stores beside it
 * (ARC-21). A failed connection is dropped, so the next call tries again.
 */
export default class RedisDevicePresenceStore extends DevicePresenceStore {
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

  async markOnline(deviceId: string, connectionId: string, ttlMs: number): Promise<void> {
    const redis = await this.redis()
    const key = this.key(deviceId)
    const now = Date.now()
    await redis
      .multi()
      .zremrangebyscore(key, '-inf', now)
      .zadd(key, now + ttlMs, connectionId)
      .pexpire(key, ttlMs)
      .exec()
  }

  async markOffline(deviceId: string, connectionId: string): Promise<void> {
    const redis = await this.redis()
    await redis.zrem(this.key(deviceId), connectionId)
  }

  async onlineAmong(deviceIds: readonly string[]): Promise<Set<string>> {
    const redis = await this.redis()
    const now = Date.now()
    const open = await Promise.all(
      deviceIds.map((deviceId) => redis.zcount(this.key(deviceId), `(${now}`, '+inf'))
    )
    return new Set(deviceIds.filter((_, index) => open[index] > 0))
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

  private key(deviceId: string): string {
    return `${KEY_PREFIX}:${deviceId}`
  }
}
