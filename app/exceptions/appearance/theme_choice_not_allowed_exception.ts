import { Exception } from '@adonisjs/core/exceptions'

export default class ThemeChoiceNotAllowedException extends Exception {
  static status = 422
  static code = 'THEME_CHOICE_NOT_ALLOWED'

  constructor() {
    super('That appearance choice is not available.', {
      code: 'THEME_CHOICE_NOT_ALLOWED',
      status: 422,
    })
  }
}
