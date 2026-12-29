import { Exception } from '@adonisjs/core/exceptions'

/** The approval was answered before, withdrawn or expired (APR-24). `reason` is its status now. */
export default class ApprovalClosedException extends Exception {
  static status = 409
  static code = 'APPROVAL_CLOSED'

  constructor(public reason: string) {
    super('This approval is no longer waiting for an answer.', {
      code: 'APPROVAL_CLOSED',
      status: 409,
    })
  }
}
