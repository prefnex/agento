import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import type {
  ComputerWorkAvailability,
  KnownComputer,
  ScreenControlAvailability,
} from '#contracts/screen_control'
import ActiveScreenControlService from '#services/screen_control/active_screen_control_service'
import DeviceService from '#services/account/device_service'
import ModelCatalogService from '#services/ai/model_catalog_service'

type UserDevice = Awaited<ReturnType<DeviceService['listActiveForUser']>>[number]

/** The ones used last. */
const MOST_COMPUTERS = 5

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
    const [devices, sessions] = await Promise.all([
      this.devices.listActiveForUser(userId),
      this.active.list(userId),
    ])
    const computers = this.computers(devices, deviceId)
    const [screen, work] = await Promise.all([
      this.availability(devices, deviceId),
      this.work(devices, deviceId),
    ])
    return {
      ...screen,
      ...(work ? { work } : {}),
      ...(sessions.length > 0 ? { sessions } : {}),
      ...(computers.length > 0 ? { computers } : {}),
    }
  }

  /** The device comes first: the user can turn it on, but only an admin can add a model. */
  private async availability(
    devices: UserDevice[],
    deviceId?: string
  ): Promise<ScreenControlAvailability> {
    const apps = devices.filter((device) => device.screenControlSupport !== null)
    if (apps.length === 0) {
      return { status: 'no_app' }
    }
    const here = apps.filter((device) => device.id === deviceId)
    const asked = here.length > 0 ? here : apps

    const supported = asked.filter((device) => device.screenControlSupport !== 'unsupported')
    if (supported.length === 0) {
      return this.about('unsupported', asked)
    }

    const readsImages = await this.models.hasServableModel('vision')
    const enabled = supported.filter((device) => device.screenControlEnabledAt !== null)
    if (enabled.length === 0) {
      const state = this.about('not_enabled', supported)
      return readsImages ? state : { ...state, needsVisionModel: true }
    }
    if (!readsImages) {
      return { status: 'no_vision_model' }
    }

    const online = await this.onlineAmong(enabled)
    const ready = online.filter((device) => device.screenControlSupport === 'ready')
    if (ready.length > 0) {
      return this.about('ready', ready)
    }
    return online.length > 0
      ? this.about('permission_required', online)
      : this.about('offline', enabled)
  }

  /** Files and commands need the app, and nothing of the screen (WRK-06). */
  private async work(
    devices: UserDevice[],
    deviceId?: string
  ): Promise<ComputerWorkAvailability | null> {
    const apps = devices.filter((device) => device.screenControlSupport !== null)
    if (apps.length === 0) {
      return null
    }
    const here = apps.filter((device) => device.id === deviceId)
    const asked = here.length > 0 ? here : apps
    const enabled = asked.filter((device) => device.workEnabledAt !== null)
    if (enabled.length === 0) {
      return { status: 'not_enabled', devices: named(asked) }
    }
    const online = await this.onlineAmong(enabled)
    return online.length > 0
      ? { status: 'ready', devices: named(online) }
      : { status: 'offline', devices: named(enabled) }
  }

  private computers(devices: UserDevice[], deviceId?: string): KnownComputer[] {
    return devices
      .flatMap(({ id, deviceLabel, systemInfo }) =>
        systemInfo ? [{ label: deviceLabel, system: systemInfo, isHere: id === deviceId }] : []
      )
      .slice(0, MOST_COMPUTERS)
  }

  /** Without Redis nothing can reach a device, so none counts as online. */
  private async onlineAmong(devices: UserDevice[]): Promise<UserDevice[]> {
    try {
      const online = await this.presence.onlineAmong(devices.map((device) => device.id))
      return devices.filter((device) => online.has(device.id))
    } catch (error) {
      logger.use('app').warn({ err: error }, 'Device presence is unavailable')
      return []
    }
  }

  private about(
    status: 'ready' | 'offline' | 'permission_required' | 'unsupported' | 'not_enabled',
    devices: UserDevice[]
  ): ScreenControlAvailability {
    return { status, devices: named(devices) }
  }
}

function named(devices: UserDevice[]) {
  return devices.map(({ id, deviceLabel }) => ({ id, label: deviceLabel }))
}
