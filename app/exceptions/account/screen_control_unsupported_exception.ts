import { Exception } from '@adonisjs/core/exceptions'

/** P026 SCN-05: the device's system does not allow controlling it. */
export default class ScreenControlUnsupportedException extends Exception {
  static status = 422
  static code = 'SCREEN_CONTROL_UNSUPPORTED'

  constructor() {
    super('This device does not support screen control.', {
      code: 'SCREEN_CONTROL_UNSUPPORTED',
      status: 422,
    })
  }
}
