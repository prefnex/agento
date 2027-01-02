import { Exception } from '@adonisjs/core/exceptions'

export type AccountStateCode =
  'ACCOUNT_CLOSED' | 'ACCOUNT_SUSPENDED' | 'TERMS_ACCEPTANCE_REQUIRED' | 'TWO_FACTOR_MANDATORY'

/**
 * The account must leave a state before the API serves it (T109 API-04).
 * On the site the same states redirect to the page that ends them.
 */
export default class AccountStateException extends Exception {
  static status = 403

  constructor(code: AccountStateCode) {
    super('The account must complete a step before continuing.', { code, status: 403 })
  }
}
