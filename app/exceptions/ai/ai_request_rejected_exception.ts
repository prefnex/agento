import { Exception } from '@adonisjs/core/exceptions'

/**
 * A non-retryable provider rejection (4xx client error such as an invalid
 * request): the gateway surfaces it immediately instead of falling back,
 * because another model in the tier would reject the same request
 * (AIM-07). The provider's own message is never propagated — it can echo
 * request data — only the HTTP status class is carried.
 */
export default class AiRequestRejectedException extends Exception {
  static status = 502
  static code = 'AI_REQUEST_REJECTED'

  readonly providerStatusCode: number | undefined

  constructor(providerStatusCode?: number) {
    super('The AI provider rejected the request.', {
      code: 'AI_REQUEST_REJECTED',
      status: 502,
    })
    this.providerStatusCode = providerStatusCode
  }
}
