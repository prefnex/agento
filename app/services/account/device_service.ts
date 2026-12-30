import { isIP } from 'node:net'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import GeoipLocator from '#contracts/geoip_locator'
import UserDeviceRepository from '#repositories/account/user_device_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor, ActorVia } from '#services/actor'
import type UserDevice from '#models/user_device'
import type { DeviceSystem, ScreenControlSupport } from '#contracts/screen_control'
import ScreenControlUnsupportedException from '#exceptions/account/screen_control_unsupported_exception'
import DeviceNotFoundException from '#exceptions/account/device_not_found_exception'

/** IAM-16: a valid device is cached in Redis for at most 60 seconds. */
export const DEVICE_ACTIVE_CACHE_TTL_SECONDS = 60

/** IAM-16: `last_seen_at` is written at most once every 5 minutes per device. */
export const DEVICE_SEEN_THROTTLE_SECONDS = 300

/** ACC-16, IAM-16: a device unused for this long is signed out, then deleted. */
export const DEVICE_IDLE_DAYS = 90

export interface SignInDeviceMeta {
  userAgent: string | null
  ip: string | null
  /** The app's `X-Agento-Client` header (T109 API-16). */
  client?: string | null
}

function detectBrowser(userAgent: string): string | null {
  // Edge and Opera UAs also carry Chrome/Safari tokens, so they win first.
  if (/Edg(?:e|A|iOS)?\//.test(userAgent)) return 'Edge'
  if (/OPR\/|Opera/.test(userAgent)) return 'Opera'
  if (/Chrome\/|CriOS\//.test(userAgent)) return 'Chrome'
  if (/Firefox\/|FxiOS\//.test(userAgent)) return 'Firefox'
  if (/Safari\//.test(userAgent)) return 'Safari'
  return null
}

function detectOs(userAgent: string): string | null {
  // Android UAs also carry Linux, and iOS UAs also carry "Mac OS X".
  if (/Windows/.test(userAgent)) return 'Windows'
  if (/Android/.test(userAgent)) return 'Android'
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'iOS'
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'macOS'
  if (/Linux/.test(userAgent)) return 'Linux'
  return null
}

const APP_OS_NAMES: Record<string, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  android: 'Android',
  ios: 'iOS',
}

/** `app/<version>; os=<os>` (API-16). Anything else is not the app. */
function parseAppLabel(client: string): string | null {
  const match = /^app\/[\w.+-]{1,32}(?:;\s*os=([a-z]{1,16}))?$/i.exec(client.trim())
  if (!match) return null
  const os = APP_OS_NAMES[match[1]?.toLowerCase() ?? '']
  return os ? `Agento App · ${os}` : 'Agento App'
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Compact "Browser · OS" or "Agento App · OS" label for the devices list (ACC-15). */
export function parseDeviceLabel(userAgent: string | null, client?: string | null): string {
  const appLabel = client ? parseAppLabel(client) : null
  if (appLabel) {
    return appLabel
  }
  if (!userAgent) {
    return 'Unknown device'
  }
  const parts = [detectBrowser(userAgent), detectOs(userAgent)].filter(
    (part): part is string => part !== null
  )
  return parts.length > 0 ? parts.join(' · ') : 'Unknown device'
}

/**
 * Signed-in devices (ACC-15, IAM-16): every sign-in registers a
 * `user_devices` row whose id rides in the session; authenticated
 * requests validate it through a ≤60-second Redis cache so revocation
 * is immediate without a database write per request. Revocations log
 * to the activity log (P018) and clear the cache (after the caller's
 * transaction commits when one is supplied, DAC-22).
 */
@inject()
export default class DeviceService {
  constructor(
    private devices: UserDeviceRepository,
    private activity: ActivityService,
    private geoip: GeoipLocator
  ) {}

  private activeKey(deviceId: string): string {
    return `device:active:${deviceId}`
  }

  private seenKey(deviceId: string): string {
    return `device:seen:${deviceId}`
  }

  private async cacheActive(deviceId: string, userId: string): Promise<void> {
    try {
      await redis
        .connection()
        .ioConnection.set(this.activeKey(deviceId), userId, 'EX', DEVICE_ACTIVE_CACHE_TTL_SECONDS)
    } catch {
      // Redis is an optimization only; the database fallback still applies.
    }
  }

  private async deleteActiveCache(deviceIds: string[]): Promise<void> {
    if (deviceIds.length === 0) {
      return
    }
    try {
      await redis
        .connection()
        .ioConnection.del(...deviceIds.map((deviceId) => this.activeKey(deviceId)))
    } catch {
      // The cache entry expires within 60 seconds regardless.
    }
  }

  /**
   * Registers a browser/device signing in: labels it from the user
   * agent, resolves the approximate location locally at sign-in only,
   * and returns the device id to store in the session.
   */
  async registerSignIn(
    userId: string,
    meta: SignInDeviceMeta,
    now: DateTime = DateTime.now()
  ): Promise<string> {
    const ip = meta.ip && isIP(meta.ip) ? meta.ip : null
    const approxLocation = ip ? await this.geoip.lookup(ip) : null

    const device = await this.devices.create({
      userId,
      deviceLabel: parseDeviceLabel(meta.userAgent, meta.client),
      userAgent: meta.userAgent,
      approxLocation,
      lastIp: ip,
      signedInAt: now,
      lastSeenAt: now,
    })

    await this.cacheActive(device.id, userId)
    return device.id
  }

  /**
   * Validates the session's device for an authenticated request and
   * throttles the `last_seen_at` write to once every 5 minutes.
   */
  async verifyAndTouchSessionDevice(
    userId: string,
    deviceId: string,
    now: DateTime = DateTime.now()
  ): Promise<boolean> {
    if (!UUID_PATTERN.test(deviceId)) {
      return false
    }

    let cached: string | null = null
    try {
      cached = await redis.connection().ioConnection.get(this.activeKey(deviceId))
    } catch {
      cached = null
    }

    // The cache stores the owning user id, so a hit only validates for
    // that user; anything else falls through to the scoped DB lookup.
    if (cached === userId) {
      await this.touchThrottled(deviceId, now)
      return true
    }

    const device = await this.devices.findActiveByIdForUser(userId, deviceId)
    if (!device || device.lastSeenAt < now.minus({ days: DEVICE_IDLE_DAYS })) {
      return false
    }

    await this.cacheActive(deviceId, userId)
    await this.touchThrottled(deviceId, now)
    return true
  }

  private async touchThrottled(deviceId: string, now: DateTime): Promise<void> {
    let acquired = true
    try {
      const result = await redis
        .connection()
        .ioConnection.set(this.seenKey(deviceId), '1', 'EX', DEVICE_SEEN_THROTTLE_SECONDS, 'NX')
      acquired = result === 'OK'
    } catch {
      acquired = true
    }
    if (acquired) {
      await this.devices.touchLastSeen(deviceId, now)
    }
  }

  /** Normal logout revokes the current device and logs it (IAM-16, P018). */
  async revokeCurrentOnLogout(
    userId: string,
    deviceId: string | null,
    via: ActorVia = 'dashboard'
  ): Promise<void> {
    if (!deviceId || !UUID_PATTERN.test(deviceId)) {
      return
    }

    await db.transaction(async (trx) => {
      const revoked = await this.devices.revokeOneForUser(userId, deviceId, DateTime.now(), trx)
      if (!revoked) {
        return
      }

      await this.activity.append(
        { userId, via },
        {
          action: 'account.device_revoked',
          params: { deviceId, isCurrent: true },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    await this.deleteActiveCache([deviceId])
  }

  /**
   * Signs out one device of the actor's own account; 404 when the
   * device does not belong to them (IAM-12).
   */
  async revokeDevice(
    actor: Actor,
    deviceId: string,
    currentDeviceId: string | null
  ): Promise<void> {
    await db.transaction(async (trx) => {
      const revoked = await this.devices.revokeOneForUser(
        actor.userId,
        deviceId,
        DateTime.now(),
        trx
      )
      if (!revoked) {
        throw new DeviceNotFoundException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.device_revoked',
          params: { deviceId, isCurrent: deviceId === currentDeviceId },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    await this.deleteActiveCache([deviceId])
  }

  /**
   * Signs out every active device except the current one (password
   * change/reset, ACC-07). Cache entries are deleted after the
   * caller's transaction commits, or immediately when this call opens
   * its own transaction. Returns the revoked device ids.
   */
  async revokeOtherDevices(
    actor: Actor,
    currentDeviceId: string | null,
    trx?: TransactionClientContract
  ): Promise<string[]> {
    const now = DateTime.now()
    let revokedIds: string[] = []

    const run = async (client: TransactionClientContract): Promise<void> => {
      revokedIds = await this.devices.revokeAllExceptForUser(
        actor.userId,
        currentDeviceId,
        now,
        client
      )
      await this.activity.append(
        actor,
        {
          action: 'account.other_devices_revoked',
          params: { count: revokedIds.length },
          decisionSource: 'user',
          result: 'success',
        },
        client
      )
    }

    if (trx) {
      await run(trx)
      const ids = revokedIds
      trx.after('commit', async () => {
        await this.deleteActiveCache(ids)
      })
    } else {
      await db.transaction(async (inner) => {
        await run(inner)
      })
      await this.deleteActiveCache(revokedIds)
    }

    return revokedIds
  }

  /**
   * Signs out every active device of the user, including the current
   * one (account closure, ACC-12/IAM-16). Cache entries are deleted
   * after the caller's transaction commits, or immediately when this
   * call opens its own transaction. Returns the revoked device ids.
   * The caller logs the lifecycle action itself (`account.closed`).
   */
  async revokeAllDevices(actor: Actor, trx?: TransactionClientContract): Promise<string[]> {
    const now = DateTime.now()
    let revokedIds: string[] = []

    const run = async (client: TransactionClientContract): Promise<string[]> => {
      return this.devices.revokeAllExceptForUser(actor.userId, null, now, client)
    }

    if (trx) {
      revokedIds = await run(trx)
      const ids = revokedIds
      trx.after('commit', async () => {
        await this.deleteActiveCache(ids)
      })
    } else {
      await db.transaction(async (inner) => {
        revokedIds = await run(inner)
      })
      await this.deleteActiveCache(revokedIds)
    }

    return revokedIds
  }

  /**
   * Saves what the app on this device reports about its system, and the
   * user's choice when it sends one (SCN-01, SCN-05, SCN-06). Only a real change of
   * the choice is logged (LOG-02).
   */
  async updateScreenControl(
    actor: Actor,
    deviceId: string,
    {
      enabled,
      workEnabled,
      support,
      system,
    }: {
      enabled?: boolean
      workEnabled?: boolean
      support: ScreenControlSupport
      system?: DeviceSystem
    }
  ): Promise<void> {
    if (enabled && support === 'unsupported') {
      throw new ScreenControlUnsupportedException()
    }

    await db.transaction(async (trx) => {
      const device = await this.devices.lockActiveByIdForUser(actor.userId, deviceId, trx)
      if (!device) {
        throw new DeviceNotFoundException()
      }

      const wasEnabled = device.screenControlEnabledAt !== null
      const isEnabled = enabled ?? wasEnabled
      device.screenControlSupport = support
      if (system) {
        device.systemInfo = system
      }
      if (isEnabled !== wasEnabled) {
        device.screenControlEnabledAt = isEnabled ? DateTime.now() : null
      }
      const couldWork = device.workEnabledAt !== null
      const canWork = workEnabled ?? couldWork
      if (canWork !== couldWork) {
        device.workEnabledAt = canWork ? DateTime.now() : null
      }
      await device.save()

      if (canWork !== couldWork) {
        await this.activity.append(
          actor,
          {
            action: canWork ? 'account.computer_work_enabled' : 'account.computer_work_disabled',
            params: { deviceId, device: device.deviceLabel },
            decisionSource: 'user',
            result: 'success',
          },
          trx
        )
      }
      if (isEnabled !== wasEnabled) {
        await this.activity.append(
          actor,
          {
            action: isEnabled
              ? 'account.screen_control_enabled'
              : 'account.screen_control_disabled',
            params: { deviceId, device: device.deviceLabel },
            decisionSource: 'user',
            result: 'success',
          },
          trx
        )
      }
    })
  }

  listActiveForUser(userId: string): Promise<UserDevice[]> {
    return this.devices.listActiveForUser(userId)
  }

  /** 90-day cleanup backing the maintenance job (IAM-16, DAT-10). */
  cleanupStaleDevices(now: DateTime = DateTime.now()): Promise<number> {
    return this.devices.deleteStaleBefore(now.minus({ days: DEVICE_IDLE_DAYS }))
  }

  /** Monthly DB-IP refresh backing the maintenance job (IAM-16). */
  refreshGeoipDatabase(): Promise<boolean> {
    return this.geoip.refresh()
  }
}
