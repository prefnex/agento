import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for spaces (K069, SPC-05/IAM-12): foreign ids read as missing. */
export default class SpaceNotFoundException extends Exception {
  static status = 404
  static code = 'SPACE_NOT_FOUND'

  constructor() {
    super('Space not found.', { code: 'SPACE_NOT_FOUND', status: 404 })
  }
}
