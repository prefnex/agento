import { Exception } from '@adonisjs/core/exceptions'

/** Manual ideas refresh is capped at once per hour per user (K054). */
export default class IdeasRefreshRateLimitedException extends Exception {
  static status = 429
  static code = 'IDEAS_REFRESH_RATE_LIMITED'

  constructor() {
    super('Ideas can be refreshed at most once an hour.', {
      code: 'IDEAS_REFRESH_RATE_LIMITED',
      status: 429,
    })
  }
}
