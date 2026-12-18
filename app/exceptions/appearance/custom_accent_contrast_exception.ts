import { Exception } from '@adonisjs/core/exceptions'
import type { AccentContrastReason } from '#theme/contrast'

export default class CustomAccentContrastException extends Exception {
  static status = 422
  static code = 'CUSTOM_ACCENT_CONTRAST'

  reasons: AccentContrastReason[]

  constructor(reasons: AccentContrastReason[]) {
    super(`Custom accent contrast is too low: ${reasons.join(', ')}`, {
      code: 'CUSTOM_ACCENT_CONTRAST',
      status: 422,
    })
    this.reasons = reasons
  }
}
