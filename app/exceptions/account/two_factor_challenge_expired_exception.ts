import { Exception } from '@adonisjs/core/exceptions'

/** The API's pending 2FA sign-in ran out or was already used (IAM-08): sign in again. */
export default class TwoFactorChallengeExpiredException extends Exception {
  static status = 400
  static code = 'TWO_FACTOR_CHALLENGE_EXPIRED'

  constructor() {
    super('Your sign-in timed out. Please sign in again.', {
      code: 'TWO_FACTOR_CHALLENGE_EXPIRED',
      status: 400,
    })
  }
}
