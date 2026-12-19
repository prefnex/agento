import { Exception } from '@adonisjs/core/exceptions'

/** Manual refresh inside the per-user cooldown (K058 rate limit). */
export default class FeedRefreshRateLimitedException extends Exception {
  static status = 429
  static code = 'FEED_REFRESH_RATE_LIMITED'

  constructor() {
    super('Feed refresh is cooling down.', { code: 'FEED_REFRESH_RATE_LIMITED', status: 429 })
  }
}
