import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidAssistantPresetException extends Exception {
  static status = 422
  static code = 'INVALID_ASSISTANT_PRESET'

  constructor(message = 'The selected assistant preset is not available for this choice.') {
    super(message, {
      code: 'INVALID_ASSISTANT_PRESET',
      status: 422,
    })
  }
}
