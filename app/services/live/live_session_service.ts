import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import DeviceService from '#services/account/device_service'

/**
 * One interval covers both rules of API-31: a ping every 30 seconds, and
 * a signed-out device noticed well within 60.
 */
export const LIVE_CHECK_INTERVAL_MS = 30_000

/** Two checks may fail before the device counts as offline (T306 DC-02). */
const PRESENCE_TTL_IN_CHECKS = 2.5

export interface LiveConnection {
  ping: () => void
  close: () => void
}

/**
 * Keeps an open live stream of the app honest (T109 API-31): the token is
 * checked only when the stream opens, so the device behind it is checked
 * again for as long as it stays open. Each check also keeps the device
 * marked online (T306 DC-02).
 */
@inject()
export default class LiveSessionService {
  private intervalMs = LIVE_CHECK_INTERVAL_MS

  constructor(
    private devices: DeviceService,
    private presence: DevicePresenceStore
  ) {}

  /** Test seam: a shorter interval. */
  setIntervalForTesting(intervalMs: number): void {
    this.intervalMs = intervalMs
  }

  /** Returns the function that stops watching; call it when the client leaves. */
  watch(owner: { userId: string; deviceId: string }, connection: LiveConnection): () => void {
    const connectionId = randomUUID()
    let open = true
    const markOnline = async () => {
      if (open) {
        await this.updatePresence(owner, () =>
          this.presence.markOnline(
            owner.deviceId,
            connectionId,
            Math.ceil(this.intervalMs * PRESENCE_TTL_IN_CHECKS)
          )
        )
      }
    }

    void markOnline()
    const timer = setInterval(() => {
      connection.ping()
      void this.closeIfSignedOut(owner, connection).then((signedIn) =>
        signedIn ? markOnline() : undefined
      )
    }, this.intervalMs)

    return () => {
      open = false
      clearInterval(timer)
      void this.updatePresence(owner, () => this.presence.markOffline(owner.deviceId, connectionId))
    }
  }

  /** The stream works without presence; the device only looks offline. */
  private async updatePresence(
    { userId }: { userId: string },
    update: () => Promise<void>
  ): Promise<void> {
    try {
      await update()
    } catch (error) {
      logger.use('app').warn({ err: error, userId }, 'Live device presence update failed')
    }
  }

  /** Returns whether the device is still signed in, as far as we can tell. */
  private async closeIfSignedOut(
    { userId, deviceId }: { userId: string; deviceId: string },
    connection: LiveConnection
  ): Promise<boolean> {
    try {
      const signedIn = await this.devices.verifyAndTouchSessionDevice(userId, deviceId)
      if (!signedIn) {
        connection.close()
      }
      return signedIn
    } catch (error) {
      // The database is unreachable: the next check decides.
      logger.use('app').warn({ err: error, userId }, 'Live stream device check failed')
      return true
    }
  }
}
