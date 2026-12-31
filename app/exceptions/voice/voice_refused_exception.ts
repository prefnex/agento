import { Exception } from '@adonisjs/core/exceptions'

/** `UsageGate` refused a voice conversation (T308 LVC-08). */
export default class VoiceRefusedException extends Exception {
  static status = 403
  static code = 'VOICE_REFUSED'

  constructor(readonly reasonCode: string) {
    super('A voice conversation is not available now.', { code: 'VOICE_REFUSED', status: 403 })
  }
}
