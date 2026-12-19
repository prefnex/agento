import { Exception } from '@adonisjs/core/exceptions'

/**
 * The understanding budget expired (K051 R10): RETRYABLE by design —
 * a different attempt may succeed (busy model, slow provider), so
 * this is deliberately NOT a {@link FileUnderstandingLimitException}
 * and the jobs' bounded attempts apply to it. The AbortSignal fired
 * alongside; synchronous parse segments that cannot observe the
 * signal are bounded by the input/extracted caps instead.
 */
export default class FileUnderstandingTimeoutException extends Exception {
  static status = 503
  static code = 'FILE_UNDERSTANDING_TIMEOUT'

  constructor() {
    super('Understanding timed out; it will be retried.', {
      code: 'FILE_UNDERSTANDING_TIMEOUT',
      status: 503,
    })
  }
}
