import { Exception } from '@adonisjs/core/exceptions'

/** A malformed erasure request (bad scope/target pair, empty topic). */
export default class InvalidErasureRequestException extends Exception {
  static status = 422
  static code = 'INVALID_ERASURE_REQUEST'

  constructor(message = 'The erasure request is invalid.') {
    super(message, {
      code: 'INVALID_ERASURE_REQUEST',
      status: 422,
    })
  }
}
