import { Exception } from '@adonisjs/core/exceptions'

/**
 * A decide call whose shape cannot be honored (edit without an edited
 * payload, edit over the channel, …). Raised before any row changes,
 * so a malformed decision never consumes the pending approval.
 */
export default class InvalidApprovalDecisionException extends Exception {
  static status = 422
  static code = 'INVALID_APPROVAL_DECISION'

  constructor(message = 'Invalid approval decision.') {
    super(message, { code: 'INVALID_APPROVAL_DECISION', status: 422 })
  }
}
