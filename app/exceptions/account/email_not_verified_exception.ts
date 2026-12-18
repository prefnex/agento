import { Exception } from '@adonisjs/core/exceptions'

export default class EmailNotVerifiedException extends Exception {
  static status = 403
  static code = 'EMAIL_NOT_VERIFIED'

  constructor() {
    super('Please verify your email address to continue.', {
      code: 'EMAIL_NOT_VERIFIED',
      status: 403,
    })
  }
}
