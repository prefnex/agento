import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for feeds/items (K058, IAM-12): foreign ids read as missing. */
export default class FeedNotFoundException extends Exception {
  static status = 404
  static code = 'FEED_NOT_FOUND'

  constructor() {
    super('Feed item not found.', { code: 'FEED_NOT_FOUND', status: 404 })
  }
}
