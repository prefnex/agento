import { DeviceCommandTransport } from '#contracts/device_command_transport'
import type { DeviceCommand, DeviceCommandResult } from '#contracts/screen_control'

/** In-memory {@link DeviceCommandTransport} for tests (production binds the Redis one). */
export default class InMemoryDeviceCommandTransport extends DeviceCommandTransport {
  /** Every command ever sent, in order. */
  readonly sent: { deviceId: string; command: DeviceCommand }[] = []
  private commands = new Map<string, DeviceCommand>()
  private awaited = new Set<string>()
  private results = new Map<string, DeviceCommandResult>()

  async send(deviceId: string, command: DeviceCommand): Promise<void> {
    const key = `${deviceId}:${command.id}`
    this.sent.push({ deviceId, command })
    this.commands.set(key, command)
    this.awaited.add(key)
  }

  async take(deviceId: string, commandId: string): Promise<DeviceCommand | null> {
    const key = `${deviceId}:${commandId}`
    const command = this.commands.get(key) ?? null
    this.commands.delete(key)
    return command
  }

  async answer(deviceId: string, commandId: string, result: DeviceCommandResult): Promise<boolean> {
    const key = `${deviceId}:${commandId}`
    if (!this.awaited.delete(key)) {
      return false
    }
    this.results.set(key, result)
    return true
  }

  async result(
    deviceId: string,
    commandId: string,
    timeoutMs: number,
    isWanted: () => Promise<boolean>
  ): Promise<DeviceCommandResult | null> {
    const key = `${deviceId}:${commandId}`
    const deadline = Date.now() + timeoutMs
    try {
      while (Date.now() < deadline) {
        const result = this.results.get(key)
        if (result) {
          return result
        }
        if (!(await isWanted())) {
          return null
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      return null
    } finally {
      this.commands.delete(key)
      this.awaited.delete(key)
      this.results.delete(key)
    }
  }

  /** Whether nothing of any command is left. */
  isEmpty(): boolean {
    return this.commands.size + this.awaited.size + this.results.size === 0
  }
}
