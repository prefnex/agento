import { Exception } from '@adonisjs/core/exceptions'

export default class AssistantPresetNotFoundException extends Exception {
  static status = 404
  static code = 'ASSISTANT_PRESET_NOT_FOUND'

  constructor() {
    super('The assistant preset was not found.', {
      code: 'ASSISTANT_PRESET_NOT_FOUND',
      status: 404,
    })
  }
}
