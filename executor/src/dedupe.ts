import { Redis } from 'ioredis'
import type { ParsedRedisConnection } from './config.js'

/**
 * Request-id dedupe (EX-19): a request id is claimed at most once.
 * The production store is the dedicated exec Redis (`SET NX` with a
 * TTL), so dedupe survives executor restarts and spans replicas; the
 * in-memory store is for tests and single-process embedding.
 */

export interface SeenStore {
  /** Claims the id. Resolves true only the first time this id is seen. */
  claim(requestId: string): Promise<boolean>
}

export class InMemorySeenStore implements SeenStore {
  private seen = new Set<string>()

  async claim(requestId: string): Promise<boolean> {
    if (this.seen.has(requestId)) {
      return false
    }
    this.seen.add(requestId)
    return true
  }
}

export class RedisSeenStore implements SeenStore {
  private client: Redis

  constructor(
    connection: ParsedRedisConnection,
    private ttlSeconds: number
  ) {
    this.client = new Redis({
      host: connection.host,
      port: connection.port,
      username: connection.username,
      password: connection.password,
      tls: connection.tls ? {} : undefined,
      db: connection.db,
      maxRetriesPerRequest: 1,
    })
    this.client.on('error', () => {})
  }

  async claim(requestId: string): Promise<boolean> {
    const result = await this.client.set(`exec:seen:${requestId}`, '1', 'EX', this.ttlSeconds, 'NX')
    return result === 'OK'
  }

  async close(): Promise<void> {
    try {
      await this.client.quit()
    } catch {
      this.client.disconnect()
    }
  }
}
