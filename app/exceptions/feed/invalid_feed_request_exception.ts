import { Exception } from '@adonisjs/core/exceptions'

/** Stable refusal reasons for malformed feed save requests (K058). */
export type InvalidFeedReason =
  | 'invalid_prompt'
  | 'invalid_source_url'
  | 'invalid_sources'
  | 'invalid_refresh_every'
  | 'invalid_status'
  | 'no_feed'

/**
 * Honest refusal of a malformed feed write (K058): a bad source
 * URL (including a private/loopback range, SSRF guard), an
 * over-long description, or an out-of-range interval persists
 * nothing.
 */
export default class InvalidFeedRequestException extends Exception {
  static status = 422
  static code = 'INVALID_FEED_REQUEST'

  readonly reason: InvalidFeedReason

  constructor(reason: InvalidFeedReason, message?: string) {
    const defaults: Record<InvalidFeedReason, string> = {
      invalid_prompt: 'The feed description could not be understood.',
      invalid_source_url: 'One of the source links is not a valid public http(s) URL.',
      invalid_sources: 'The source list could not be understood.',
      invalid_refresh_every: 'The refresh interval is out of range.',
      invalid_status: 'The feed status could not be understood.',
      no_feed: 'No feed exists yet.',
    }
    super(message ?? defaults[reason], { code: 'INVALID_FEED_REQUEST', status: 422 })
    this.reason = reason
  }
}
