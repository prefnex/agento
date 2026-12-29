import { Exception } from '@adonisjs/core/exceptions'

/** The browser's sign-in code is wrong, used or older than 5 minutes (T109 API-20). */
export default class SignInCodeExpiredException extends Exception {
  static status = 400
  static code = 'SIGN_IN_CODE_EXPIRED'

  constructor() {
    super('This sign-in is no longer valid. Please try again from the app.', {
      code: 'SIGN_IN_CODE_EXPIRED',
      status: 400,
    })
  }
}
