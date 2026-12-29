import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import DeviceService from '#services/account/device_service'

/**
 * One interval covers both rules of API-31: a ping every 30 seconds, and
 * a signed-out device noticed well within 60.
 */
export const LIVE_CHECK_INTERVAL_MS = 30_000

export interface LiveConnection {
  ping: () => void
  close: () => void
}

/**
 * Keeps an open live stream of the app honest (T109 API-31): the token is
 * checked only when the stream opens, so the device behind it is checked
 * again for as long as it stays open.
 */
@inject()
export default class LiveSessionService {
  private intervalMs = LIVE_CHECK_INTERVAL_MS

  constructor(private devices: DeviceService) {}

  /** Test seam: a shorter interval. */
  setIntervalForTesting(intervalMs: number): void {
    this.intervalMs = intervalMs
  }

  /** Returns the function that stops watching; call it when the client leaves. */
  watch(owner: { userId: string; deviceId: string }, connection: LiveConnection): () => void {
    const timer = setInterval(() => {
      connection.ping()
      void this.closeIfSignedOut(owner, connection)
    }, this.intervalMs)
    return () => clearInterval(timer)
  }

  private async closeIfSignedOut(
    { userId, deviceId }: { userId: string; deviceId: string },
    connection: LiveConnection
  ): Promise<void> {
    try {
      if (!(await this.devices.verifyAndTouchSessionDevice(userId, deviceId))) {
        connection.close()
      }
    } catch (error) {
      // The database is unreachable: the next check decides.
      logger.use('app').warn({ err: error, userId }, 'Live stream device check failed')
    }
  }
}
