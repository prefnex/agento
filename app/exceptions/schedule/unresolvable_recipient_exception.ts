import { Exception } from '@adonisjs/core/exceptions'

/**
 * Typed loud failure of a scheduled third-party send (K056, SCH-05):
 * the approved recipient does not resolve to a linked channel
 * identity of the scheduling owner at fire time. The fire path
 * surfaces this to the owner (notice + activity) and never reports
 * a fake success or silently retries.
 */
export default class UnresolvableRecipientException extends Exception {
  static status = 422
  static code = 'UNRESOLVABLE_SCHEDULED_RECIPIENT'

  constructor(channel?: string) {
    super(
      channel
        ? `No linked ${channel} identity matches the scheduled recipient.`
        : 'The scheduled recipient does not resolve to a linked identity.',
      { code: 'UNRESOLVABLE_SCHEDULED_RECIPIENT', status: 422 }
    )
  }
}
