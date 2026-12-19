import { Exception } from '@adonisjs/core/exceptions'

export default class WebhookNotConfiguredException extends Exception {
  static status = 503
  static code = 'WEBHOOK_NOT_CONFIGURED'

  constructor() {
    super('Webhook is not configured on this instance.', {
      code: 'WEBHOOK_NOT_CONFIGURED',
      status: 503,
    })
  }
}
