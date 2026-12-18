import { Exception } from '@adonisjs/core/exceptions'

export default class DeviceNotFoundException extends Exception {
  static status = 404
  static code = 'DEVICE_NOT_FOUND'

  constructor() {
    super('Device not found.', {
      code: 'DEVICE_NOT_FOUND',
      status: 404,
    })
  }
}
