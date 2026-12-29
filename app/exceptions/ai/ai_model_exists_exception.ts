import { Exception } from '@adonisjs/core/exceptions'

/** The provider already has a model with this ID (AIM-09). */
export default class AiModelExistsException extends Exception {
  static status = 422
  static code = 'AI_MODEL_EXISTS'

  constructor() {
    super('This provider already has a model with this ID.', {
      code: 'AI_MODEL_EXISTS',
      status: 422,
    })
  }
}
