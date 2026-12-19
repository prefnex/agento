import { Exception } from '@adonisjs/core/exceptions'

/**
 * Existence-hiding 404 for approvals (APR-17, IAM-12): a foreign or
 * unknown id reads exactly like a missing row, so a web caller can
 * never learn that another user's approval exists.
 */
export default class ApprovalNotFoundException extends Exception {
  static status = 404
  static code = 'APPROVAL_NOT_FOUND'

  constructor() {
    super('Approval not found.', { code: 'APPROVAL_NOT_FOUND', status: 404 })
  }
}
