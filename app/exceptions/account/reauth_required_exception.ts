import { Exception } from '@adonisjs/core/exceptions'

export default class ReauthRequiredException extends Exception {
  static status = 423
  static code = 'REAUTH_REQUIRED'

  constructor() {
    super('Please confirm your password to continue.', {
      code: 'REAUTH_REQUIRED',
      status: 423,
    })
  }
}
