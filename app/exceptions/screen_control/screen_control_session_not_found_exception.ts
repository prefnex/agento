import { Exception } from '@adonisjs/core/exceptions'

/** No session like this runs on the device that asks. */
export default class ScreenControlSessionNotFoundException extends Exception {
  static status = 404
  static code = 'SCREEN_CONTROL_SESSION_NOT_FOUND'

  constructor() {
    super('Screen control session not found.', {
      code: 'SCREEN_CONTROL_SESSION_NOT_FOUND',
      status: 404,
    })
  }
}
