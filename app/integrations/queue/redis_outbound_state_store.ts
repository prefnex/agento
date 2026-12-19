import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import {
  OutboundStateStore,
  type ClaimReservedSlotResult,
  type TryReserveChatSlotResult,
} from '#contracts/outbound_state_store'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

/** Chat-slot and marker lifetimes: pacing state older than a day is stale. */
const SLOT_TTL_MS = 24 * 60 * 60 * 1000
const KEY_PREFIX = 'outbound'

const RESERVE_SLOT_LUA = `
local slot = tonumber(ARGV[1])
local spacing = tonumber(ARGV[2])
local lastReserved = redis.call('GET', KEYS[1])
if lastReserved then
  local candidate = tonumber(lastReserved) + spacing
  if candidate > slot then slot = candidate end
end
local lastSent = redis.call('GET', KEYS[2])
if lastSent then
  local candidate = tonumber(lastSent) + spacing
  if candidate > slot then slot = candidate end
end
redis.call('SET', KEYS[1], slot, 'PX', tonumber(ARGV[3]))
return slot
`

const TRY_RESERVE_SLOT_LUA = `
local last = redis.call('GET', KEYS[1])
local now = tonumber(ARGV[1])
if last and now < tonumber(last) + tonumber(ARGV[2]) then
  return {0, tonumber(last) + tonumber(ARGV[2])}
end
redis.call('SET', KEYS[1], now, 'PX', tonumber(ARGV[3]))
return {1, now}
`

const CLAIM_RESERVED_SLOT_LUA = `
local reservedAt = tonumber(ARGV[1])
local now = tonumber(ARGV[2])
if now < reservedAt then
  return {0, reservedAt}
end
local lastSent = redis.call('GET', KEYS[1])
if lastSent and now < tonumber(lastSent) + tonumber(ARGV[3]) then
  return {0, tonumber(lastSent) + tonumber(ARGV[3])}
end
redis.call('SET', KEYS[1], now, 'PX', tonumber(ARGV[4]))
return {1, now}
`

const STAMP_CHAT_SEND_LUA = `
local last = redis.call('GET', KEYS[1])
local now = tonumber(ARGV[1])
if not last or now > tonumber(last) then
  redis.call('SET', KEYS[1], now, 'PX', tonumber(ARGV[2]))
end
return 1
`

const ACQUIRE_GLOBAL_SLOT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
if count <= tonumber(ARGV[3]) then
  return tonumber(ARGV[1])
end
return (tonumber(ARGV[4]) + 1) * tonumber(ARGV[2])
`

/**
 * Redis-backed {@link OutboundStateStore} (QL-30): per-chat pacing
 * slots, sent markers, and the global send window, each mutated by a
 * single-key Lua script so reservations and claims are atomic across
 * worker processes. Reuses the queue integration's connection factory
 * (`createQueueRedisConnection`, same `config/queue.ts` connection) —
 * this file lives in `integrations/queue` beside it per ARC-21.
 * The client connects lazily on first use.
 */
export default class RedisOutboundStateStore extends OutboundStateStore {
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

  async getSentMarker(deliveryKey: string, _nowMs: number): Promise<string | null> {
    const redis = await this.redis()
    return redis.get(this.sentKey(deliveryKey))
  }

  async setSentMarker(
    deliveryKey: string,
    externalMessageId: string,
    _nowMs: number,
    ttlMs: number
  ): Promise<void> {
    const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000))
    const redis = await this.redis()
    await redis.set(this.sentKey(deliveryKey), externalMessageId, 'EX', ttlSeconds)
  }

  async reserveChatSlot(chatKey: string, nowMs: number, spacingMs: number): Promise<number> {
    const redis = await this.redis()
    const result = await redis.eval(
      RESERVE_SLOT_LUA,
      2,
      this.chatKey(chatKey, 'reserved'),
      this.chatKey(chatKey, 'sent'),
      String(nowMs),
      String(spacingMs),
      String(SLOT_TTL_MS)
    )
    return Number(result)
  }

  async tryReserveChatSlot(
    chatKey: string,
    nowMs: number,
    spacingMs: number
  ): Promise<TryReserveChatSlotResult> {
    const redis = await this.redis()
    const result = (await redis.eval(
      TRY_RESERVE_SLOT_LUA,
      1,
      this.chatKey(chatKey, 'sent'),
      String(nowMs),
      String(spacingMs),
      String(SLOT_TTL_MS)
    )) as [number, number]
    return Number(result[0]) === 1
      ? { reserved: true, slotMs: Number(result[1]) }
      : { reserved: false, retryAfterMs: Number(result[1]) - nowMs }
  }

  async claimReservedSlot(
    chatKey: string,
    reservedAtMs: number,
    nowMs: number,
    spacingMs: number
  ): Promise<ClaimReservedSlotResult> {
    const redis = await this.redis()
    const result = (await redis.eval(
      CLAIM_RESERVED_SLOT_LUA,
      1,
      this.chatKey(chatKey, 'sent'),
      String(reservedAtMs),
      String(nowMs),
      String(spacingMs),
      String(SLOT_TTL_MS)
    )) as [number, number]
    return Number(result[0]) === 1
      ? { claimed: true, atMs: Number(result[1]) }
      : { claimed: false, readyAtMs: Number(result[1]) }
  }

  async stampChatSend(chatKey: string, nowMs: number): Promise<void> {
    const redis = await this.redis()
    await redis.eval(
      STAMP_CHAT_SEND_LUA,
      1,
      this.chatKey(chatKey, 'sent'),
      String(nowMs),
      String(SLOT_TTL_MS)
    )
  }

  async acquireGlobalSlot(nowMs: number, limit: number, windowMs: number): Promise<number> {
    const redis = await this.redis()
    const windowIndex = Math.floor(nowMs / windowMs)
    const result = await redis.eval(
      ACQUIRE_GLOBAL_SLOT_LUA,
      1,
      `${KEY_PREFIX}:global:${windowIndex}`,
      String(nowMs),
      String(windowMs),
      String(limit),
      String(windowIndex)
    )
    return Number(result)
  }

  /**
   * The shared client, resolved once it emits `ready`. The fail-fast
   * connection disables ioredis's offline queue, so the first command
   * must wait for readiness instead of rejecting (the queue
   * integration's `waitForQueueReady` does the same dance for queues).
   */
  private redis(): Promise<Redis> {
    if (!this.client) {
      const client = createQueueRedisConnection(this.config, { failFast: true })
      this.client = client
      this.readyPromise =
        client.status === 'ready'
          ? Promise.resolve(client)
          : new Promise<Redis>((resolve, reject) => {
              const onReady = () => {
                client.off('error', onError)
                resolve(client)
              }
              const onError = (error: Error) => {
                client.off('ready', onReady)
                reject(error)
              }
              client.once('ready', onReady)
              client.once('error', onError)
            })
    }
    return this.readyPromise as Promise<Redis>
  }

  private chatKey(chatKey: string, kind: 'reserved' | 'sent'): string {
    return `${KEY_PREFIX}:chat:${kind}:${chatKey}`
  }

  private sentKey(deliveryKey: string): string {
    return `${KEY_PREFIX}:sent:${deliveryKey}`
  }
}
