import { Exception } from '@adonisjs/core/exceptions'

/** A newer draft replaced it, it was saved already, or it is not this user's. */
export default class WelcomeDraftNotFoundException extends Exception {
  static status = 404
  static code = 'WELCOME_DRAFT_NOT_FOUND'

  constructor() {
    super('This draft is no longer waiting to be saved.', {
      code: 'WELCOME_DRAFT_NOT_FOUND',
      status: 404,
    })
  }
}
