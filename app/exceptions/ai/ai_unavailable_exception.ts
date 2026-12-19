import { Exception } from '@adonisjs/core/exceptions'

/**
 * Raised when no enabled model in the primary price tier can serve a
 * gateway call (AIM-07): every same-tier attempt failed with a retryable
 * provider error, or no candidate exists at all. The gateway never
 * silently upgrades to a pricier tier. Model/provider names are never put
 * in this exception — it must be safe to surface to any caller.
 */
export default class AiUnavailableException extends Exception {
  static status = 503
  static code = 'AI_UNAVAILABLE'

  constructor() {
    super('No AI model is currently available for this request.', {
      code: 'AI_UNAVAILABLE',
      status: 503,
    })
  }
}
