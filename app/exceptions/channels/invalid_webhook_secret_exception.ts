import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidWebhookSecretException extends Exception {
  static status = 401
  static code = 'INVALID_WEBHOOK_SECRET'

  constructor() {
    super('Invalid webhook secret token.', { code: 'INVALID_WEBHOOK_SECRET', status: 401 })
  }
}
