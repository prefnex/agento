import { Exception } from '@adonisjs/core/exceptions'

export default class AiModelNotFoundException extends Exception {
  static status = 404
  static code = 'AI_MODEL_NOT_FOUND'

  constructor() {
    super('The AI model was not found.', {
      code: 'AI_MODEL_NOT_FOUND',
      status: 404,
    })
  }
}
