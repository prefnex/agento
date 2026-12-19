import { Exception } from '@adonisjs/core/exceptions'

export type SecretRefusalReason = 'host_mismatch' | 'expired'

const MESSAGES: Record<SecretRefusalReason, string> = {
  host_mismatch: 'Secret may not be sent to that host.',
  expired: 'Secret has expired.',
}

/**
 * A typed resolution refusal (SCR-04): the secret exists and belongs to
 * the caller, but may not be used for this target — wrong host or past
 * expiry. Messages name the rule only, never the secret or its host.
 */
export default class SecretRefusedException extends Exception {
  static status = 403
  static code = 'SECRET_REFUSED'

  readonly reason: SecretRefusalReason

  constructor(reason: SecretRefusalReason) {
    super(MESSAGES[reason], { code: 'SECRET_REFUSED', status: 403 })
    this.reason = reason
  }
}
