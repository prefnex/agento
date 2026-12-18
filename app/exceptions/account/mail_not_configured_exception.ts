import { Exception } from '@adonisjs/core/exceptions'

export default class MailNotConfiguredException extends Exception {
  static status = 404
  static code = 'MAIL_NOT_CONFIGURED'

  constructor() {
    super('Mail is not configured.', {
      code: 'MAIL_NOT_CONFIGURED',
      status: 404,
    })
  }
}
