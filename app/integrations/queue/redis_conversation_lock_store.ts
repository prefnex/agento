import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

const ACQUIRE_OK = 'OK'

const RENEW_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
return 0
`

const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/**
 * Redis-backed {@link ConversationLockStore} (QL-13): acquire is a
 * single `SET NX PX`, renew/release are token-checked Lua scripts, so
 * ownership changes are atomic across worker processes. Reuses the
 * queue integration's connection factory (same `config/queue.ts`
 * connection) — this file lives in `integrations/queue` beside it per
 * ARC-21. The client connects lazily on first use.
 */
export default class RedisConversationLockStore extends ConversationLockStore {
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

  async acquire(key: string, token: string, ttlMs: number, _nowMs: number): Promise<boolean> {
    const redis = await this.redis()
    return (await redis.set(key, token, 'PX', ttlMs, 'NX')) === ACQUIRE_OK
  }

  async renew(key: string, token: string, ttlMs: number, _nowMs: number): Promise<boolean> {
    const redis = await this.redis()
    return (await redis.eval(RENEW_LUA, 1, key, token, String(ttlMs))) === 1
  }

  async release(key: string, token: string): Promise<void> {
    const redis = await this.redis()
    await redis.eval(RELEASE_LUA, 1, key, token)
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
}
