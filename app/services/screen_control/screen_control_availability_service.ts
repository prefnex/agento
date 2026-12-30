import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import type { ScreenControlAvailability } from '#contracts/screen_control'
import ActiveScreenControlService from '#services/screen_control/active_screen_control_service'
import DeviceService from '#services/account/device_service'
import ModelCatalogService from '#services/ai/model_catalog_service'

type EnabledDevice = Awaited<ReturnType<DeviceService['listScreenControlEnabled']>>[number]

/** Whether the assistant can control a screen for a user (SCN-02, T306 DC-01..03). */
@inject()
export default class ScreenControlAvailabilityService {
  constructor(
    private devices: DeviceService,
    private presence: DevicePresenceStore,
    private models: ModelCatalogService,
    private active: ActiveScreenControlService
  ) {}

  /** Only about `deviceId` when the request comes from the app on it (SCN-04). */
  async forUser(userId: string, deviceId?: string): Promise<ScreenControlAvailability> {
    const [availability, sessions] = await Promise.all([
      this.availability(userId, deviceId),
      this.active.list(userId),
    ])
    return sessions.length > 0 ? { ...availability, sessions } : availability
  }

  private async availability(
    userId: string,
    deviceId?: string
  ): Promise<ScreenControlAvailability> {
    if (!(await this.models.hasServableModel('vision'))) {
      return { status: 'no_vision_model' }
    }

    const all = await this.devices.listScreenControlEnabled(userId)
    const enabled = deviceId ? all.filter((device) => device.id === deviceId) : all
    if (enabled.length === 0) {
      // Nobody is told to turn on what their app doesn't have.
      return { status: (await this.devices.hasScreenControlApp(userId)) ? 'not_enabled' : 'no_app' }
    }

    const supported = enabled.filter((device) => device.screenControlSupport !== 'unsupported')
    if (supported.length === 0) {
      return this.about('unsupported', enabled)
    }

    const online = await this.onlineAmong(supported)
    const ready = online.filter((device) => device.screenControlSupport === 'ready')
    if (ready.length > 0) {
      return this.about('ready', ready)
    }
    return online.length > 0
      ? this.about('permission_required', online)
      : this.about('offline', supported)
  }

  /** Without Redis nothing can reach a device, so none counts as online. */
  private async onlineAmong(devices: EnabledDevice[]): Promise<EnabledDevice[]> {
    try {
      const online = await this.presence.onlineAmong(devices.map((device) => device.id))
      return devices.filter((device) => online.has(device.id))
    } catch (error) {
      logger.use('app').warn({ err: error }, 'Device presence is unavailable')
      return []
    }
  }

  private about(
    status: 'ready' | 'offline' | 'permission_required' | 'unsupported',
    devices: EnabledDevice[]
  ): ScreenControlAvailability {
    return {
      status,
      devices: devices.map((device) => ({ id: device.id, label: device.deviceLabel })),
    }
  }
}
