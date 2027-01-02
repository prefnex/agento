import { BaseTransformer } from '@adonisjs/core/transformers'
import type { DeviceCommand } from '#contracts/screen_control'

export default class DeviceCommandTransformer extends BaseTransformer<DeviceCommand> {
  toObject() {
    return this.pick(this.resource, [
      'id',
      'sessionId',
      'expiresAt',
      'action',
      'view',
      'note',
      'group',
    ])
  }
}
