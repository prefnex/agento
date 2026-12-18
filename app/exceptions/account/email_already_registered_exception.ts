import { Exception } from '@adonisjs/core/exceptions'

export default class EmailAlreadyRegisteredException extends Exception {
  static status = 422
  static code = 'EMAIL_ALREADY_REGISTERED'

  constructor() {
    super('An account with this email already exists.', {
      code: 'EMAIL_ALREADY_REGISTERED',
      status: 422,
    })
  }
}
