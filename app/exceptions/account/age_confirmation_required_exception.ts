import { Exception } from '@adonisjs/core/exceptions'

export default class AgeConfirmationRequiredException extends Exception {
  static status = 422
  static code = 'AGE_CONFIRMATION_REQUIRED'

  constructor() {
    super('You must confirm that you meet the minimum age to create an account.', {
      code: 'AGE_CONFIRMATION_REQUIRED',
      status: 422,
    })
  }
}
