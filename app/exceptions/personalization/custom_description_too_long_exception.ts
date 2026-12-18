import { Exception } from '@adonisjs/core/exceptions'

export default class CustomDescriptionTooLongException extends Exception {
  static status = 422
  static code = 'CUSTOM_DESCRIPTION_TOO_LONG'

  constructor(maxLength: number) {
    super(`The custom description must be at most ${maxLength} characters.`, {
      code: 'CUSTOM_DESCRIPTION_TOO_LONG',
      status: 422,
    })
  }
}
