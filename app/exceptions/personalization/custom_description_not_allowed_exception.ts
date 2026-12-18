import { Exception } from '@adonisjs/core/exceptions'

export default class CustomDescriptionNotAllowedException extends Exception {
  static status = 422
  static code = 'CUSTOM_DESCRIPTION_NOT_ALLOWED'

  constructor() {
    super('Custom assistant descriptions are currently disabled by the administrator.', {
      code: 'CUSTOM_DESCRIPTION_NOT_ALLOWED',
      status: 422,
    })
  }
}
