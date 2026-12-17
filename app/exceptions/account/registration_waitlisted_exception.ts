import { Exception } from '@adonisjs/core/exceptions'

export default class RegistrationWaitlistedException extends Exception {
  static status = 403
  static code = 'REGISTRATION_WAITLISTED'

  reasonCode: string

  constructor(reasonCode: string = 'auth.registration.waitlisted') {
    super('Registration requires approval before continuing.', {
      code: 'REGISTRATION_WAITLISTED',
      status: 403,
    })
    this.reasonCode = reasonCode
  }
}
