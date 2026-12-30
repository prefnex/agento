import { Exception } from '@adonisjs/core/exceptions'

/** The assistant controls a screen, so the click could be its own (P026 SCN-21). */
export default class ScreenControlActiveException extends Exception {
  static status = 409
  static code = 'SCREEN_CONTROL_ACTIVE'

  constructor() {
    super('Pause or stop screen control before you approve anything.', {
      code: 'SCREEN_CONTROL_ACTIVE',
      status: 409,
    })
  }
}
