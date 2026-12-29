import { Exception } from '@adonisjs/core/exceptions'

/** Usage records point at the model, so it can only be turned off (AIM-10). */
export default class AiModelInUseException extends Exception {
  static status = 422
  static code = 'AI_MODEL_IN_USE'

  constructor() {
    super('A model with usage records cannot be deleted.', {
      code: 'AI_MODEL_IN_USE',
      status: 422,
    })
  }
}
