import { Exception } from '@adonisjs/core/exceptions'

/** The chosen model can't serve this function, or the fallback has another price tier (AIM-11). */
export default class AiFunctionModelRejectedException extends Exception {
  static status = 422
  static code = 'AI_FUNCTION_MODEL_REJECTED'

  constructor() {
    super('This model cannot serve this function.', {
      code: 'AI_FUNCTION_MODEL_REJECTED',
      status: 422,
    })
  }
}
