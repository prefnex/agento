import { Exception } from '@adonisjs/core/exceptions'

/** The command was read or answered before, has ended, or is another device's. */
export default class DeviceCommandNotFoundException extends Exception {
  static status = 404
  static code = 'DEVICE_COMMAND_NOT_FOUND'

  constructor() {
    super('Device command not found.', { code: 'DEVICE_COMMAND_NOT_FOUND', status: 404 })
  }
}
