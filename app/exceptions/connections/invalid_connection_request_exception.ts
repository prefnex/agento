import { Exception } from '@adonisjs/core/exceptions'

export type InvalidConnectionReason =
  | 'unknown_connector'
  | 'connector_disabled'
  | 'connector_not_configured'
  | 'already_connected'
  | 'connection_limit'
  | 'invalid_access_level'
  | 'invalid_permission'
  | 'oauth_state_invalid'
  | 'oauth_failed'
  | 'connection_revoked'
  | 'account_mismatch'
  | 'token_refresh_failed'
  | 'no_labels'
  | 'ambiguous_calendar'
  | 'calendar_not_found'
  | 'invalid_time_shape'
  | 'missing_parent'
  | 'ambiguous_page'
  | 'page_not_found'
  | 'invalid_publish_time'
  | 'no_post_content'

const MESSAGES: Record<InvalidConnectionReason, string> = {
  unknown_connector: 'Unknown connector.',
  connector_disabled: 'This connector is not enabled on this instance.',
  connector_not_configured: 'This connector has no OAuth app configured.',
  already_connected: 'This external account is already connected.',
  connection_limit: 'The active connections limit for this account was reached.',
  invalid_access_level: 'Access level must be read or write.',
  invalid_permission: 'Permission is not available for this connector.',
  oauth_state_invalid: 'The authorization link is invalid or expired. Please try again.',
  oauth_failed: 'The provider did not complete the authorization.',
  connection_revoked: 'This connection has been disconnected.',
  account_mismatch: 'The provider account does not match this connection.',
  token_refresh_failed: 'Refreshing the connection token temporarily failed. Please retry.',
  no_labels: 'At least one label to add or remove is required.',
  ambiguous_calendar: 'More than one calendar matches that name; use its id.',
  calendar_not_found: 'No calendar matches that name.',
  invalid_time_shape:
    'Event times must be date-only (all-day) or offset-bearing date-times, consistently for start and end.',
  missing_parent: 'A parent page or database id is required to create a page.',
  ambiguous_page: 'More than one Facebook Page matches that name; use its page id.',
  page_not_found: 'No Facebook Page matches that reference.',
  invalid_publish_time: 'The publish time must be a future date and time.',
  no_post_content: 'A post needs either a prepared draft id or body text.',
}

/**
 * A connection-dashboard write that violates the framework's own
 * rules (INT-05 cap, INT-09/42 enablement, unique account, OAuth
 * state). Messages name the rule only — never credential material.
 */
export default class InvalidConnectionRequestException extends Exception {
  static status = 422
  static code = 'INVALID_CONNECTION_REQUEST'

  readonly reason: InvalidConnectionReason

  constructor(reason: InvalidConnectionReason) {
    super(MESSAGES[reason], { code: 'INVALID_CONNECTION_REQUEST', status: 422 })
    this.reason = reason
  }
}
