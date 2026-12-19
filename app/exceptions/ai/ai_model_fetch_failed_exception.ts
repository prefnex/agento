import { Exception } from '@adonisjs/core/exceptions'

/**
 * The provider's model list could not be read (AIM-02): unreachable,
 * rejected the key, or answered something unparseable. The admin sees an
 * honest failure; the underlying provider error (which may echo key
 * material) is never exposed.
 */
export default class AiModelFetchFailedException extends Exception {
  static status = 502
  static code = 'AI_MODEL_FETCH_FAILED'

  constructor() {
    super('The provider model list could not be fetched.', {
      code: 'AI_MODEL_FETCH_FAILED',
      status: 502,
    })
  }
}
