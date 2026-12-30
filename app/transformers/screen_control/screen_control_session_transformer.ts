import { BaseTransformer } from '@adonisjs/core/transformers'
import type { ScreenControlSessionView } from '#services/screen_control/screen_control_session_service'

/** The session running on the device, as its app shows it. */
export default class ScreenControlSessionTransformer extends BaseTransformer<ScreenControlSessionView> {
  toObject() {
    return {
      ...this.pick(this.resource, ['id', 'kind', 'folder', 'status', 'goal']),
      startedAt: this.resource.startedAt.toISO()!,
      expiresAt: this.resource.expiresAt.toISO()!,
    }
  }
}
