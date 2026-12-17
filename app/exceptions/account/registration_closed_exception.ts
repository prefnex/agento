import { Exception } from '@adonisjs/core/exceptions'

export default class RegistrationClosedException extends Exception {
  static status = 403
  static code = 'REGISTRATION_CLOSED'

  reasonCode: string

  constructor(reasonCode: string = 'auth.registration.closed') {
    super('Registration is currently closed.', { code: 'REGISTRATION_CLOSED', status: 403 })
    this.reasonCode = reasonCode
  }
}
