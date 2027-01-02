import { Exception } from '@adonisjs/core/exceptions'

/**
 * Model activation was refused before anything was persisted (EXT-16).
 * Carries only the refusal reason code — never a key or catalog payload.
 */
export default class ModelActivationRefusedException extends Exception {
  static status = 403
  static code = 'MODEL_ACTIVATION_REFUSED'

  constructor(readonly reasonCode: string) {
    super('This model cannot be activated right now.', {
      code: 'MODEL_ACTIVATION_REFUSED',
      status: 403,
    })
  }
}
