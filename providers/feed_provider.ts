import type { ApplicationService } from '@adonisjs/core/types'
import FeedSource from '#contracts/feed_source'
import { UserUrlFeedSource } from '#integrations/feed/user_url_feed_source'

/**
 * Binds the {@link FeedSource} contract (K058 §How 3, ARC-21) to
 * the user-URL implementation: fetch exactly the URLs the user
 * listed (RSS/Atom parsed, pages excerpted, SSRF-guarded). A
 * web-search source (R41) binds here when that decision lands.
 */
export default class FeedProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(FeedSource, () => {
      return new UserUrlFeedSource()
    })
  }
}
