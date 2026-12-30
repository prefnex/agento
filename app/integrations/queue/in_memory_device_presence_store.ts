import { DevicePresenceStore } from '#contracts/device_presence_store'

/** In-memory {@link DevicePresenceStore} for tests (production binds the Redis one). */
export default class InMemoryDevicePresenceStore extends DevicePresenceStore {
  private streams = new Map<string, Map<string, number>>()

  async markOnline(deviceId: string, connectionId: string, ttlMs: number): Promise<void> {
    const open = this.streams.get(deviceId) ?? new Map<string, number>()
    open.set(connectionId, Date.now() + ttlMs)
    this.streams.set(deviceId, open)
  }

  async markOffline(deviceId: string, connectionId: string): Promise<void> {
    this.streams.get(deviceId)?.delete(connectionId)
  }

  async onlineAmong(deviceIds: readonly string[]): Promise<Set<string>> {
    const now = Date.now()
    return new Set(
      deviceIds.filter((deviceId) =>
        [...(this.streams.get(deviceId)?.values() ?? [])].some((expiresAt) => expiresAt > now)
      )
    )
  }
}
