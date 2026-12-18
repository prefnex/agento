import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AssistantStatus } from '#services/personalization/assistant_status_service'

export interface AssistantSummaryResource {
  name: string
  avatarPreset: string
  status: AssistantStatus
}

export type AssistantSummaryData = {
  name: string
  avatarPreset: string
  status: AssistantStatus
}

/**
 * Compact shared prop (ACC-28) so the rail, mobile bar, and headers can
 * render the assistant avatar and live status on every dashboard page.
 * `avatarPreset` stays the stored serialized string; the client parses
 * it with the shared catalog (`#theme/avatar_parts`) per-part.
 */
export default class AssistantSummaryTransformer extends BaseTransformer<AssistantSummaryResource> {
  toObject(): AssistantSummaryData {
    return {
      name: this.resource.name,
      avatarPreset: this.resource.avatarPreset,
      status: this.resource.status,
    }
  }
}
