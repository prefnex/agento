import { Exception } from '@adonisjs/core/exceptions'

/**
 * An erasure preview/request that does not exist for this user
 * (IAM-12 existence hiding): foreign ids answer exactly like missing
 * ones.
 */
export default class ErasureNotFoundException extends Exception {
  static status = 404
  static code = 'ERASURE_NOT_FOUND'

  constructor() {
    super('The erasure request was not found.', {
      code: 'ERASURE_NOT_FOUND',
      status: 404,
    })
  }
}
