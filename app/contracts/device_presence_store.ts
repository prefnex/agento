/**
 * Which devices have the app's live stream open right now (T306 DC-02).
 * An entry ends by itself, so a server that dies leaves no device online.
 *
 * This abstract class is the container token (ARC-21). Production binds
 * the Redis implementation, so the workers see every server's streams.
 */
export abstract class DevicePresenceStore {
  /** Marks one stream of the device open for the next `ttlMs`. */
  abstract markOnline(deviceId: string, connectionId: string, ttlMs: number): Promise<void>
  /** Forgets one stream. The device stays online while another is open. */
  abstract markOffline(deviceId: string, connectionId: string): Promise<void>
  /** The devices among `deviceIds` that have a stream open. */
  abstract onlineAmong(deviceIds: readonly string[]): Promise<Set<string>>
}
