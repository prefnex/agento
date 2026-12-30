import encryption from '@adonisjs/core/services/encryption'
import type { Redis } from 'ioredis'
import queueConfig, { type QueueConfig } from '#config/queue'
import { DEVICE_COMMAND_TTL_MS, DeviceCommandTransport } from '#contracts/device_command_transport'
import type { DeviceCommand, DeviceCommandResult } from '#contracts/screen_control'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'

const POLL_MS = 50
/** How often `isWanted`, which reads the database, is asked. */
const ASK_MS = 1000

type Part = 'command' | 'awaited' | 'result'

/**
 * Redis-backed {@link DeviceCommandTransport}. The device is part of every
 * key and of the encryption's purpose, so another device finds nothing.
 */
export default class RedisDeviceCommandTransport extends DeviceCommandTransport {
  private client: Redis | undefined

  constructor(private config: QueueConfig = queueConfig) {
    super()
  }

  /** Disconnects the lazy client (provider shutdown). Safe when unused. */
  close(): void {
    this.client?.disconnect()
    this.client = undefined
  }

  async send(deviceId: string, command: DeviceCommand): Promise<void> {
    await this.redis()
      .multi()
      .set(this.key('awaited', deviceId, command.id), '1', 'PX', DEVICE_COMMAND_TTL_MS)
      .set(
        this.key('command', deviceId, command.id),
        this.seal('command', deviceId, command.id, command),
        'PX',
        DEVICE_COMMAND_TTL_MS
      )
      .exec()
  }

  async take(deviceId: string, commandId: string): Promise<DeviceCommand | null> {
    const sealed = await this.redis().getdel(this.key('command', deviceId, commandId))
    return this.open<DeviceCommand>('command', deviceId, commandId, sealed)
  }

  async answer(deviceId: string, commandId: string, result: DeviceCommandResult): Promise<boolean> {
    const awaited = await this.redis().getdel(this.key('awaited', deviceId, commandId))
    if (awaited === null) {
      return false
    }
    await this.redis().set(
      this.key('result', deviceId, commandId),
      this.seal('result', deviceId, commandId, result),
      'PX',
      DEVICE_COMMAND_TTL_MS
    )
    return true
  }

  async result(
    deviceId: string,
    commandId: string,
    timeoutMs: number,
    isWanted: () => Promise<boolean>
  ): Promise<DeviceCommandResult | null> {
    const deadline = Date.now() + timeoutMs
    let askAt = Date.now() + ASK_MS
    try {
      while (Date.now() < deadline) {
        const sealed = await this.redis().getdel(this.key('result', deviceId, commandId))
        if (sealed !== null) {
          return this.open<DeviceCommandResult>('result', deviceId, commandId, sealed)
        }
        if (Date.now() >= askAt) {
          if (!(await isWanted())) {
            return null
          }
          askAt = Date.now() + ASK_MS
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      }
      return null
    } finally {
      await this.redis().del(
        this.key('command', deviceId, commandId),
        this.key('awaited', deviceId, commandId),
        this.key('result', deviceId, commandId)
      )
    }
  }

  private redis(): Redis {
    this.client ??= createQueueRedisConnection(this.config)
    return this.client
  }

  private key(part: Part, deviceId: string, commandId: string): string {
    return `device_command:${deviceId}:${commandId}:${part}`
  }

  private seal(part: Part, deviceId: string, commandId: string, value: unknown): string {
    return encryption.encrypt(value, undefined, this.key(part, deviceId, commandId))
  }

  private open<T>(part: Part, deviceId: string, commandId: string, sealed: string | null) {
    return sealed === null
      ? null
      : encryption.decrypt<T>(sealed, this.key(part, deviceId, commandId))
  }
}
