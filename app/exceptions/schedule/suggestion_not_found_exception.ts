import { Exception } from '@adonisjs/core/exceptions'

/**
 * Unknown/foreign suggestion message id (K056, SCH-06): accept and
 * dismiss answer 404 (existence hiding, IAM-12) — a suggestion card
 * that is gone, foreign, or did not carry a suggestion is
 * indistinguishable from missing.
 */
export default class SuggestionNotFoundException extends Exception {
  static status = 404
  static code = 'SUGGESTION_NOT_FOUND'

  constructor() {
    super('That suggestion is no longer available.', {
      code: 'SUGGESTION_NOT_FOUND',
      status: 404,
    })
  }
}
