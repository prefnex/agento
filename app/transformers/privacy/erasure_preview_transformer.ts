import { BaseTransformer } from '@adonisjs/core/transformers'
import type { ErasurePreview } from '#services/privacy/erasure_service'

export type ErasurePreviewData = {
  scope: string
  items: ErasurePreview['items']
  counts: ErasurePreview['counts']
  externalActionsNote: boolean
  unavailable: string | null
}

/** Plain preview props for the forget-confirm page (K046, screens §3.8). */
export default class ErasurePreviewTransformer extends BaseTransformer<ErasurePreview> {
  toObject(): ErasurePreviewData {
    return {
      scope: this.resource.scope,
      items: this.resource.items,
      counts: { ...this.resource.counts },
      externalActionsNote: this.resource.externalActionsNote,
      unavailable: this.resource.unavailable,
    }
  }
}
