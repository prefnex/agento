import { Exception } from '@adonisjs/core/exceptions'

/**
 * A voice conversation can't start: `not_set_up`, `already_open`, or the
 * reason `UsageGate` gave (T308 LVC-08).
 */
export default class VoiceRefusedException extends Exception {
  static status = 403
  static code = 'VOICE_REFUSED'

  readonly reason: string

  constructor(readonly reasonCode: string) {
    super('A voice conversation is not available now.', { code: 'VOICE_REFUSED', status: 403 })
    this.reason = reasonCode
  }
}
