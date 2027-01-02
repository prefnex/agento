import { Exception } from '@adonisjs/core/exceptions'

/** Stable refusal reasons the chat tool returns to the model. */
export type InvalidMonitorReason =
  | 'invalid_kind'
  | 'invalid_condition'
  | 'invalid_target_date'
  | 'invalid_threshold'
  | 'invalid_action'
  | 'invalid_ends_at'
  | 'invalid_time'
  | 'invalid_sections'
  | 'invalid_standing_approval'
  | 'source_unavailable'
  | 'over_limit'
  | 'feature_disabled'
  | 'not_active'

/**
 * Honest refusal of a malformed monitor request (K057): a bad
 * condition, an unknown source kind, or an over-limit create
 * persists nothing and asks for clarification instead.
 */
export default class InvalidMonitorRequestException extends Exception {
  static status = 422
  static code = 'INVALID_MONITOR_REQUEST'

  readonly reason: InvalidMonitorReason

  constructor(reason: InvalidMonitorReason, message?: string) {
    const defaults: Record<InvalidMonitorReason, string> = {
      invalid_kind: 'The monitor kind could not be understood.',
      invalid_condition: 'The monitor condition could not be understood.',
      invalid_target_date: 'The target date could not be understood.',
      invalid_threshold: 'The alert threshold could be understood.',
      invalid_action: 'The triggered action could not be understood.',
      invalid_ends_at: 'The end date must be in the future.',
      invalid_time: 'The digest time must be HH:MM.',
      invalid_sections: 'The digest sections could not be understood.',
      invalid_standing_approval: 'That standing approval is not available.',
      source_unavailable: 'That kind of watch is not available yet.',
      over_limit: 'The active monitor limit for this instance is reached.',
      feature_disabled: 'Monitoring is not available for this account.',
      not_active: 'Only an active monitor can be changed.',
    }
    super(message ?? defaults[reason], { code: 'INVALID_MONITOR_REQUEST', status: 422 })
    this.reason = reason
  }
}
