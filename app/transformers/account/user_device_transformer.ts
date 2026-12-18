import { BaseTransformer } from '@adonisjs/core/transformers'
import type UserDevice from '#models/user_device'

export interface UserDeviceData {
  id: string
  deviceLabel: string
  approxLocation: string | null
  signedInAt: string
  lastUsedAt: string
  isCurrent: boolean
}

/**
 * Serializes one signed-in device for the security-settings list
 * (WEB-20). The raw user agent and IP never leave the server; the
 * list shows the parsed label, approximate location, and timestamps.
 */
export default class UserDeviceTransformer extends BaseTransformer<UserDevice> {
  constructor(
    resource: UserDevice,
    private currentDeviceId: string | null
  ) {
    super(resource)
  }

  toObject(): UserDeviceData {
    return {
      id: this.resource.id,
      deviceLabel: this.resource.deviceLabel,
      approxLocation: this.resource.approxLocation,
      signedInAt: this.resource.signedInAt.toISO() ?? '',
      lastUsedAt: this.resource.lastSeenAt.toISO() ?? '',
      isCurrent: this.resource.id === this.currentDeviceId,
    }
  }
}
