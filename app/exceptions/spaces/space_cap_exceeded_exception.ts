import { Exception } from '@adonisjs/core/exceptions'

/**
 * The per-plan spaces cap refused at creation (K069, SPC-06):
 * `ResourceLimits.maxSpaces` was already reached; nothing is
 * persisted. A `null` cap never throws this.
 */
export default class SpaceCapExceededException extends Exception {
  static status = 422
  static code = 'SPACE_CAP_EXCEEDED'

  constructor(
    public limit: number,
    public actual: number
  ) {
    super('The spaces limit for this plan is reached.', {
      code: 'SPACE_CAP_EXCEEDED',
      status: 422,
    })
  }
}
