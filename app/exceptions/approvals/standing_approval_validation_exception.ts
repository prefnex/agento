import { Exception } from '@adonisjs/core/exceptions'

export type StandingApprovalValidationCode =
  | 'payment_cap_required'
  | 'counterparty_required'
  | 'currency_required'
  | 'expiry_too_far'
  | 'expiry_in_past'
  | 'not_preapprovable'
  | 'password_sharing_refused'
  | 'invalid_constraints'
  | 'invalid_amount'

/**
 * A standing pre-approval create that breaks APR-20..23's hard limits.
 * The `code` is the machine-readable reason the settings controller
 * maps to a localized message; it never carries user content.
 */
export default class StandingApprovalValidationException extends Exception {
  static status = 422
  static code = 'STANDING_APPROVAL_INVALID'

  readonly reason: StandingApprovalValidationCode

  constructor(reason: StandingApprovalValidationCode) {
    super('Standing approval is invalid.', { code: 'STANDING_APPROVAL_INVALID', status: 422 })
    this.reason = reason
  }
}
