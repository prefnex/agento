import { Exception } from '@adonisjs/core/exceptions'

export default class TermsAcceptanceRequiredException extends Exception {
  static status = 422
  static code = 'TERMS_ACCEPTANCE_REQUIRED'

  constructor() {
    super('You must accept the current terms before continuing.', {
      code: 'TERMS_ACCEPTANCE_REQUIRED',
      status: 422,
    })
  }
}
