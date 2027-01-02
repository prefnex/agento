import { Exception } from '@adonisjs/core/exceptions'

/**
 * Work was refused at admission (EXT-15): the lifecycle said no before
 * dispatch, so zero upstream calls were made for the attempt. Carries
 * only the refusal reason code — never a prompt, key or error body.
 */
export default class UsageRefusedException extends Exception {
  static status = 403
  static code = 'USAGE_REFUSED'

  constructor(readonly reasonCode: string) {
    super('This work is not available right now.', {
      code: 'USAGE_REFUSED',
      status: 403,
    })
  }
}
