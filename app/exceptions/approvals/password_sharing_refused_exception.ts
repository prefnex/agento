import { Exception } from '@adonisjs/core/exceptions'

/**
 * APR-06/P009: passwords and secrets are never shared through the
 * assistant, not even with the owner's approval. A request whose
 * action type is a password/secret share is refused at request time —
 * no approval row is created and nothing executes.
 */
export default class PasswordSharingRefusedException extends Exception {
  static status = 422
  static code = 'PASSWORD_SHARING_REFUSED'

  constructor() {
    super('Sharing a password or secret is not allowed.', {
      code: 'PASSWORD_SHARING_REFUSED',
      status: 422,
    })
  }
}
